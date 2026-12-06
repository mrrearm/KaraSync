import { DialectId, ExtractionVerificationMeta, LyricLine } from '../types';
import { createLineId } from './lyrics';
import { resolveApiUrl } from './platform';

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

  const response = await fetch(resolveApiUrl('/api/extract-lyrics'), {
    method: 'POST',
    headers: {
      'Content-Type': mimeType,
      'X-Audio-Mime': mimeType,
      'X-Track-Context': encodeContextBase64(context),
    },
    body: payloadBlob,
    signal,
  });

  const contentType = response.headers.get('content-type') || '';

  // Handle non-streaming JSON errors immediately
  if (!response.ok || !contentType.includes('text/event-stream')) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (data.error) {
      throw new Error(data.error);
    }
    if (
      response.status === 404 ||
      response.status === 405 ||
      contentType.includes('text/html')
    ) {
      throw new Error(
        'L’estrazione automatica del testo dall’audio richiede il server KaraSync attivo (non incluso su GitHub Pages o nell’APK standalone). Puoi incollare o importare il testo (.TXT/.LRC) manualmente, oppure collegare un server backend con KARASYNC_API_URL.'
      );
    }
    throw new Error(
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
