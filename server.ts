import 'dotenv/config';
import express, { Request, Response } from 'express';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getDialectProfile } from './server/dialectGuide.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
// Keep raw audio <= 14 MB so base64 (~18.6 MB) stays strictly below Gemini's 20 MB inlineData limit
const MAX_AUDIO_BYTES = 14 * 1024 * 1024;
const MAX_VIDEO_REMUX_BYTES = 120 * 1024 * 1024;
const FFMPEG_BIN = '/usr/bin/ffmpeg';

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/mpeg': 'audio/mp3',
  'audio/x-mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/aacp': 'audio/aac',
  'audio/ogg': 'audio/ogg',
  'audio/opus': 'audio/ogg',
  'audio/flac': 'audio/flac',
  'audio/x-flac': 'audio/flac',
  'audio/webm': 'audio/webm',
};

interface TrackContextHint {
  duration: number;
  estimatedBpm?: number | null;
  titleHint?: string;
  artistHint?: string;
  dialect?: string;
  instrumentalSpans?: Array<{ start: number; end: number }>;
}

interface RawSyncedLine {
  startTime: number;
  endTime: number;
  text: string;
  isInstrumental: boolean;
}

interface GroundedSource {
  title: string;
  uri: string;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw Object.assign(
      new Error(
        'Chiave API Gemini non configurata. Verifica le impostazioni in Settings > Secrets.'
      ),
      { statusCode: 503 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeAudioMime(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const base = headerValue.split(';')[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIMES[base] ?? null;
}

function parseTrackContextHeader(rawHeader: unknown): TrackContextHint {
  if (typeof rawHeader !== 'string' || rawHeader.length === 0 || rawHeader.length > 12000) {
    return { duration: 0 };
  }
  try {
    const decoded = Buffer.from(rawHeader, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Partial<TrackContextHint>;
    const duration =
      typeof parsed.duration === 'number' && Number.isFinite(parsed.duration) && parsed.duration > 0
        ? Math.min(parsed.duration, 1800)
        : 0;
    const estimatedBpm =
      typeof parsed.estimatedBpm === 'number' &&
      Number.isFinite(parsed.estimatedBpm) &&
      parsed.estimatedBpm >= 40 &&
      parsed.estimatedBpm <= 240
        ? Math.round(parsed.estimatedBpm)
        : null;
    const titleHint =
      typeof parsed.titleHint === 'string' ? parsed.titleHint.trim().slice(0, 120) : '';
    const artistHint =
      typeof parsed.artistHint === 'string' ? parsed.artistHint.trim().slice(0, 120) : '';
    const dialect =
      typeof parsed.dialect === 'string'
        ? parsed.dialect.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32)
        : 'auto';
    const instrumentalSpans = Array.isArray(parsed.instrumentalSpans)
      ? parsed.instrumentalSpans
          .filter(
            (s): s is { start: number; end: number } =>
              typeof s === 'object' &&
              s !== null &&
              typeof s.start === 'number' &&
              typeof s.end === 'number' &&
              s.end > s.start
          )
          .slice(0, 30)
      : [];
    return { duration, estimatedBpm, titleHint, artistHint, dialect, instrumentalSpans };
  } catch {
    return { duration: 0 };
  }
}

function extractStatusCode(err: unknown): number {
  if (typeof err === 'object' && err !== null) {
    if ('status' in err && typeof (err as { status?: unknown }).status === 'number') {
      return (err as { status: number }).status;
    }
    if (
      'statusCode' in err &&
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
    ) {
      return (err as { statusCode: number }).statusCode;
    }
  }
  return 500;
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

function formatLrcTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe % 1) * 100);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}]`;
}

/**
 * Validates, compacts, snaps timestamps strictly inside [0, duration],
 * ensures non-overlapping monotonic progression, and fills unannotated
 * instrumental gaps (>= 4.5s) so non-vocal music parts are always respected.
 */
function compactAndVerifyTimeline(
  rawLines: RawSyncedLine[],
  totalDuration: number,
  bpm?: number | null
): RawSyncedLine[] {
  const maxDur = Math.max(totalDuration || 30, 5);
  const beatSec = bpm && bpm >= 55 && bpm <= 220 ? 60 / bpm : null;

  // Clean and sort entries
  const cleaned: RawSyncedLine[] = rawLines
    .filter((item) => item && typeof item.text === 'string' && item.text.trim().length > 0)
    .map((item) => {
      let text = item.text.replace(/\s+/g, ' ').trim();
      const looksInstrumental =
        Boolean(item.isInstrumental) ||
        /^♪/.test(text) ||
        /^\[?(intro|outro|assolo|solo|strumentale|instrumental|interludio|pausa musicale|bridge strumentale)/i.test(
          text
        );
      if (looksInstrumental) {
        text = text.replace(/^[\[\(♪\s]+|[\]\)\s]+$/g, '').trim();
        if (!text) text = 'Pausa musicale';
      }
      const start = Math.max(0, Math.min(maxDur - 0.5, Number(item.startTime) || 0));
      const rawEnd = Number(item.endTime) || start + (looksInstrumental ? 3.5 : 2.8);
      const end = Math.max(start + 0.45, Math.min(maxDur, rawEnd));
      return {
        startTime: Number(start.toFixed(2)),
        endTime: Number(end.toFixed(2)),
        text,
        isInstrumental: looksInstrumental,
      };
    })
    .sort((a, b) => a.startTime - b.startTime);

  // Deduplicate overlapping identical consecutive entries & enforce strict monotonicity
  const monotonic: RawSyncedLine[] = [];
  for (const line of cleaned) {
    const prev = monotonic[monotonic.length - 1];
    if (prev) {
      if (
        prev.text.toLowerCase() === line.text.toLowerCase() &&
        Math.abs(line.startTime - prev.startTime) < 0.8
      ) {
        continue;
      }
      // Subtle rhythm grid micro-snap (within ±60ms of a half-beat) for crisp beat alignment
      let start = line.startTime;
      if (beatSec && !line.isInstrumental) {
        const halfBeat = beatSec / 2;
        const snapped = Math.round(start / halfBeat) * halfBeat;
        if (Math.abs(snapped - start) <= 0.06) {
          start = Number(Math.max(0, snapped).toFixed(2));
        }
      }
      if (start < prev.endTime) {
        prev.endTime = Number(Math.max(prev.startTime + 0.4, start - 0.06).toFixed(2));
        if (start < prev.endTime) {
          start = Number((prev.endTime + 0.05).toFixed(2));
        }
      }
      if (start >= maxDur - 0.3) continue;
      const end = Number(Math.min(maxDur, Math.max(start + 0.45, line.endTime)).toFixed(2));
      monotonic.push({ ...line, startTime: start, endTime: end });
    } else {
      monotonic.push(line);
    }
  }

  // Insert explicit instrumental sections for unannotated musical gaps >= 4.5s
  const withBreaks: RawSyncedLine[] = [];
  if (monotonic.length > 0 && monotonic[0].startTime >= 4.0 && !monotonic[0].isInstrumental) {
    withBreaks.push({
      startTime: 0,
      endTime: Number((monotonic[0].startTime - 0.1).toFixed(2)),
      text: 'Intro strumentale',
      isInstrumental: true,
    });
  }

  for (let i = 0; i < monotonic.length; i++) {
    const curr = monotonic[i];
    const prev = withBreaks[withBreaks.length - 1];
    if (prev && curr.startTime - prev.endTime >= 4.5 && !curr.isInstrumental && !prev.isInstrumental) {
      withBreaks.push({
        startTime: Number((prev.endTime + 0.15).toFixed(2)),
        endTime: Number((curr.startTime - 0.15).toFixed(2)),
        text: 'Interludio strumentale',
        isInstrumental: true,
      });
    }
    withBreaks.push(curr);
  }

  const last = withBreaks[withBreaks.length - 1];
  if (last && !last.isInstrumental && totalDuration > 0 && maxDur - last.endTime >= 5.0) {
    withBreaks.push({
      startTime: Number((last.endTime + 0.2).toFixed(2)),
      endTime: Number(maxDur.toFixed(2)),
      text: 'Outro strumentale',
      isInstrumental: true,
    });
  }

  return withBreaks;
}

function serializeCompactedLrc(lines: RawSyncedLine[]): string {
  return lines
    .map((line) => {
      const prefix = line.isInstrumental ? '♪ ' : '';
      return `${formatLrcTimestamp(line.startTime)} ${prefix}${line.text}`;
    })
    .join('\n');
}

function sendSseEvent(res: Response, event: string, payload: unknown): void {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function isGenericHint(value: string): boolean {
  const lower = value.toLowerCase().trim();
  return (
    !lower ||
    lower === 'la mia traccia' ||
    lower === 'artista' ||
    lower === 'senza titolo' ||
    lower === 'karasync demo' ||
    /^track\s*\d*$/i.test(lower) ||
    /^audio\s*\d*$/i.test(lower)
  );
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', (req: Request, res: Response, next: express.NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Audio-Mime, X-Track-Context'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, ffmpegAvailable: fs.existsSync(FFMPEG_BIN) });
  });

  // Remux / transcode browser MediaRecorder video into a fully seekable H.264/AAC MP4 (+faststart & 1s keyframes)
  app.post(
    '/api/remux-mp4',
    express.raw({
      type: (req) => {
        const ct = (req.headers['content-type'] || '').toLowerCase();
        return ct.startsWith('video/') || ct.startsWith('application/octet-stream');
      },
      limit: MAX_VIDEO_REMUX_BYTES,
    }),
    async (req: Request, res: Response) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Nessun dato video ricevuto per la finalizzazione MP4.' });
        return;
      }

      if (req.body.length > MAX_VIDEO_REMUX_BYTES) {
        res.status(413).json({ error: 'Il video supera la dimensione massima consentita (120 MB).' });
        return;
      }

      if (!fs.existsSync(FFMPEG_BIN)) {
        res.status(503).json({ error: 'Servizio di finalizzazione MP4 non disponibile sul server.' });
        return;
      }

      const contentType = (req.headers['content-type'] || '').toLowerCase();
      const inputExt = contentType.includes('mp4') ? '.mp4' : '.webm';
      const jobId = crypto.randomUUID();
      const tmpDir = os.tmpdir();
      const inputPath = path.join(tmpDir, `karasync-in-${jobId}${inputExt}`);
      const outputPath = path.join(tmpDir, `karasync-out-${jobId}.mp4`);

      try {
        await fsPromises.writeFile(inputPath, req.body);

        await new Promise<void>((resolve, reject) => {
          const ffmpegArgs = [
            '-y',
            '-fflags',
            '+genpts',
            '-i',
            inputPath,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0?',
            '-c:v',
            'libx264',
            '-profile:v',
            'main',
            '-level',
            '4.0',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-vsync',
            'cfr',
            '-r',
            '30',
            '-g',
            '30',
            '-keyint_min',
            '30',
            '-sc_threshold',
            '0',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-af',
            'aresample=async=1:first_pts=0',
            '-avoid_negative_ts',
            'make_zero',
            '-movflags',
            '+faststart',
            outputPath,
          ];

          const proc = spawn(FFMPEG_BIN, ffmpegArgs, {
            shell: false,
            stdio: ['ignore', 'ignore', 'pipe'],
          });

          let stderrTail = '';
          proc.stderr.on('data', (chunk: Buffer) => {
            stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200);
          });

          const timeout = setTimeout(() => {
            proc.kill('SIGKILL');
            reject(new Error('Timeout durante la codifica MP4.'));
          }, 150_000);

          const onClientClose = () => {
            if (!res.writableEnded) {
              proc.kill('SIGKILL');
            }
          };
          res.on('close', onClientClose);

          proc.on('error', (err) => {
            clearTimeout(timeout);
            res.off('close', onClientClose);
            reject(err);
          });

          proc.on('close', (code) => {
            clearTimeout(timeout);
            res.off('close', onClientClose);
            if (code === 0) {
              resolve();
            } else {
              reject(new Error(`FFmpeg terminato con codice ${code}: ${stderrTail.slice(-300)}`));
            }
          });
        });

        const mp4Buffer = await fsPromises.readFile(outputPath);
        if (mp4Buffer.length === 0) {
          throw new Error('File MP4 generato vuoto.');
        }

        if (!res.writableEnded) {
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('Content-Length', String(mp4Buffer.length));
          res.setHeader('Cache-Control', 'no-store');
          res.status(200).send(mp4Buffer);
        }
      } catch (err) {
        console.error(
          '[remux-mp4] error:',
          err instanceof Error ? err.message.slice(0, 300) : ''
        );
        if (!res.headersSent) {
          res.status(500).json({
            error: 'Impossibile ottimizzare il video MP4 sul server.',
          });
        }
      } finally {
        await Promise.all([
          fsPromises.unlink(inputPath).catch(() => undefined),
          fsPromises.unlink(outputPath).catch(() => undefined),
        ]);
      }
    }
  );

  app.post(
    '/api/extract-lyrics',
    express.raw({
      type: (req) => {
        const ct = (req.headers['content-type'] || '').toLowerCase();
        return ct.startsWith('audio/') || ct.startsWith('application/octet-stream');
      },
      limit: MAX_AUDIO_BYTES,
    }),
    async (req: Request, res: Response) => {
      const mimeHeader =
        (typeof req.headers['x-audio-mime'] === 'string'
          ? req.headers['x-audio-mime']
          : undefined) ?? req.headers['content-type'];

      const normalizedMime = normalizeAudioMime(mimeHeader);
      if (!normalizedMime) {
        res.status(400).json({
          error:
            'Formato audio non supportato. Carica un file MP3, WAV, M4A, OGG, AAC, FLAC o WebM.',
        });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({
          error: 'Nessun dato audio ricevuto. Riprova a caricare la canzone.',
        });
        return;
      }

      if (req.body.length > MAX_AUDIO_BYTES) {
        res.status(413).json({
          error: 'Il file audio supera il limite massimo consentito.',
        });
        return;
      }

      let ai: GoogleGenAI;
      try {
        ai = getGeminiClient();
      } catch (err) {
        const status = extractStatusCode(err);
        res.status(status).json({
          error:
            err instanceof Error
              ? err.message
              : 'Chiave API Gemini non configurata.',
        });
        return;
      }

      const contextHint = parseTrackContextHeader(req.headers['x-track-context']);

      // Stream live multi-pass progress via SSE so proxies never time out and users see each check
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let clientDisconnected = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientDisconnected = true;
        }
      });

      const keepaliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 8000);

      try {
        const base64Audio = req.body.toString('base64');
        const audioPart = {
          inlineData: {
            mimeType: normalizedMime,
            data: base64Audio,
          },
        };

        const acousticSummary = [
          contextHint.duration > 0
            ? `Durata reale file audio: ${contextHint.duration.toFixed(2)} secondi.`
            : '',
          contextHint.estimatedBpm
            ? `BPM stimato dall'analisi acustica: ~${contextHint.estimatedBpm} BPM.`
            : '',
          contextHint.titleHint && !isGenericHint(contextHint.titleHint)
            ? `Possibile titolo dal nome file: "${contextHint.titleHint}".`
            : '',
          contextHint.artistHint && !isGenericHint(contextHint.artistHint)
            ? `Possibile artista: "${contextHint.artistHint}".`
            : '',
          contextHint.instrumentalSpans && contextHint.instrumentalSpans.length > 0
            ? `Zone a bassa energia vocale rilevate acusticamente (secondi): ${contextHint.instrumentalSpans
                .map((s) => `${s.start}s-${s.end}s`)
                .join(', ')}.`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        const dialectProfile = getDialectProfile(contextHint.dialect);

