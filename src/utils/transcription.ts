import { DialectId, ExtractionVerificationMeta, LyricLine } from '../types';
import { createLineId, formatLrc, parseLyricsInput } from './lyrics';
import { getApiBaseUrl, isAndroidApkRuntime, resolveApiUrl } from './platform';

export interface ExtractLyricsProgress {
  step: number;
  totalSteps: number;
  message: string;
}

export interface ExtractLyricsResult {
  instrumental: boolean;
  lyrics: LyricLine[];
  rawText: string;
  verification: ExtractionVerificationMeta;
}

export interface ExtractLyricsContext {
  duration: number;
  estimatedBpm?: number | null;
  titleHint?: string;
  artistHint?: string;
  dialect?: DialectId;
  instrumentalSpans?: Array<{ start: number; end: number }>;
}

// Keep direct uploads <= 7.5 MB so raw binary + base64 expansion stays far below Gemini's 20 MB limit
const MAX_DIRECT_UPLOAD_BYTES = 7.5 * 1024 * 1024;
const MAX_SAFE_WAV_BYTES = 12.5 * 1024 * 1024;

function inferAudioMime(blob: Blob, fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (blob.type && blob.type.startsWith('audio/')) {
    return blob.type.split(';')[0].trim().toLowerCase();
  }
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'aac':
      return 'audio/aac';
    case 'flac':
      return 'audio/flac';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const numFrames = samples.length;
  const dataSize = numFrames * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Downsamples large WAV/FLAC/long songs to compact mono 16-bit WAV strictly under
 * Gemini's inlineData limit while preserving crisp vocal clarity and beat transients.
 */
async function compressAudioForAnalysis(blob: Blob): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const decodeCtx = new AudioCtx();
  try {
    const decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
    const dur = Math.max(1, decoded.duration);
    // Dynamically choose sample rate (16kHz -> 12kHz -> 8kHz) so output is strictly <= 12.5 MB
    const maxSampleRate = Math.floor(MAX_SAFE_WAV_BYTES / (2 * dur));
    const targetRate = Math.max(8000, Math.min(16000, maxSampleRate));
    const cappedDur = Math.min(dur, Math.floor(MAX_SAFE_WAV_BYTES / (2 * targetRate)));
    const frameCount = Math.max(1, Math.ceil(cappedDur * targetRate));

    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return encodeMonoWav(rendered.getChannelData(0), targetRate);
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

function encodeContextBase64(context: ExtractLyricsContext): string {
  const json = JSON.stringify(context);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// ============================================================================
// Client-side zero-backend fallback (ID3 metadata + LRCLIB public synced LRC)
// Allows Android APK and GitHub Pages builds to fetch synced lyrics directly
// without deploying a separate backend server or configuring any API keys.
// ============================================================================

function isGenericMetadata(value: string): boolean {
  const lower = value.toLowerCase().trim();
  return (
    !lower ||
    lower === 'la mia traccia' ||
    lower === 'artista' ||
    lower === 'senza titolo' ||
    lower === "notte d'estate" ||
    lower === 'karasync demo' ||
    lower === 'unknown' ||
    lower === 'unknown artist' ||
    /^(?:track|audio|aud|ptt|voice|rec|recording|download|song|canzone)[\s_-]*\d*$/i.test(
      lower
    ) ||
    /^aud-\d{6,8}-wa\d+$/i.test(lower)
  );
}

function cleanTrackQuerySegment(raw: string): string {
  return raw
    .replace(/\.[^/.]+$/, '')
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, '')
    .replace(
      /\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|audio|hd|4k|hq|remaster(?:ed)?(?:\s*\d{4})?|explicit|clean|visualizer|live|karaoke|instrumental|320\s*kbps|mp3)[\)\]]/gi,
      ''
    )
    .replace(/\b(?:feat\.?|ft\.?)\s+[^-–—]+$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseHintsFromFileName(fileName: string): {
  title: string;
  artist: string;
} {
  const base = fileName.replace(/\.[^/.]+$/, '').trim();
  const sepMatch = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    const artist = cleanTrackQuerySegment(sepMatch[1]);
    const title = cleanTrackQuerySegment(sepMatch[2]);
    return { title, artist };
  }
  return { title: cleanTrackQuerySegment(base), artist: '' };
}

