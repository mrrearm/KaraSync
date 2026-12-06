import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  Music,
  Play,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  DIALECT_OPTIONS,
  DialectId,
  ExtractionVerificationMeta,
  LyricLine,
} from '../types';
import { formatTime } from '../utils/lyrics';
import { ExtractLyricsProgress } from '../utils/transcription';

interface StudioPanelProps {
  title: string;
  artist: string;
  audioFileName: string;
  duration: number;
  estimatedBpm: number | null;
  rawText: string;
  lyrics: LyricLine[];
  activeIndex: number;
  isAnalyzingAudio: boolean;
  isExtractingLyrics: boolean;
  extractionProgress: ExtractLyricsProgress | null;
  verificationMeta: ExtractionVerificationMeta | null;
  dialect: DialectId;
  autoExtractOnUpload: boolean;
  extractionError: string | null;
  extractionNotice: string | null;
  onTitleChange: (val: string) => void;
  onArtistChange: (val: string) => void;
  onDialectChange: (val: DialectId) => void;
  onAudioFileSelect: (file: File) => void;
  onLoadDemo: () => void;
  onRawTextChange: (text: string) => void;
  onImportLyricsFile: (file: File) => void;
  onExtractLyrics: () => void;
  onCancelExtraction: () => void;
  onToggleAutoExtract: (enabled: boolean) => void;
  onAutoSync: () => void;
  onShiftAllLyrics: (deltaSeconds: number) => void;
  onScaleLyricsTempo: (scaleFactor: number) => void;
  onSeekToLine: (time: number) => void;
  onOpenSyncTab: () => void;
}