        // ============================================================
        // PASS 1: Vocal Recognition + Instrumental Section Detection
        // ============================================================
        sendSseEvent(res, 'progress', {
          step: 1,
          totalSteps: 3,
          message:
            dialectProfile.id !== 'auto'
              ? `Fase 1/3 · Riconoscimento vocale (${dialectProfile.label}) e pause...`
              : 'Fase 1/3 · Riconoscimento vocale, lingua/dialetto e pause...',
        });

        const pass1Prompt = [
          'Sei un ingegnere del suono, dialettologo italiano e trascrittore musicale esperto di karaoke.',
          'Ascolta integralmente questa traccia audio dall’inizio alla fine.',
          acousticSummary,
          '',
          '--- GUIDA LINGUA & DIALETTO ---',
          `Profilo selezionato: ${dialectProfile.label}`,
          dialectProfile.orthographyRules,
          '',
          'Compiti:',
          '1. Determina se esiste voce cantata o parlata reale (hasVocals). Se è SOLO musica strumentale senza voce, imposta hasVocals=false.',
          '2. Se riconosci la canzone originale (titolo e artista), indicali con precisione; altrimenti lascia stringa vuota.',
          '3. Rileva il tempo reale (BPM), la metrica (es. "4/4", "3/4", "6/8") e la tonalità se percepibile.',
          '4. Trascrivi fedelmente ogni frase cantata nella lingua o nel DIALETTO REGIONALE esatto in cui viene cantata (rispettando apostrofi, elisioni, vocali dialettali e consonanti doppie autentiche, SENZA italianizzare le parole dialettali) con startTime e endTime in secondi esatti (es. 12.45), seguendo esattamente il ritmo della voce.',
          '5. Riconosci e inserisci esplicitamente tutte le parti musicali senza voce di almeno 3 secondi (Intro strumentale, Interludio strumentale, Assolo strumentale, Pausa musicale, Outro strumentale) impostando isInstrumental=true.',
        ].join('\n');