function decodeId3TextFrame(bytes: Uint8Array): string {
  if (bytes.length < 2) return '';
  const encoding = bytes[0];
  const payload = bytes.subarray(1);
  try {
    if (encoding === 0) {
      return new TextDecoder('iso-8859-1').decode(payload).replace(/\0/g, '').trim();
    }
    if (encoding === 1) {
      if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
        return new TextDecoder('utf-16be')
          .decode(payload.subarray(2))
          .replace(/\0/g, '')
          .trim();
      }
      const start =
        payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe ? 2 : 0;
      return new TextDecoder('utf-16le')
        .decode(payload.subarray(start))
        .replace(/\0/g, '')
        .trim();
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(payload).replace(/\0/g, '').trim();
    }
    return new TextDecoder('utf-8').decode(payload).replace(/\0/g, '').trim();
  } catch {
    return '';
  }
}

async function extractAudioTagsFromBlob(
  blob: Blob
): Promise<{ title: string; artist: string }> {
  let title = '';
  let artist = '';

  try {
    // 1. Check ID3v2 header at start of file (first 96 KB)
    const headBuf = await blob.slice(0, Math.min(blob.size, 98304)).arrayBuffer();
    const head = new Uint8Array(headBuf);
    if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
      const version = head[3];
      const tagSize =
        ((head[6] & 0x7f) << 21) |
        ((head[7] & 0x7f) << 14) |
        ((head[8] & 0x7f) << 7) |
        (head[9] & 0x7f);
      const limit = Math.min(head.length, 10 + tagSize);
      let pos = 10;

      // Skip extended header if present
      if ((head[5] & 0x40) !== 0 && pos + 4 <= limit) {
        const extSize =
          version === 4
            ? ((head[pos] & 0x7f) << 21) |
              ((head[pos + 1] & 0x7f) << 14) |
              ((head[pos + 2] & 0x7f) << 7) |
              (head[pos + 3] & 0x7f)
            : (head[pos] << 24) |
              (head[pos + 1] << 16) |
              (head[pos + 2] << 8) |
              head[pos + 3];
        pos += Math.max(0, extSize);
      }

      if (version === 3 || version === 4) {
        while (pos + 10 <= limit) {
          const frameId = String.fromCharCode(
            head[pos],
            head[pos + 1],
            head[pos + 2],
            head[pos + 3]
          );
          if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
          const frameSize =
            version === 4
              ? ((head[pos + 4] & 0x7f) << 21) |
                ((head[pos + 5] & 0x7f) << 14) |
                ((head[pos + 6] & 0x7f) << 7) |
                (head[pos + 7] & 0x7f)
              : ((head[pos + 4] << 24) |
                  (head[pos + 5] << 16) |
                  (head[pos + 6] << 8) |
                  head[pos + 7]) >>>
                0;
          if (frameSize <= 0 || pos + 10 + frameSize > limit) break;
          const frameData = head.subarray(pos + 10, pos + 10 + frameSize);
          if (frameId === 'TIT2' && !title) {
            title = decodeId3TextFrame(frameData);
          } else if (frameId === 'TPE1' && !artist) {
            artist = decodeId3TextFrame(frameData);
          }
          if (title && artist) break;
          pos += 10 + frameSize;
        }
      }
    }

    // 2. Fallback to ID3v1 footer (last 128 bytes)
    if ((!title || !artist) && blob.size >= 128) {
      const tailBuf = await blob.slice(blob.size - 128).arrayBuffer();
      const tail = new Uint8Array(tailBuf);
      if (tail[0] === 0x54 && tail[1] === 0x41 && tail[2] === 0x47) {
        const decoder = new TextDecoder('iso-8859-1');
        if (!title) {
          title = decoder.decode(tail.subarray(3, 33)).replace(/\0/g, '').trim();
        }
        if (!artist) {
          artist = decoder.decode(tail.subarray(33, 63)).replace(/\0/g, '').trim();
        }
      }
    }
  } catch {
    // Non-MP3 or unreadable tags — fall back to filename/UI hints
  }

  return { title, artist };
}