export const StudioPanel: React.FC<StudioPanelProps> = ({
  title,
  artist,
  audioFileName,
  duration,
  estimatedBpm,
  rawText,
  lyrics,
  activeIndex,
  isAnalyzingAudio,
  isExtractingLyrics,
  extractionProgress,
  verificationMeta,
  dialect,
  autoExtractOnUpload,
  extractionError,
  extractionNotice,
  onTitleChange,
  onArtistChange,
  onDialectChange,
  onAudioFileSelect,
  onLoadDemo,
  onRawTextChange,
  onImportLyricsFile,
  onExtractLyrics,
  onCancelExtraction,
  onToggleAutoExtract,
  onAutoSync,
  onShiftAllLyrics,
  onScaleLyricsTempo,
  onSeekToLine,
  onOpenSyncTab,
}) => {
  const audioInputRef = useRef<HTMLInputElement>(null);
  const lyricsInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingAudio, setIsDraggingAudio] = useState(false);
  const [lyricsMode, setLyricsMode] = useState<'edit' | 'read'>('edit');

  const handleAudioDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingAudio(false);
    const file = e.dataTransfer.files?.[0];
    if (
      file &&
      (file.type.startsWith('audio/') ||
        /\.(mp3|wav|m4a|ogg|aac|flac|webm)$/i.test(file.name))
    ) {
      onAudioFileSelect(file);
    }
  };

  const progressPct = extractionProgress
    ? Math.max(
        10,
        Math.round((extractionProgress.step / Math.max(1, extractionProgress.totalSteps)) * 100)
      )
    : 18;

  const displayBpm = verificationMeta?.bpm ?? estimatedBpm;

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-y-auto overflow-x-hidden divide-y divide-white/[0.08]">
      {/* Section 1: Audio Track Upload & Metadata */}
      <section className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white">1. Traccia Audio</h2>
          <button
            type="button"
            onClick={onLoadDemo}
            className="text-xs font-medium text-[#A1A5B5] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Usa brano demo
          </button>
        </div>

        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onAudioFileSelect(file);
            e.target.value = '';
          }}
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => audioInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              audioInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingAudio(true);
          }}
          onDragLeave={() => setIsDraggingAudio(false)}
          onDrop={handleAudioDrop}
          className={`group rounded-xl border border-dashed px-4 py-3.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3B5C] ${
            isDraggingAudio
              ? 'border-[#FF3B5C] bg-[#FF3B5C]/10'
              : 'border-white/[0.14] bg-[#13151B] hover:border-white/[0.28]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#1A1D26] flex items-center justify-center shrink-0 text-[#FF3B5C]">
              {isAnalyzingAudio ? (
                <div className="w-4 h-4 rounded-full border-2 border-[#FF3B5C] border-t-transparent animate-spin" />
              ) : (
                <Music className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-white truncate">
                {audioFileName || 'Carica la tua canzone'}
              </p>
              <p className="text-xs text-[#8D92A3] mt-0.5 tabular-nums truncate">
                {isAnalyzingAudio
                  ? 'Analisi forma d’onda, ritmo BPM e pause...'
                  : `${formatTime(duration)}${displayBpm ? ` · ~${displayBpm} BPM` : ''} · MP3, WAV, M4A`}
              </p>
            </div>
            <Upload className="w-4 h-4 text-[#8D92A3] group-hover:text-white transition-colors shrink-0" />
          </div>
        </div>

        {/* Auto-extract switch on new song upload */}
        <button
          type="button"
          role="switch"
          aria-checked={autoExtractOnUpload}
          onClick={() => onToggleAutoExtract(!autoExtractOnUpload)}
          className="w-full flex items-center justify-between gap-3 py-1 text-xs text-[#C6CAD6] hover:text-white transition-colors cursor-pointer"
        >
          <span className="text-left">
            Estrai e verifica testo automaticamente al caricamento
          </span>
          <span
            className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
              autoExtractOnUpload ? 'bg-[#FF3B5C]' : 'bg-white/[0.14]'
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full bg-white transition-transform ${
                autoExtractOnUpload ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="track-title"
              className="block text-xs font-medium text-[#8D92A3] mb-1.5"
            >
              Titolo brano
            </label>
            <input
              id="track-title"
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="Es. Notte d'Estate"
              className="w-full rounded-lg bg-[#13151B] border border-white/[0.1] px-3 py-2 text-sm text-white placeholder-[#5B6070] focus:outline-none focus:border-[#FF3B5C] transition-colors"
            />
          </div>
          <div>
            <label
              htmlFor="track-artist"
              className="block text-xs font-medium text-[#8D92A3] mb-1.5"
            >
              Artista
            </label>
            <input
              id="track-artist"
              type="text"
              value={artist}
              onChange={(e) => onArtistChange(e.target.value)}
              placeholder="Es. Il tuo nome"
              className="w-full rounded-lg bg-[#13151B] border border-white/[0.1] px-3 py-2 text-sm text-white placeholder-[#5B6070] focus:outline-none focus:border-[#FF3B5C] transition-colors"
            />
          </div>
        </div>
      </section>

      {/* Section 2: Lyrics Input / Live Reading Teleprompter */}
      <section className="p-4 sm:p-5 flex-1 flex flex-col min-h-[320px] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-sm font-semibold text-white">2. Testo Karaoke</h2>

          {/* Interactive segmented mode switch (Edit vs Read/Follow) */}
          <div className="flex items-center p-0.5 rounded-lg bg-[#13151B] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setLyricsMode('edit')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                lyricsMode === 'edit'
                  ? 'bg-white/[0.12] text-white'
                  : 'text-[#8D92A3] hover:text-white'
              }`}
            >
              Scrivi
            </button>
            <button
              type="button"
              onClick={() => setLyricsMode('read')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                lyricsMode === 'read'
                  ? 'bg-white/[0.12] text-white'
                  : 'text-[#8D92A3] hover:text-white'
              }`}
            >
              Leggi ({lyrics.length})
            </button>
          </div>
        </div>

        <input
          ref={lyricsInputRef}
          type="file"
          accept=".txt,.lrc,text/plain"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportLyricsFile(file);
            e.target.value = '';
          }}
        />

        {/* Lingua / Dialetto regionale per ortografia dialettale precisa */}
        <div className="space-y-1.5">
          <label
            htmlFor="dialect-select"
            className="block text-xs font-medium text-[#8D92A3]"
          >
            Lingua o dialetto del brano
          </label>
          <select
            id="dialect-select"
            value={dialect}
            disabled={isExtractingLyrics}
            onChange={(e) => onDialectChange(e.target.value as DialectId)}
            className="w-full rounded-lg bg-[#13151B] border border-white/[0.1] px-3 py-2 text-xs font-medium text-white focus:outline-none focus:border-[#FF3B5C] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {DIALECT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id} className="bg-[#13151B] text-white">
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* One-click multi-pass verified extraction from song + web lyrics + rhythm/score */}
        {!isExtractingLyrics ? (
          <button
            type="button"
            onClick={onExtractLyrics}
            disabled={isAnalyzingAudio || duration <= 0}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FF3B5C] hover:bg-[#E53251] disabled:opacity-50 text-xs font-semibold text-white text-center transition-colors cursor-pointer"
          >
            <AudioLines className="w-4 h-4 shrink-0" />
            <span>Estrai e verifica testo dalla canzone</span>
          </button>
        ) : (
          <div className="rounded-xl bg-[#13151B] border border-[#FF3B5C]/40 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-white min-w-0">
                <Loader2 className="w-3.5 h-3.5 text-[#FF3B5C] animate-spin shrink-0" />
                <span className="truncate">
                  {extractionProgress?.message ||
                    'Analisi vocale, ricerca testi e allineamento ritmo...'}
                </span>
              </div>
              <button
                type="button"
                onClick={onCancelExtraction}
                title="Annulla estrazione"
                className="p-1 rounded text-[#8D92A3] hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#FF3B5C] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Confirmed verification summary (clean unboxed metadata + sources) */}
        {verificationMeta && !isExtractingLyrics && verificationMeta.vocalLineCount > 0 && (
          <div className="rounded-lg bg-[#13151B] border border-white/[0.08] px-3 py-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#E5E7F0]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
              <span>
                {verificationMeta.lyricsMatchedOnline
                  ? 'Testo confermato e allineato al ritmo'
                  : 'Testo estratto dall’audio e allineato al ritmo'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8D92A3] tabular-nums">
              {verificationMeta.bpm && <span>{verificationMeta.bpm} BPM</span>}
              {verificationMeta.timeSignature && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{verificationMeta.timeSignature}</span>
                </>
              )}
              {verificationMeta.musicalKey && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{verificationMeta.musicalKey}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{verificationMeta.vocalLineCount} versi</span>
              {verificationMeta.instrumentalCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {verificationMeta.instrumentalCount}{' '}
                    {verificationMeta.instrumentalCount === 1
                      ? 'pausa musicale'
                      : 'pause musicali'}
                  </span>
                </>
              )}
            </div>

            {verificationMeta.sources.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] text-[#757A8C]">
                <span>Fonti:</span>
                {verificationMeta.sources.slice(0, 4).map((src) => (
                  <a
                    key={src.uri}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[#A1A5B5] hover:text-white transition-colors max-w-[140px] truncate"
                  >
                    <span className="truncate">{src.title}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {extractionNotice && !extractionError && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg bg-[#13151B] border border-white/[0.12] px-3 py-2 text-xs text-[#C6CAD6] leading-relaxed"
          >
            <Info className="w-4 h-4 text-[#A1A5B5] shrink-0 mt-0.5" />
            <span>{extractionNotice}</span>
          </div>
        )}

        {extractionError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg bg-[#261319] border border-[#FF3B5C]/35 px-3 py-2 text-xs text-[#F9B4C0] leading-relaxed"
          >
            <AlertCircle className="w-4 h-4 text-[#FF3B5C] shrink-0 mt-0.5" />
            <span>{extractionError}</span>
          </div>
        )}

        {lyricsMode === 'edit' ? (
          <>
            <textarea
              value={rawText}
              onChange={(e) => onRawTextChange(e.target.value)}
              disabled={isExtractingLyrics}
              placeholder={`Carica una canzone cantata per estrarre e verificare automaticamente testo, pause musicali e ritmo, oppure incolla qui i versi (.LRC):\n\n[00:00.00] ♪ Intro strumentale\n[00:04.20] Prima riga del brano`}
              rows={8}
              className="w-full flex-1 min-h-[160px] rounded-xl bg-[#13151B] border border-white/[0.1] p-3.5 text-sm leading-relaxed text-white placeholder-[#5B6070] focus:outline-none focus:border-[#FF3B5C] disabled:opacity-60 resize-none transition-colors"
            />

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onAutoSync}
                disabled={lyrics.length === 0 || isExtractingLyrics}
                className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#FF3B5C] shrink-0" />
                <span>Auto-Sincronizza</span>
              </button>

              <button
                type="button"
                onClick={() => lyricsInputRef.current?.click()}
                disabled={isExtractingLyrics}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-white/[0.1] hover:border-white/[0.22] disabled:opacity-40 text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Carica .TXT / .LRC</span>
              </button>
            </div>

            {lyrics.length > 0 && (
              <div className="rounded-lg bg-[#13151B] border border-white/[0.08] p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#8D92A3]">
                  <span className="font-medium text-[#D1D4DF]">
                    Regola sincronia testo
                  </span>
                  <span>Anticipo e velocità</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={isExtractingLyrics}
                    onClick={() => onShiftAllLyrics(-0.5)}
                    className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[11px] font-medium text-white transition-colors cursor-pointer"
                  >
                    Anticipa -0.5s
                  </button>
                  <button
                    type="button"
                    disabled={isExtractingLyrics}
                    onClick={() => onShiftAllLyrics(0.5)}
                    className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[11px] font-medium text-white transition-colors cursor-pointer"
                  >
                    Posticipa +0.5s
                  </button>
                  <button
                    type="button"
                    disabled={isExtractingLyrics}
                    onClick={() => onScaleLyricsTempo(0.95)}
                    className="px-2.5 py-1.5 rounded-md bg-[#FF3B5C]/15 hover:bg-[#FF3B5C]/25 border border-[#FF3B5C]/30 disabled:opacity-40 text-[11px] font-semibold text-[#FF8FA3] hover:text-white transition-colors cursor-pointer"
                  >
                    Testo più veloce (+5%)
                  </button>
                  <button
                    type="button"
                    disabled={isExtractingLyrics}
                    onClick={() => onScaleLyricsTempo(1.05)}
                    className="px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-[11px] font-medium text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
                  >
                    Testo più lento (-5%)
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8D92A3] pt-1">
              <span>Vuoi rifinire il timing al decimo di secondo?</span>
              <button
                type="button"
                onClick={onOpenSyncTab}
                className="inline-flex items-center gap-1 text-[#FF3B5C] hover:text-[#ff607b] font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Sincronizza a tempo
              </button>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto space-y-1 pr-1">
            {lyrics.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-sm text-[#8D92A3]">
                  Nessun testo inserito ancora.
                </p>
                <button
                  type="button"
                  onClick={() => setLyricsMode('edit')}
                  className="text-xs font-medium text-[#FF3B5C] hover:underline cursor-pointer"
                >
                  Inserisci o estrai il testo della canzone
                </button>
              </div>
            ) : (
              lyrics.map((line, index) => {
                const isActive = index === activeIndex;
                return (
                  <button
                    key={line.id}
                    type="button"
                    onClick={() => onSeekToLine(line.startTime)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#FF3B5C]/15 text-white'
                        : 'hover:bg-white/[0.04] text-[#A1A5B5]'
                    }`}
                  >
                    <span className="font-mono text-[11px] tabular-nums pt-0.5 text-[#757A8C] shrink-0 w-10">
                      {formatTime(line.startTime)}
                    </span>
                    <span
                      className={`text-sm leading-snug flex-1 ${
                        line.isInstrumental
                          ? 'italic text-[#8D92A3]'
                          : isActive
                            ? 'font-semibold text-white'
                            : 'font-normal'
                      }`}
                    >
                      {line.isInstrumental ? `♪ ${line.text}` : line.text}
                    </span>
                    <Play className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-0 group-hover:opacity-100 text-[#FF3B5C]" />
                  </button>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
};
