import { LyricLine } from '../types';

let idCounter = 1;
export function createLineId(): string {
  idCounter += 1;
  return `line-${Date.now().toString(36)}-${idCounter}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimePrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function parseTimeInput(value: string): number | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (match) {
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    const frac = match[3] ? parseFloat(`0.${match[3]}`) : 0;
    return mins * 60 + secs + frac;
  }
  const num = parseFloat(trimmed);
  if (Number.isFinite(num) && num >= 0) return num;
  return null;
}

const LRC_LINE_REGEX = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
const INSTRUMENTAL_TEXT_REGEX =
  /^(?:♪|♫|\[?(?:intro|outro|assolo|solo|strumentale|instrumental|interludio|pausa musicale|bridge strumentale)\b)/i;

function detectInstrumentalLine(raw: string): { text: string; isInstrumental: boolean } {
  const trimmed = raw.trim();
  if (INSTRUMENTAL_TEXT_REGEX.test(trimmed)) {
    const clean = trimmed.replace(/^[♪♫\[\(\s]+|[\]\)\s]+$/g, '').trim();
    return { text: clean || 'Pausa musicale', isInstrumental: true };
  }
  return { text: trimmed, isInstrumental: false };
}

/**
 * Parses either LRC timestamped lyrics or plain text lyrics into LyricLine[].
 */
export function parseLyricsInput(
  rawText: string,
  totalDuration: number
): LyricLine[] {
  const safeDuration = Math.max(totalDuration || 30, 8);
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) return [];

  const parsedLrc: { startTime: number; text: string; isInstrumental: boolean }[] = [];
  for (const line of rawLines) {
    const match = line.match(LRC_LINE_REGEX);
    if (match) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const msPart = match[3] ? match[3].padEnd(3, '0').slice(0, 3) : '000';
      const startTime = mins * 60 + secs + parseInt(msPart, 10) / 1000;
      const detected = detectInstrumentalLine(match[4]);
      if (detected.text.length > 0) {
        parsedLrc.push({
          startTime,
          text: detected.text,
          isInstrumental: detected.isInstrumental,
        });
      }
    }
  }

  // If at least half the lines look like valid LRC timestamps, honor exact timestamps
  if (parsedLrc.length >= Math.max(1, Math.floor(rawLines.length * 0.5))) {
    parsedLrc.sort((a, b) => a.startTime - b.startTime);
    return parsedLrc.map((entry, idx) => {
      const nextStart = parsedLrc[idx + 1]?.startTime;
      const defaultEnd = Math.min(entry.startTime + 4.2, safeDuration);
      const endTime =
        nextStart !== undefined
          ? Math.max(entry.startTime + 0.4, Math.min(nextStart - 0.08, entry.startTime + (entry.isInstrumental ? 30 : 7)))
          : Math.max(entry.startTime + 0.6, Math.min(safeDuration, defaultEnd));

      return {
        id: createLineId(),
        text: entry.text,
        startTime: Number(entry.startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
        isInstrumental: entry.isInstrumental,
      };
    });
  }

  // Plain text distribution weighted by word/character length
  const introOffset = Math.min(2.0, safeDuration * 0.06);
  const outroMargin = Math.min(1.5, safeDuration * 0.05);
  const usableSpan = Math.max(safeDuration - introOffset - outroMargin, 4);

  const detectedLines = rawLines.map(detectInstrumentalLine);
  const weights = detectedLines.map((line) => Math.max(line.text.length, 10) + 6);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = introOffset;
  return detectedLines.map((entry, idx) => {
    const share = (weights[idx] / totalWeight) * usableSpan;
    const startTime = cursor;
    const endTime = Math.min(safeDuration, cursor + Math.max(share - 0.12, 0.5));
    cursor += share;
    return {
      id: createLineId(),
      text: entry.text,
      startTime: Number(startTime.toFixed(2)),
      endTime: Number(endTime.toFixed(2)),
      isInstrumental: entry.isInstrumental,
    };
  });
}

/**
 * Smart energy-aware auto-sync: detects vocal/active region from waveform peaks
 * and distributes lyric timings naturally across the active energy envelope.
 */
export function autoSyncWithAudioEnvelope(
  lines: LyricLine[],
  peaks: number[],
  totalDuration: number
): LyricLine[] {
  if (lines.length === 0) return [];
  const safeDuration = Math.max(totalDuration || 30, 8);

  let activeStart = Math.min(1.5, safeDuration * 0.05);
  let activeEnd = safeDuration * 0.96;

  if (peaks.length > 10) {
    const maxPeak = Math.max(...peaks, 0.01);
    const threshold = maxPeak * 0.18;
    const firstActiveIdx = peaks.findIndex((p) => p >= threshold);
    let lastActiveIdx = peaks.length - 1;
    for (let i = peaks.length - 1; i >= 0; i--) {
      if (peaks[i] >= threshold) {
        lastActiveIdx = i;
        break;
      }
    }
    if (firstActiveIdx >= 0 && lastActiveIdx > firstActiveIdx) {
      activeStart = (firstActiveIdx / peaks.length) * safeDuration;
      activeEnd = ((lastActiveIdx + 1) / peaks.length) * safeDuration;
    }
  }

  const span = Math.max(activeEnd - activeStart, 4);
  const weights = lines.map((l) => Math.max(l.text.length, 10) + 8);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = activeStart;
  return lines.map((line, idx) => {
    const durationSlice = (weights[idx] / totalWeight) * span;
    const startTime = cursor;
    const endTime = Math.min(safeDuration, cursor + Math.max(durationSlice - 0.14, 0.55));
    cursor += durationSlice;
    return {
      ...line,
      startTime: Number(startTime.toFixed(2)),
      endTime: Number(endTime.toFixed(2)),
    };
  });
}

/**
 * Exports LyricLine[] to standard LRC format.
 */
export function formatLrc(
  lines: LyricLine[],
  title: string,
  artist: string
): string {
  const header = [
    `[ti:${title || 'Senza Titolo'}]`,
    `[ar:${artist || 'Artista'}]`,
    `[by:KaraSync]`,
    '',
  ];

  const body = lines.map((line) => {
    const mins = Math.floor(line.startTime / 60);
    const secs = Math.floor(line.startTime % 60);
    const hundredths = Math.floor((line.startTime % 1) * 100);
    const stamp = `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}]`;
    const prefix = line.isInstrumental ? '♪ ' : '';
    return `${stamp} ${prefix}${line.text}`;
  });

  return [...header, ...body].join('\n');
}

export interface ActiveLyricState {
  activeIndex: number;
  lineProgress: number; // 0 to 1 sweep inside active line
  upcomingIndex: number;
  countdownSeconds: number | null; // e.g. 3, 2, 1 before first line or after long instrumental
}

export function getActiveLyricState(
  lines: LyricLine[],
  currentTime: number
): ActiveLyricState {
  if (lines.length === 0) {
    return {
      activeIndex: -1,
      lineProgress: 0,
      upcomingIndex: -1,
      countdownSeconds: null,
    };
  }

  // Check if currently inside a line
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (currentTime >= line.startTime && currentTime <= line.endTime) {
      const span = Math.max(line.endTime - line.startTime, 0.2);
      const rawProgress = (currentTime - line.startTime) / span;
      return {
        activeIndex: i,
        lineProgress: Math.max(0, Math.min(1, rawProgress)),
        upcomingIndex: i + 1 < lines.length ? i + 1 : -1,
        countdownSeconds: null,
      };
    }
  }

  // Check if before first line
  if (currentTime < lines[0].startTime) {
    const gap = lines[0].startTime - currentTime;
    return {
      activeIndex: -1,
      lineProgress: 0,
      upcomingIndex: 0,
      countdownSeconds: gap <= 3.5 && gap > 0.15 ? Math.ceil(gap) : null,
    };
  }

  // Between two lines: hold the previous line as 100% completed, check if next is coming soon
  for (let i = 0; i < lines.length - 1; i++) {
    if (currentTime > lines[i].endTime && currentTime < lines[i + 1].startTime) {
      const gapToNext = lines[i + 1].startTime - currentTime;
      const totalGap = lines[i + 1].startTime - lines[i].endTime;
      return {
        activeIndex: i,
        lineProgress: 1,
        upcomingIndex: i + 1,
        countdownSeconds:
          totalGap >= 4.0 && gapToNext <= 3.2 && gapToNext > 0.15
            ? Math.ceil(gapToNext)
            : null,
      };
    }
  }

  // After last line
  return {
    activeIndex: lines.length - 1,
    lineProgress: 1,
    upcomingIndex: -1,
    countdownSeconds: null,
  };
}
