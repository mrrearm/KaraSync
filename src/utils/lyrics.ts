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

// Small karaoke anticipation so highlighted lyrics appear right as the singer starts each phrase
const KARAOKE_LEAD_IN_SEC = 0.22;

export interface AcousticSyncContext {
  peaks?: number[];
  vocalEnergyPerSec?: number[];
  instrumentalSpans?: Array<{ start: number; end: number }>;
  bpm?: number | null;
}

function detectInstrumentalLine(raw: string): { text: string; isInstrumental: boolean } {
  const trimmed = raw.trim();
  if (INSTRUMENTAL_TEXT_REGEX.test(trimmed)) {
    const clean = trimmed.replace(/^[♪♫\[\(\s]+|[\]\)\s]+$/g, '').trim();
    return { text: clean || 'Pausa musicale', isInstrumental: true };
  }
  return { text: trimmed, isInstrumental: false };
}

/**
 * Estimates relative sung weight of a lyric line using syllable-like vowel groups & words.
 * More accurate than raw character count (avoids over-stretching short lines).
 */
function estimateLineWeight(text: string, isInstrumental: boolean): number {
  if (isInstrumental) return 6;
  const cleaned = text.replace(/[^\p{L}\p{N}\s']/gu, ' ').trim();
  if (!cleaned) return 4;
  const words = cleaned.split(/\s+/).filter(Boolean);
  const vowelClusters = cleaned.match(/[aeiouàèéìòóùAEIOUÀÈÉÌÒÓÙyY]+/g)?.length ?? words.length;
  // Blend syllables (primary driver of sung duration) with word transitions
  return Math.max(3, vowelClusters * 0.78 + words.length * 0.45);
}

interface TimeInterval {
  start: number;
  end: number;
}

/**
 * Computes active vocal intervals from the 320Hz–3200Hz vocal-band energy map,
 * skipping silent/instrumental intro, long mid-song breaks, and fade-out outro.
 */
function computeActiveVocalIntervals(
  safeDuration: number,
  acoustic?: AcousticSyncContext
): TimeInterval[] {
  const vocal = acoustic?.vocalEnergyPerSec ?? [];
  const peaks = acoustic?.peaks ?? [];
  const rawSpans = acoustic?.instrumentalSpans ?? [];

  let vocalStart = Math.min(1.2, safeDuration * 0.03);
  let vocalEnd = safeDuration * 0.93;

  if (vocal.length >= 6) {
    const maxV = Math.max(...vocal, 0.01);
    const startThreshold = Math.max(0.24, maxV * 0.28);
    // Slightly stricter threshold near the end so trailing instrumental fade-outs don't stretch lyrics
    const endThreshold = Math.max(0.30, maxV * 0.34);

    let firstSec = vocal.findIndex((v) => v >= startThreshold);
    if (firstSec < 0) firstSec = 0;

    let lastSec = vocal.length - 1;
    for (let s = vocal.length - 1; s >= firstSec; s--) {
      if (vocal[s] >= endThreshold) {
        lastSec = s;
        break;
      }
    }

    vocalStart = Math.max(0, firstSec - KARAOKE_LEAD_IN_SEC);
    vocalEnd = Math.min(safeDuration, lastSec + 1.0);
  } else if (peaks.length > 10) {
    const maxPeak = Math.max(...peaks, 0.01);
    const startThreshold = maxPeak * 0.2;
    const endThreshold = maxPeak * 0.28;
    const firstActiveIdx = peaks.findIndex((p) => p >= startThreshold);
    let lastActiveIdx = peaks.length - 1;
    for (let i = peaks.length - 1; i >= 0; i--) {
      if (peaks[i] >= endThreshold) {
        lastActiveIdx = i;
        break;
      }
    }
    if (firstActiveIdx >= 0 && lastActiveIdx > firstActiveIdx) {
      vocalStart = Math.max(
        0,
        (firstActiveIdx / peaks.length) * safeDuration - KARAOKE_LEAD_IN_SEC
      );
      vocalEnd = Math.min(
        safeDuration,
        ((lastActiveIdx + 1) / peaks.length) * safeDuration
      );
    }
  }

  if (vocalEnd - vocalStart < 4) {
    vocalStart = Math.min(1.0, safeDuration * 0.03);
    vocalEnd = Math.max(vocalStart + 4, safeDuration * 0.94);
  }

  // Subtract long mid-song instrumental spans (>= 4s) strictly inside [vocalStart, vocalEnd]
  const midBreaks = rawSpans
    .filter(
      (s) =>
        s.end - s.start >= 4 &&
        s.start > vocalStart + 3.5 &&
        s.end < vocalEnd - 3.5
    )
    .sort((a, b) => a.start - b.start);

  if (midBreaks.length === 0) {
    return [{ start: vocalStart, end: vocalEnd }];
  }

  const intervals: TimeInterval[] = [];
  let cursor = vocalStart;
  for (const brk of midBreaks) {
    const segEnd = Math.max(cursor, brk.start);
    if (segEnd - cursor >= 1.5) {
      intervals.push({ start: cursor, end: segEnd });
    }
    cursor = Math.max(cursor, Math.max(0, brk.end - KARAOKE_LEAD_IN_SEC));
  }
  if (vocalEnd - cursor >= 1.5) {
    intervals.push({ start: cursor, end: vocalEnd });
  }

  return intervals.length > 0 ? intervals : [{ start: vocalStart, end: vocalEnd }];
}

/**
 * Maps a virtual offset `t` in [0, totalActiveDuration] onto real song timeline
 * across piecewise active vocal intervals.
 */
function mapActiveOffsetToTimeline(
  offset: number,
  intervals: TimeInterval[]
): number {
  let remaining = Math.max(0, offset);
  for (let i = 0; i < intervals.length; i++) {
    const seg = intervals[i];
    const segLen = Math.max(0, seg.end - seg.start);
    if (remaining <= segLen || i === intervals.length - 1) {
      return Math.min(seg.end, seg.start + remaining);
    }
    remaining -= segLen;
  }
  return intervals[intervals.length - 1]?.end ?? 0;
}

/**
 * Distributes lines across active vocal intervals with syllable-weighted pacing,
 * optional stanza pause bonuses, and snappy karaoke sweep endings.
 */
function distributeLinesAcrossIntervals(
  entries: Array<{
    id?: string;
    text: string;
    isInstrumental: boolean;
    stanzaBreakBefore?: boolean;
  }>,
  safeDuration: number,
  acoustic?: AcousticSyncContext
): LyricLine[] {
  if (entries.length === 0) return [];

  const intervals = computeActiveVocalIntervals(safeDuration, acoustic);
  const totalActiveSpan = Math.max(
    4,
    intervals.reduce((sum, seg) => sum + Math.max(0, seg.end - seg.start), 0)
  );

  // Small extra pause weight when the user left a blank line between stanzas
  const weights = entries.map((entry, idx) => {
    const base = estimateLineWeight(entry.text, entry.isInstrumental);
    const stanzaBonus = idx > 0 && entry.stanzaBreakBefore ? 1.8 : 0;
    return { base, stanzaBonus, total: base + stanzaBonus };
  });
  const totalWeight = weights.reduce((acc, w) => acc + w.total, 0);

  let activeCursor = 0;
  return entries.map((entry, idx) => {
    const w = weights[idx];
    const prePause = (w.stanzaBonus / totalWeight) * totalActiveSpan;
    const lineSlice = (w.base / totalWeight) * totalActiveSpan;

    activeCursor += prePause;
    const startTime = mapActiveOffsetToTimeline(activeCursor, intervals);
    const rawEndTime = mapActiveOffsetToTimeline(
      activeCursor + lineSlice,
      intervals
    );
    activeCursor += lineSlice;

    // Leave a natural ~10% breath tail (clamped 0.12s..0.38s) so the karaoke highlight
    // completes briskly with the singer instead of lagging into the next phrase.
    const realSpan = Math.max(0.45, rawEndTime - startTime);
    const breathGap = Math.min(0.38, Math.max(0.12, realSpan * 0.1));
    const endTime = Math.min(
      safeDuration,
      Math.max(startTime + 0.4, rawEndTime - breathGap)
    );

    return {
      id: entry.id ?? createLineId(),
      text: entry.text,
      startTime: Number(startTime.toFixed(2)),
      endTime: Number(endTime.toFixed(2)),
      isInstrumental: entry.isInstrumental,
    };
  });
}

export function hasLrcTimestamps(rawText: string): boolean {
  const nonEmpty = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (nonEmpty.length === 0) return false;
  let lrcCount = 0;
  for (const line of nonEmpty) {
    if (LRC_LINE_REGEX.test(line)) lrcCount += 1;
  }
  return lrcCount >= Math.max(1, Math.floor(nonEmpty.length * 0.5));
}

/**
 * Parses either LRC timestamped lyrics or plain text lyrics into LyricLine[].
 * When acoustic context is provided, plain text is automatically aligned to the
 * song's active vocal intervals instead of stretching sluggishly into silent intros/outros.
 */
export function parseLyricsInput(
  rawText: string,
  totalDuration: number,
  acoustic?: AcousticSyncContext
): LyricLine[] {
  const safeDuration = Math.max(totalDuration || 30, 8);
  const splitLines = rawText.split(/\r?\n/);

  const nonEmptyEntries: Array<{ raw: string; stanzaBreakBefore: boolean }> = [];
  let sawBlankLine = false;
  for (const line of splitLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (nonEmptyEntries.length > 0) sawBlankLine = true;
      continue;
    }
    nonEmptyEntries.push({
      raw: trimmed,
      stanzaBreakBefore: sawBlankLine,
    });
    sawBlankLine = false;
  }

  if (nonEmptyEntries.length === 0) return [];

  const parsedLrc: { startTime: number; text: string; isInstrumental: boolean }[] = [];
  for (const { raw } of nonEmptyEntries) {
    const match = raw.match(LRC_LINE_REGEX);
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
  if (parsedLrc.length >= Math.max(1, Math.floor(nonEmptyEntries.length * 0.5))) {
    parsedLrc.sort((a, b) => a.startTime - b.startTime);
    return parsedLrc.map((entry, idx) => {
      const nextStart = parsedLrc[idx + 1]?.startTime;
      const defaultEnd = Math.min(entry.startTime + 4.2, safeDuration);
      const endTime =
        nextStart !== undefined
          ? Math.max(
              entry.startTime + 0.4,
              Math.min(nextStart - 0.08, entry.startTime + (entry.isInstrumental ? 30 : 7))
            )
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

  // Plain text distribution aligned to active vocal intervals & syllable weight
  const detectedEntries = nonEmptyEntries.map(({ raw, stanzaBreakBefore }) => ({
    ...detectInstrumentalLine(raw),
    stanzaBreakBefore,
  }));

  return distributeLinesAcrossIntervals(detectedEntries, safeDuration, acoustic);
}

/**
 * Smart vocal-band & energy-aware auto-sync: detects vocal/active regions from
 * vocalEnergyPerSec + instrumentalSpans + waveform peaks and aligns lyric pacing.
 */
export function autoSyncWithAudioEnvelope(
  lines: LyricLine[],
  peaks: number[],
  totalDuration: number,
  vocalEnergyPerSec?: number[],
  instrumentalSpans?: Array<{ start: number; end: number }>
): LyricLine[] {
  if (lines.length === 0) return [];
  const safeDuration = Math.max(totalDuration || 30, 8);
  return distributeLinesAcrossIntervals(
    lines.map((l) => ({
      id: l.id,
      text: l.text,
      isInstrumental: Boolean(l.isInstrumental),
    })),
    safeDuration,
    { peaks, vocalEnergyPerSec, instrumentalSpans }
  );
}

/**
 * Globally shifts all lyric timestamps earlier (negative delta) or later (positive delta).
 */
export function shiftLyricsTiming(
  lines: LyricLine[],
  deltaSeconds: number,
  totalDuration: number
): LyricLine[] {
  if (lines.length === 0 || !Number.isFinite(deltaSeconds)) return lines;
  const safeDuration = Math.max(totalDuration || 30, 8);

  return lines.map((line) => {
    const span = Math.max(0.35, line.endTime - line.startTime);
    const nextStart = Math.max(
      0,
      Math.min(Math.max(0, safeDuration - 0.4), line.startTime + deltaSeconds)
    );
    const nextEnd = Math.min(safeDuration, Math.max(nextStart + 0.35, nextStart + span));
    return {
      ...line,
      startTime: Number(nextStart.toFixed(2)),
      endTime: Number(nextEnd.toFixed(2)),
    };
  });
}

/**
 * Globally speeds up (factor < 1, e.g. 0.95) or slows down (factor > 1, e.g. 1.05)
 * the scrolling pace of all lyrics anchored to the first line's start time.
 */
export function scaleLyricsPacing(
  lines: LyricLine[],
  scaleFactor: number,
  totalDuration: number
): LyricLine[] {
  if (lines.length === 0 || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    return lines;
  }
  const safeDuration = Math.max(totalDuration || 30, 8);
  const anchor = lines[0].startTime;

  return lines.map((line, idx) => {
    const relStart = Math.max(0, line.startTime - anchor);
    const relEnd = Math.max(relStart + 0.35, line.endTime - anchor);
    const nextStart = Math.max(
      0,
      Math.min(Math.max(0, safeDuration - 0.4), anchor + relStart * scaleFactor)
    );
    let nextEnd = Math.min(
      safeDuration,
      Math.max(nextStart + 0.35, anchor + relEnd * scaleFactor)
    );

    // Ensure no overlap with next line after scaling
    if (idx < lines.length - 1) {
      const nextLineStart = Math.max(
        0,
        Math.min(
          Math.max(0, safeDuration - 0.4),
          anchor + Math.max(0, lines[idx + 1].startTime - anchor) * scaleFactor
        )
      );
      if (nextEnd > nextLineStart - 0.06 && nextLineStart > nextStart + 0.35) {
        nextEnd = nextLineStart - 0.06;
      }
    }

    return {
      ...line,
      startTime: Number(nextStart.toFixed(2)),
      endTime: Number(nextEnd.toFixed(2)),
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