interface LrclibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

function insertInstrumentalGaps(
  lines: LyricLine[],
  totalDuration: number
): LyricLine[] {
  if (lines.length === 0) return [];
  const maxDur = Math.max(totalDuration || 30, 5);
  const out: LyricLine[] = [];

  if (lines[0].startTime >= 4.0 && !lines[0].isInstrumental) {
    out.push({
      id: createLineId(),
      startTime: 0,
      endTime: Number((lines[0].startTime - 0.1).toFixed(2)),
      text: 'Intro strumentale',
      isInstrumental: true,
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const curr = lines[i];
    const prev = out[out.length - 1];
    if (
      prev &&
      curr.startTime - prev.endTime >= 4.5 &&
      !curr.isInstrumental &&
      !prev.isInstrumental
    ) {
      out.push({
        id: createLineId(),
        startTime: Number((prev.endTime + 0.15).toFixed(2)),
        endTime: Number((curr.startTime - 0.15).toFixed(2)),
        text: 'Interludio strumentale',
        isInstrumental: true,
      });
    }
    out.push(curr);
  }

  const last = out[out.length - 1];
  if (last && !last.isInstrumental && totalDuration > 0 && maxDur - last.endTime >= 5.0) {
    out.push({
      id: createLineId(),
      startTime: Number((last.endTime + 0.2).toFixed(2)),
      endTime: Number(maxDur.toFixed(2)),
      text: 'Outro strumentale',
      isInstrumental: true,
    });
  }

  return out;
}

function scoreLrclibCandidate(
  item: LrclibRecord,
  expectedDuration: number,
  titleHint: string,
  artistHint: string
): number {
  let score = 0;
  if (item.syncedLyrics && item.syncedLyrics.trim().length > 20) {
    score += 120;
  } else if (item.plainLyrics && item.plainLyrics.trim().length > 20) {
    score += 40;
  } else if (item.instrumental) {
    score += 10;
  } else {
    return -1;
  }

  if (expectedDuration > 0 && typeof item.duration === 'number' && item.duration > 0) {
    const diff = Math.abs(item.duration - expectedDuration);
    if (diff <= 3) score += 60;
    else if (diff <= 8) score += 40;
    else if (diff <= 18) score += 18;
    else if (diff > 45) score -= 25;
  }

  const candTitle = (item.trackName || '').toLowerCase();
  const candArtist = (item.artistName || '').toLowerCase();
  const normTitle = titleHint.toLowerCase();
  const normArtist = artistHint.toLowerCase();

  if (normTitle && candTitle.includes(normTitle)) score += 30;
  if (normArtist && candArtist.includes(normArtist)) score += 30;

  return score;
}

async function queryLrclib(
  params: Record<string, string>,
  signal?: AbortSignal
): Promise<LrclibRecord[]> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`https://lrclib.net/api/search?${qs}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(data) ? (data as LrclibRecord[]) : [];
}

async function searchSyncedLyricsViaLrclib(
  audioBlob: Blob,
  fileName: string,
  context: ExtractLyricsContext,
  onProgress?: (progress: ExtractLyricsProgress) => void,
  signal?: AbortSignal
): Promise<ExtractLyricsResult> {
  onProgress?.({
    step: 1,
    totalSteps: 3,
    message: 'Fase 1/3 · Lettura metadati brano (tag audio e titolo)...',
  });

  const id3 = await extractAudioTagsFromBlob(audioBlob);
  const fromName = parseHintsFromFileName(fileName);

  const userTitle =
    context.titleHint && !isGenericMetadata(context.titleHint)
      ? cleanTrackQuerySegment(context.titleHint)
      : '';
  const userArtist =
    context.artistHint && !isGenericMetadata(context.artistHint)
      ? cleanTrackQuerySegment(context.artistHint)
      : '';

  const id3Title = !isGenericMetadata(id3.title) ? cleanTrackQuerySegment(id3.title) : '';
  const id3Artist = !isGenericMetadata(id3.artist) ? cleanTrackQuerySegment(id3.artist) : '';
  const nameTitle = !isGenericMetadata(fromName.title) ? fromName.title : '';
  const nameArtist = !isGenericMetadata(fromName.artist) ? fromName.artist : '';

  const bestTitle = userTitle || id3Title || nameTitle;
  const bestArtist = userArtist || id3Artist || nameArtist;

  if (!bestTitle && !bestArtist) {
    throw new Error(
      'Scrivi il Titolo e l’Artista della canzone nei campi sopra e premi di nuovo Estrai testo, oppure incolla il testo qui sotto.'
    );
  }

  onProgress?.({
    step: 2,
    totalSteps: 3,
    message: `Fase 2/3 · Ricerca testo sincronizzato online (${[bestArtist, bestTitle]
      .filter(Boolean)
      .join(' - ')})...`,
  });

  let candidates: LrclibRecord[] = [];
  if (bestTitle && bestArtist) {
    candidates = await queryLrclib(
      { track_name: bestTitle, artist_name: bestArtist },
      signal
    );
  }
  if (candidates.length === 0 && bestTitle && bestArtist) {
    candidates = await queryLrclib({ q: `${bestArtist} ${bestTitle}` }, signal);
  }
  if (candidates.length === 0 && bestTitle) {
    candidates = await queryLrclib({ q: bestTitle }, signal);
  }
  if (candidates.length === 0 && bestArtist) {
    candidates = await queryLrclib({ q: bestArtist }, signal);
  }

  const ranked = candidates
    .map((item) => ({
      item,
      score: scoreLrclibCandidate(item, context.duration, bestTitle, bestArtist),
    }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  const winner = ranked[0]?.item;
  if (!winner) {
    throw new Error(
      `Testo non trovato online per "${[bestArtist, bestTitle].filter(Boolean).join(' - ')}". Controlla Titolo/Artista sopra e riprova, oppure incolla il testo manualmente.`
    );
  }

  onProgress?.({
    step: 3,
    totalSteps: 3,
    message: 'Fase 3/3 · Sincronizzazione tempi karaoke e pause musicali...',
  });

  if (winner.instrumental && !winner.syncedLyrics && !winner.plainLyrics) {
    return {
      instrumental: true,
      lyrics: [],
      rawText: '',
      verification: {
        detectedTitle: winner.trackName || bestTitle || undefined,
        detectedArtist: winner.artistName || bestArtist || undefined,
        bpm: context.estimatedBpm ?? undefined,
        timeSignature: '4/4',
        lyricsMatchedOnline: true,
        sheetMusicAnalyzed: false,
        vocalLineCount: 0,
        instrumentalCount: 1,
        sources: [{ title: 'LRCLIB', uri: 'https://lrclib.net' }],
      },
    };
  }

  const sourceLyricsText =
    (winner.syncedLyrics && winner.syncedLyrics.trim()) ||
    (winner.plainLyrics && winner.plainLyrics.trim()) ||
    '';
  const totalDur = context.duration || winner.duration || 180;
  const parsed = parseLyricsInput(sourceLyricsText, totalDur);
  const compacted = insertInstrumentalGaps(parsed, totalDur);
  const vocalCount = compacted.filter((l) => !l.isInstrumental).length;
  const instrumentalCount = compacted.filter((l) => l.isInstrumental).length;
  const detectedTitle = winner.trackName?.trim() || bestTitle || undefined;
  const detectedArtist = winner.artistName?.trim() || bestArtist || undefined;

  return {
    instrumental: vocalCount === 0,
    lyrics: compacted,
    rawText: formatLrc(compacted, detectedTitle || '', detectedArtist || ''),
    verification: {
      detectedTitle,
      detectedArtist,
      bpm: context.estimatedBpm ?? undefined,
      timeSignature: '4/4',
      lyricsMatchedOnline: true,
      sheetMusicAnalyzed: false,
      vocalLineCount: vocalCount,
      instrumentalCount,
      sources: [
        {
          title: winner.syncedLyrics
            ? 'LRCLIB · Testo sincronizzato'
            : 'LRCLIB · Testo auto-sincronizzato',
          uri: 'https://lrclib.net',
        },
      ],
    },
  };
}

function shouldUseDirectClientLookup(): boolean {
  if (getApiBaseUrl()) {
    return false;
  }
  if (isAndroidApkRuntime()) {
    return true;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.github.io') || window.location.protocol === 'file:') {
      return true;
    }
  }
  return false;
}

interface ServerResultPayload {
  instrumental: boolean;
  lyrics: Array<{
    startTime: number;
    endTime: number;
    text: string;
    isInstrumental?: boolean;
  }>;
  rawText: string;
  verification: ExtractionVerificationMeta;
}

export async function extractLyricsFromAudio(
  audioBlob: Blob,
  fileName: string,
  context: ExtractLyricsContext,
  onProgress?: (progress: ExtractLyricsProgress) => void,
  signal?: AbortSignal
): Promise<ExtractLyricsResult> {
  // In standalone Android APK or GitHub Pages without a custom backend URL,
  // go straight to instant zero-config LRCLIB synced lyrics lookup.
  if (shouldUseDirectClientLookup()) {
    return searchSyncedLyricsViaLrclib(audioBlob, fileName, context, onProgress, signal);
  }

  let payloadBlob = audioBlob;
  let mimeType = inferAudioMime(audioBlob, fileName);

  // Compress large files or uncompressed WAV/FLAC > 7.5 MB so they never exceed Gemini's 20 MB limit
  if (payloadBlob.size > MAX_DIRECT_UPLOAD_BYTES) {
    onProgress?.({
      step: 0,
      totalSteps: 3,
      message: 'Ottimizzazione audio per analisi ad alta precisione...',
    });
    payloadBlob = await compressAudioForAnalysis(audioBlob);
    mimeType = 'audio/wav';
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl('/api/extract-lyrics'), {
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
        'X-Audio-Mime': mimeType,
        'X-Track-Context': encodeContextBase64(context),
      },
      body: payloadBlob,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return searchSyncedLyricsViaLrclib(audioBlob, fileName, context, onProgress, signal);
  }

  const contentType = response.headers.get('content-type') || '';

  // If the backend route isn't hosted here (404/405/static HTML), fall back seamlessly to LRCLIB
  if (
    response.status === 404 ||
    response.status === 405 ||
    contentType.includes('text/html')
  ) {
    return searchSyncedLyricsViaLrclib(audioBlob, fileName, context, onProgress, signal);
  }

  // Handle non-streaming JSON errors immediately
  if (!response.ok || !contentType.includes('text/event-stream')) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      data.error ||
        'Impossibile estrarre il testo da questa traccia audio. Riprova.'
    );
  }

  if (!response.body) {
    throw new Error('Risposta vuota dal server di analisi audio.');
  }

  // Parse SSE stream progressively
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: ExtractLyricsResult | null = null;

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');

    if (eventName === 'progress') {
      const p = JSON.parse(rawData) as ExtractLyricsProgress;
      onProgress?.(p);
    } else if (eventName === 'error') {
      const errObj = JSON.parse(rawData) as { error?: string };
      throw new Error(
        errObj.error || 'Errore durante l’estrazione del testo.'
      );
    } else if (eventName === 'result') {
      const payload = JSON.parse(rawData) as ServerResultPayload;
      const mappedLyrics: LyricLine[] = (payload.lyrics || []).map((l) => ({
        id: createLineId(),
        text: l.text,
        startTime: Number(l.startTime) || 0,
        endTime: Number(l.endTime) || (Number(l.startTime) || 0) + 2,
        isInstrumental: Boolean(l.isInstrumental),
      }));
      finalResult = {
        instrumental: Boolean(payload.instrumental),
        lyrics: mappedLyrics,
        rawText: payload.rawText || '',
        verification: payload.verification,
      };
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) processBlock(block);
      }
    }
    if (done) {
      if (buffer.trim()) processBlock(buffer);
      break;
    }
  }

  if (!finalResult) {
    throw new Error(
      'La connessione si è interrotta prima del completamento. Riprova.'
    );
  }

  return finalResult;
}