        const pass1Response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [audioPart, { text: pass1Prompt }],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                hasVocals: { type: Type.BOOLEAN },
                recognizedTitle: { type: Type.STRING },
                recognizedArtist: { type: Type.STRING },
                language: { type: Type.STRING },
                detectedBpm: { type: Type.NUMBER },
                timeSignature: { type: Type.STRING },
                musicalKey: { type: Type.STRING },
                lines: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      startTime: { type: Type.NUMBER },
                      endTime: { type: Type.NUMBER },
                      text: { type: Type.STRING },
                      isInstrumental: { type: Type.BOOLEAN },
                    },
                    required: ['startTime', 'endTime', 'text', 'isInstrumental'],
                  },
                },
              },
              required: ['hasVocals', 'lines'],
            },
          },
        });

        if (clientDisconnected) return;

        interface Pass1Result {
          hasVocals: boolean;
          recognizedTitle?: string;
          recognizedArtist?: string;
          language?: string;
          detectedBpm?: number;
          timeSignature?: string;
          musicalKey?: string;
          lines: RawSyncedLine[];
        }

        const pass1 = safeJsonParse<Pass1Result>(pass1Response.text, {
          hasVocals: false,
          lines: [],
        });

        const pass1VocalLines = (pass1.lines || []).filter((l) => !l.isInstrumental && l.text?.trim());

        if (!pass1.hasVocals && pass1VocalLines.length === 0) {
          const detectedBpm =
            pass1.detectedBpm && pass1.detectedBpm >= 45 && pass1.detectedBpm <= 220
              ? Math.round(pass1.detectedBpm)
              : contextHint.estimatedBpm ?? undefined;
          sendSseEvent(res, 'result', {
            instrumental: true,
            lyrics: [],
            rawText: '',
            verification: {
              bpm: detectedBpm,
              timeSignature: pass1.timeSignature || '4/4',
              musicalKey: pass1.musicalKey || undefined,
              lyricsMatchedOnline: false,
              sheetMusicAnalyzed: false,
              vocalLineCount: 0,
              instrumentalCount: 1,
              sources: [],
            },
          });
          res.end();
          return;
        }

        // ============================================================
        // PASS 2: Online Official Lyrics + Sheet Music / BPM Grounding
        // ============================================================
        sendSseEvent(res, 'progress', {
          step: 2,
          totalSteps: 3,
          message: 'Fase 2/3 · Ricerca testo ufficiale e spartito/BPM online...',
        });

        let webReferenceNotes = '';
        let sources: GroundedSource[] = [];
        let lyricsMatchedOnline = false;
        let sheetMusicAnalyzed = false;

        const candidateTitle =
          pass1.recognizedTitle?.trim() ||
          (!isGenericHint(contextHint.titleHint || '') ? contextHint.titleHint!.trim() : '');
        const candidateArtist =
          pass1.recognizedArtist?.trim() ||
          (!isGenericHint(contextHint.artistHint || '') ? contextHint.artistHint!.trim() : '');
        const sampleVerses = pass1VocalLines
          .slice(0, 4)
          .map((l) => l.text.trim())
          .join(' / ');

        if (candidateTitle || sampleVerses) {
          try {
            const searchPrompt = [
              'Cerca su internet usando Google Search per identificare e verificare con precisione questa canzone (inclusi brani in dialetto regionale italiano come napoletano, siciliano, romano, veneto, lombardo, pugliese, calabrese, sardo):',
              candidateTitle ? `Titolo candidato: "${candidateTitle}"` : '',
              candidateArtist ? `Artista candidato: "${candidateArtist}"` : '',
              pass1.language ? `Lingua/dialetto rilevato nell'audio: "${pass1.language}"` : '',
              dialectProfile.id !== 'auto'
                ? `Dialetto/lingua indicato dall'utente: "${dialectProfile.label}"`
                : '',
              `Parole chiave di verifica linguistica: ${dialectProfile.searchKeywords}`,
              sampleVerses ? `Versi ascoltati nell'audio: "${sampleVerses}"` : '',
              '',
              'Fornisci un resoconto preciso con:',
              '1. Titolo ufficiale e Artista ufficiale esatti del brano (se trovato con certezza).',
              '2. Il testo ufficiale completo e corretto nella sua grafia originale/dialettale autentica preso dai migliori siti di testi musicali (Genius, Musixmatch, AZLyrics, Testi Canzoni, Rockol, siti di testi napoletani/dialettali) e, per eventuali termini dialettali dubbi, verifica la grafia corretta sui dizionari/glossari dialettali online.',
              '3. Dati da spartito e analisi musicale (SongBPM, Tunebat, Musicnotes, MuseScore, Ultimate Guitar): BPM esatto, metrica/tempo (es. 4/4, 6/8), tonalità e struttura ritmica (intro, strofe, ritornelli, bridge, assoli strumentali).',
              'Se il brano è originale/inedito e non esiste online, fornisci comunque la verifica ortografica dialettale dei versi ascoltati e scrivi "BRANO_NON_TROVATO_ONLINE" se non esiste una pagina ufficiale del brano.',
            ]
              .filter(Boolean)
              .join('\n');

            const pass2Response = await ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: searchPrompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                tools: [{ googleSearch: {} }],
              },
            });

            if (clientDisconnected) return;

            const text2 = (pass2Response.text ?? '').trim();
            const chunks =
              pass2Response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

            const seenUris = new Set<string>();
            for (const chunk of chunks) {
              const uri = chunk.web?.uri;
              const title = chunk.web?.title;
              if (uri && /^https?:\/\//i.test(uri) && !seenUris.has(uri)) {
                seenUris.add(uri);
                sources.push({
                  title: (title || new URL(uri).hostname).trim(),
                  uri,
                });
              }
            }
            sources = sources.slice(0, 6);

            if (text2 && !text2.includes('BRANO_NON_TROVATO_ONLINE')) {
              webReferenceNotes = text2.slice(0, 12000);
              lyricsMatchedOnline = sources.length > 0 || text2.length > 180;
              sheetMusicAnalyzed =
                /\b(bpm|4\/4|3\/4|6\/8|12\/8|spartito|tonalit[àa]|accordi|ritornello|battut[ae])\b/i.test(
                  text2
                );
            }
          } catch (searchErr) {
            console.error(
              '[extract-lyrics] Pass 2 web search warning:',
              searchErr instanceof Error ? searchErr.message.slice(0, 200) : ''
            );
          }
        }

        // ============================================================
        // PASS 3: Cross-Check Audio + Web Lyrics + Score Rhythm & Compact
        // ============================================================
        sendSseEvent(res, 'progress', {
          step: 3,
          totalSteps: 3,
          message:
            'Fase 3/3 · Controllo incrociato ritmo, spartito e compattazione...',
        });

        const pass1CompactDraft = (pass1.lines || [])
          .slice(0, 220)
          .map(
            (l) =>
              `[${l.startTime.toFixed(2)}s -> ${l.endTime.toFixed(2)}s] ${
                l.isInstrumental ? '(STRUMENTALE) ' : ''
              }${l.text}`
          )
          .join('\n');

        const pass3Prompt = [
          'Sei il revisore finale di sincronizzazione karaoke ad altissima precisione di KaraSync.',
          'Hai a disposizione:',
          'A) L’AUDIO REALE della canzone allegato.',
          'B) La prima trascrizione vocale con tempi grezzi.',
          'C) I dati musicali acustici reali (durata, BPM stimato, pause strumentali).',
          webReferenceNotes
            ? 'D) Il testo ufficiale e i dati di spartito/BPM/metrica verificati dai migliori siti musicali online.'
            : 'D) Nessun testo esterno trovato: affidati all’ascolto ad alta precisione dell’audio reale.',
          '',
          '--- DATI ACUSTICI ---',
          acousticSummary,
          '',
          '--- BOZZA RICONOSCIMENTO VOCALE (FASE 1) ---',
          pass1CompactDraft,
          '',
          webReferenceNotes
            ? `--- RIFERIMENTO TESTI & SPARTITO ONLINE (FASE 2) ---\n${webReferenceNotes}\n`
            : '',
          '--- GUIDA ORTOGRAFICA DIALETTI & LINGUA ---',
          dialectProfile.orthographyRules,
          '',
          'REGOLE RIGOROSE DI CONFERMA E COMPATTAZIONE:',
          '1. INCROCIO TESTI & FEDELTÀ DIALETTALE: Correggi eventuali parole storpiate, ortografia dialettale, apostrofi, aferesi, elisioni, accenti e punteggiatura confrontando l’audio reale con il testo ufficiale online e le norme del dialetto. NON italianizzare mai le parole cantate in dialetto. Rispetta SEMPRE solo ciò che viene effettivamente cantato in QUESTO file audio (se la traccia è tagliata o è una cover/versione live, non inventare strofe assenti nell’audio).',
          '2. RITMO E SPARTITO REALI: Calibra startTime ed endTime al centesimo di secondo sull’attacco e sul rilascio reale della voce, rispettando il tempo reale (BPM), la metrica (es. 4/4) e le battute dello spartito.',
          '3. PARTI MUSICALI SENZA VOCE: Riconosci e mantieni esplicitamente tutte le parti strumentali senza canto di almeno 3 secondi (es. "Intro strumentale", "Interludio musicale", "Assolo strumentale", "Pausa musicale", "Outro strumentale") con isInstrumental=true e tempi esatti.',
          '4. COMPATTAZIONE KARAOKE: Ogni riga cantata deve essere chiara, ritmica e leggibile a schermo (idealmente 25-55 caratteri, spezzando versi troppo lunghi sul respiro musicale). Nessuna sovrapposizione di tempi, ordine cronologico rigoroso entro la durata reale del brano.',
          'Restituisci il JSON finale confermato e compattato.',
        ].join('\n');

        let finalLines: RawSyncedLine[] = pass1.lines || [];
        let finalTitle = pass1.recognizedTitle?.trim() || '';
        let finalArtist = pass1.recognizedArtist?.trim() || '';
        let finalBpm =
          pass1.detectedBpm && pass1.detectedBpm >= 45 && pass1.detectedBpm <= 220
            ? Math.round(pass1.detectedBpm)
            : contextHint.estimatedBpm ?? undefined;
        let finalTimeSig = pass1.timeSignature?.trim() || '4/4';
        let finalKey = pass1.musicalKey?.trim() || undefined;

        try {
          const pass3Response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [audioPart, { text: pass3Prompt }],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  confirmedTitle: { type: Type.STRING },
                  confirmedArtist: { type: Type.STRING },
                  bpm: { type: Type.NUMBER },
                  timeSignature: { type: Type.STRING },
                  musicalKey: { type: Type.STRING },
                  lyricsMatchedOnline: { type: Type.BOOLEAN },
                  sheetMusicAnalyzed: { type: Type.BOOLEAN },
                  lines: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        startTime: { type: Type.NUMBER },
                        endTime: { type: Type.NUMBER },
                        text: { type: Type.STRING },
                        isInstrumental: { type: Type.BOOLEAN },
                      },
                      required: ['startTime', 'endTime', 'text', 'isInstrumental'],
                    },
                  },
                },
                required: ['lines'],
              },
            },
          });

          if (clientDisconnected) return;

          interface Pass3Result {
            confirmedTitle?: string;
            confirmedArtist?: string;
            bpm?: number;
            timeSignature?: string;
            musicalKey?: string;
            lyricsMatchedOnline?: boolean;
            sheetMusicAnalyzed?: boolean;
            lines?: RawSyncedLine[];
          }

          const pass3 = safeJsonParse<Pass3Result>(pass3Response.text, {});
          if (Array.isArray(pass3.lines) && pass3.lines.length > 0) {
            finalLines = pass3.lines;
          }
          if (pass3.confirmedTitle?.trim()) finalTitle = pass3.confirmedTitle.trim();
          if (pass3.confirmedArtist?.trim()) finalArtist = pass3.confirmedArtist.trim();
          if (pass3.bpm && pass3.bpm >= 45 && pass3.bpm <= 220) {
            finalBpm = Math.round(pass3.bpm);
          }
          if (pass3.timeSignature?.trim()) finalTimeSig = pass3.timeSignature.trim();
          if (pass3.musicalKey?.trim()) finalKey = pass3.musicalKey.trim();
          if (typeof pass3.lyricsMatchedOnline === 'boolean') {
            lyricsMatchedOnline = pass3.lyricsMatchedOnline || lyricsMatchedOnline;
          }
          if (typeof pass3.sheetMusicAnalyzed === 'boolean') {
            sheetMusicAnalyzed = pass3.sheetMusicAnalyzed || sheetMusicAnalyzed;
          }
        } catch (pass3Err) {
          console.error(
            '[extract-lyrics] Pass 3 fallback to Pass 1:',
            pass3Err instanceof Error ? pass3Err.message.slice(0, 200) : ''
          );
        }

        // Final server-side compaction & strict beat/bounds verification
        const inferredDuration =
          contextHint.duration > 0
            ? contextHint.duration
            : finalLines.reduce((max, l) => Math.max(max, Number(l.endTime) || 0), 30);

        const compacted = compactAndVerifyTimeline(
          finalLines,
          inferredDuration,
          finalBpm
        );

        const vocalCount = compacted.filter((l) => !l.isInstrumental).length;
        const instrumentalCount = compacted.filter((l) => l.isInstrumental).length;

        if (vocalCount === 0) {
          sendSseEvent(res, 'result', {
            instrumental: true,
            lyrics: [],
            rawText: '',
            verification: {
              bpm: finalBpm,
              timeSignature: finalTimeSig,
              musicalKey: finalKey,
              lyricsMatchedOnline: false,
              sheetMusicAnalyzed: false,
              vocalLineCount: 0,
              instrumentalCount: Math.max(1, instrumentalCount),
              sources: [],
            },
          });
          res.end();
          return;
        }

        const rawLrc = serializeCompactedLrc(compacted);

        sendSseEvent(res, 'result', {
          instrumental: false,
          lyrics: compacted,
          rawText: rawLrc,
          verification: {
            detectedTitle: finalTitle || undefined,
            detectedArtist: finalArtist || undefined,
            bpm: finalBpm,
            timeSignature: finalTimeSig,
            musicalKey: finalKey,
            lyricsMatchedOnline,
            sheetMusicAnalyzed,
            vocalLineCount: vocalCount,
            instrumentalCount,
            sources,
          },
        });
        res.end();
      } catch (err: unknown) {
        const status = extractStatusCode(err);
        console.error(
          `[extract-lyrics] fatal status=${status}`,
          err instanceof Error ? err.message.slice(0, 300) : ''
        );

        let message =
          'Errore durante l’analisi della canzone. Riprova tra qualche istante.';
        if (status === 401 || status === 403) {
          message =
            'Chiave API Gemini non valida o priva di permessi. Controlla Settings > Secrets.';
        } else if (status === 429) {
          message =
            'Limite di richieste raggiunto temporaneamente. Riprova tra qualche secondo.';
        } else if (status === 413) {
          message = 'Il file audio è troppo grande per essere analizzato.';
        } else if (status === 400) {
          message =
            'Il formato o la dimensione della traccia audio non è stato accettato dal servizio di trascrizione.';
        }

        sendSseEvent(res, 'error', { error: message });
      } finally {
        clearInterval(keepaliveTimer);
        if (!res.writableEnded) {
          res.end();
        }
      }
    }
  );

  app.use(
    (
      err: { type?: string; status?: number },
      _req: Request,
      res: Response,
      next: express.NextFunction
    ) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({
          error: 'Il file audio supera il limite massimo consentito.',
        });
        return;
      }
      next(err);
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KaraSync server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
