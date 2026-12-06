import React, { useEffect, useState } from 'react';
import {
  Download,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { LyricLine } from '../types';
import {
  createLineId,
  formatLrc,
  formatTimePrecise,
} from '../utils/lyrics';
import { saveBlobFile } from '../utils/platform';

interface SyncPanelProps {
  title: string;
  artist: string;
  lyrics: LyricLine[];
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  activeIndex: number;
  onUpdateLyrics: (next: LyricLine[]) => void;
  onShiftAllLyrics: (deltaSeconds: number) => void;
  onScaleLyricsTempo: (scaleFactor: number) => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onNotify: (msg: string) => void;
}

export const SyncPanel: React.FC<SyncPanelProps> = ({
  title,
  artist,
  lyrics,
  currentTime,
  duration,
  isPlaying,
  activeIndex,
  onUpdateLyrics,
  onShiftAllLyrics,
  onScaleLyricsTempo,
  onTogglePlay,
  onSeek,
  onNotify,
}) => {
  const [tapMode, setTapMode] = useState(false);
  const [tapCursor, setTapCursor] = useState(0);

  const stampCurrentLine = () => {
    if (lyrics.length === 0 || tapCursor >= lyrics.length) return;
    const stampedTime = Number(Math.max(0, currentTime).toFixed(2));

    const updated = lyrics.map((line, idx) => {
      if (idx === tapCursor) {
        const nextLineStart = lyrics[idx + 1]?.startTime;
        const estimatedEnd =
          nextLineStart && nextLineStart > stampedTime + 0.5
            ? Math.min(nextLineStart - 0.08, stampedTime + 5.0)
            : Math.min(duration || stampedTime + 4.0, stampedTime + 4.0);
        return {
          ...line,
          startTime: stampedTime,
          endTime: Number(Math.max(stampedTime + 0.5, estimatedEnd).toFixed(2)),
        };
      }
      if (idx === tapCursor - 1) {
        // Close previous line right before this line starts
        const tightenedEnd = Math.max(
          line.startTime + 0.4,
          stampedTime - 0.08
        );
        return {
          ...line,
          endTime: Number(tightenedEnd.toFixed(2)),
        };
      }
      return line;
    });

    onUpdateLyrics(updated);

    if (tapCursor + 1 >= lyrics.length) {
      setTapMode(false);
      onNotify('Sincronizzazione completata per tutte le righe.');
    } else {
      setTapCursor(tapCursor + 1);
    }
  };

  // Allow pressing Enter or Shift+Space while in Tap Sync mode
  useEffect(() => {
    if (!tapMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.code === 'KeyT' || e.code === 'Enter') {
        e.preventDefault();
        stampCurrentLine();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const handleStartTapSync = () => {
    if (lyrics.length === 0) return;
    setTapCursor(0);
    setTapMode(true);
    onSeek(0);
    if (!isPlaying) {
      onTogglePlay();
    }
  };

  const nudgeLine = (index: number, delta: number) => {
    const updated = lyrics.map((line, idx) => {
      if (idx !== index) return line;
      const nextStart = Math.max(0, Math.min(duration, line.startTime + delta));
      const length = Math.max(0.5, line.endTime - line.startTime);
      const nextEnd = Math.min(duration, nextStart + length);
      return {
        ...line,
        startTime: Number(nextStart.toFixed(2)),
        endTime: Number(nextEnd.toFixed(2)),
      };
    });
    onUpdateLyrics(updated);
  };

  const updateLineText = (index: number, text: string) => {
    const updated = lyrics.map((l, i) => (i === index ? { ...l, text } : l));
    onUpdateLyrics(updated);
  };

  const toggleLineInstrumental = (index: number) => {
    const updated = lyrics.map((l, i) =>
      i === index ? { ...l, isInstrumental: !l.isInstrumental } : l
    );
    onUpdateLyrics(updated);
  };

  const removeLine = (index: number) => {
    onUpdateLyrics(lyrics.filter((_, i) => i !== index));
  };

  const addLine = () => {
    const last = lyrics[lyrics.length - 1];
    const start = last ? Math.min(duration - 1, last.endTime + 0.2) : 1.0;
    const end = Math.min(duration || start + 3, start + 3.0);
    onUpdateLyrics([
      ...lyrics,
      {
        id: createLineId(),
        text: 'Nuova riga del testo',
        startTime: Number(Math.max(0, start).toFixed(2)),
        endTime: Number(Math.max(start + 0.6, end).toFixed(2)),
        isInstrumental: false,
      },
    ]);
  };

  const handleDownloadLrc = async () => {
    try {
      const content = formatLrc(lyrics, title, artist);
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const fileName = `${(title || 'karasync').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.lrc`;
      const res = await saveBlobFile(blob, fileName, 'text/plain;charset=utf-8');
      if (res.method === 'android-native') {
        onNotify(`File .LRC salvato in ${res.location || 'Download/KaraSync'}.`);
      } else {
        onNotify('File .LRC scaricato.');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Impossibile scaricare il file .LRC.'
      );
    }
  };

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-hidden divide-y divide-white/[0.08]">
      {/* Live Tap-to-Sync Studio Control */}
      <section className="p-4 sm:p-5 space-y-3.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">
              Sincronizzazione a Tempo
            </h2>
            <p className="text-xs text-[#8D92A3] mt-0.5">
              Premi a ritmo mentre ascolti per fissare ogni verso.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadLrc()}
            disabled={lyrics.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.1] hover:border-white/[0.24] disabled:opacity-40 text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Esporta .LRC
          </button>
        </div>

        {!tapMode ? (
          <button
            type="button"
            onClick={handleStartTapSync}
            disabled={lyrics.length === 0}
            className="w-full py-3 px-4 rounded-xl bg-[#FF3B5C] hover:bg-[#E53251] disabled:opacity-40 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            Avvia Sync Live dall’inizio
          </button>
        ) : (
          <div className="space-y-3 rounded-xl bg-[#13151B] border border-[#FF3B5C]/40 p-3.5 sm:p-4">
            <div className="flex items-center justify-between text-xs text-[#A1A5B5] tabular-nums">
              <span>
                Riga {Math.min(tapCursor + 1, lyrics.length)} di {lyrics.length}
              </span>
              <span className="font-mono text-white">
                {formatTimePrecise(currentTime)}
              </span>
            </div>

            <p className="text-sm font-semibold text-white leading-snug min-h-[2.5rem] break-words">
              {lyrics[tapCursor]?.isInstrumental
                ? `♪ ${lyrics[tapCursor].text}`
                : lyrics[tapCursor]?.text || 'Completato'}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={stampCurrentLine}
                className="flex-1 min-w-[160px] py-2.5 px-3 rounded-lg bg-[#FF3B5C] hover:bg-[#E53251] text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Segna Riga Ora (Invio / T)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (tapCursor > 0) {
                    const prevIdx = tapCursor - 1;
                    setTapCursor(prevIdx);
                    onSeek(Math.max(0, lyrics[prevIdx].startTime - 1.5));
                  }
                }}
                disabled={tapCursor === 0}
                title="Ripeti riga precedente"
                className="p-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-30 text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setTapMode(false)}
                className="px-3 py-2.5 rounded-lg border border-white/[0.12] hover:border-white/[0.25] text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Fine
              </button>
            </div>
          </div>
        )}

        {lyrics.length > 0 && !tapMode && (
          <div className="rounded-lg bg-[#13151B] border border-white/[0.08] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#8D92A3]">
              <span className="font-medium text-[#D1D4DF]">
                Calibrazione globale
              </span>
              <span>Applica a tutte le righe</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { label: '-0.5s', delta: -0.5 },
                { label: '-0.2s', delta: -0.2 },
                { label: '+0.2s', delta: 0.2 },
                { label: '+0.5s', delta: 0.5 },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => onShiftAllLyrics(btn.delta)}
                  className="py-1.5 px-1 rounded-md bg-white/[0.06] hover:bg-white/[0.14] text-[11px] font-mono font-medium text-white transition-colors cursor-pointer"
                >
                  {btn.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onScaleLyricsTempo(0.95)}
                className="py-1.5 px-2 rounded-md bg-[#FF3B5C]/15 hover:bg-[#FF3B5C]/25 border border-[#FF3B5C]/30 text-[11px] font-semibold text-[#FF8FA3] hover:text-white transition-colors cursor-pointer"
              >
                Più veloce (+5%)
              </button>
              <button
                type="button"
                onClick={() => onScaleLyricsTempo(1.05)}
                className="py-1.5 px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.14] text-[11px] font-medium text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
              >
                Più lento (-5%)
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Per-Line Timestamp Fine Tuning List */}
      <section className="flex-1 overflow-y-auto p-4 space-y-2">
        {lyrics.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8D92A3]">
            Aggiungi il testo nella scheda Studio per modificare i tempi.
          </div>
        ) : (
          lyrics.map((line, index) => {
            const isCurrent = tapMode ? index === tapCursor : index === activeIndex;
            return (
              <div
                key={line.id}
                className={`rounded-lg border px-3 py-2.5 space-y-2 transition-colors ${
                  isCurrent
                    ? 'bg-[#171922] border-[#FF3B5C]/50'
                    : 'bg-[#13151B] border-white/[0.06] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSeek(line.startTime)}
                    title="Ascolta da questa riga"
                    className="p-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.14] text-[#D1D4DF] hover:text-white transition-colors shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                  </button>

                  <input
                    type="text"
                    value={line.text}
                    onChange={(e) => updateLineText(index, e.target.value)}
                    aria-label={`Testo riga ${index + 1}`}
                    className={`flex-1 min-w-0 bg-transparent text-sm focus:outline-none border-b border-transparent focus:border-[#FF3B5C] pb-0.5 ${
                      line.isInstrumental
                        ? 'italic text-[#A1A5B5]'
                        : 'text-white'
                    }`}
                  />

                  <button
                    type="button"
                    onClick={() => toggleLineInstrumental(index)}
                    title={
                      line.isInstrumental
                        ? 'Segnata come parte strumentale (clicca per convertire in voce)'
                        : 'Segna come parte musicale senza voce'
                    }
                    className={`px-1.5 py-1 rounded text-xs font-medium transition-colors shrink-0 cursor-pointer ${
                      line.isInstrumental
                        ? 'bg-[#FF3B5C]/20 text-[#FF3B5C]'
                        : 'text-[#64697B] hover:text-white'
                    }`}
                  >
                    ♪
                  </button>

                  <button
                    type="button"
                    onClick={() => removeLine(index)}
                    title="Elimina riga"
                    className="p-1.5 rounded-md text-[#757A8C] hover:text-[#FF3B5C] transition-colors shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#8D92A3]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => nudgeLine(index, -0.2)}
                      title="Anticipa 0.2s"
                      className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[#D1D4DF] transition-colors cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="text-[#D1D4DF] min-w-[4.2rem] text-center">
                      {formatTimePrecise(line.startTime)}
                    </span>
                    <button
                      type="button"
                      onClick={() => nudgeLine(index, 0.2)}
                      title="Posticipa 0.2s"
                      className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[#D1D4DF] transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <span className="text-[#64697B]">
                    → {formatTimePrecise(line.endTime)}
                  </span>
                </div>
              </div>
            );
          })
        )}

        <button
          type="button"
          onClick={addLine}
          className="w-full py-2.5 rounded-lg border border-dashed border-white/[0.12] hover:border-white/[0.26] text-xs font-medium text-[#A1A5B5] hover:text-white transition-colors cursor-pointer"
        >
          + Aggiungi riga manuale
        </button>
      </section>
    </div>
  );
};
