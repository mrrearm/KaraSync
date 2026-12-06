import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Save,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ACCENT_COLORS,
  ASPECT_DIMENSIONS,
  AspectRatio,
  BACKDROP_PRESETS,
  DEFAULT_STYLE,
  DialectId,
  ExtractionVerificationMeta,
  KaraokeProjectMeta,
  LyricLine,
  VideoStyleConfig,
  WorkspaceTab,
} from './types';
import {
  AcousticAnalysisResult,
  analyzeAudioBlob,
  createDemoSongBundle,
} from './utils/audio';
import { renderKaraokeFrame } from './utils/canvasRenderer';
import {
  autoSyncWithAudioEnvelope,
  formatLrc,
  formatTime,
  getActiveLyricState,
  hasLrcTimestamps,
  parseLyricsInput,
  scaleLyricsPacing,
  shiftLyricsTiming,
} from './utils/lyrics';
import {
  deleteProjectRecord,
  listSavedProjects,
  loadProjectRecord,
  saveProjectRecord,
} from './utils/storage';
import {
  ExportedVideoResult,
  recordKaraokeVideo,
} from './utils/videoExporter';
import { exportStandaloneKaraokeHtml } from './utils/htmlExporter';
import { getApkDownloadUrl, isAndroidApkRuntime } from './utils/platform';
import {
  extractLyricsFromAudio,
  ExtractLyricsProgress,
} from './utils/transcription';
import { LibraryPanel } from './components/LibraryPanel';
import { ClipMode, SocialExportDock } from './components/SocialExportDock';
import { StudioPanel } from './components/StudioPanel';
import { StylePanel } from './components/StylePanel';
import { SyncPanel } from './components/SyncPanel';
import { WaveformScrubber } from './components/WaveformScrubber';

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');

  // Project state
  const [projectId, setProjectId] = useState<string>(() => `proj-${Date.now()}`);
  const [title, setTitle] = useState<string>("Notte d'Estate");
  const [artist, setArtist] = useState<string>('KaraSync Demo');
  const [audioFileName, setAudioFileName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [duration, setDuration] = useState<number>(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [vocalEnergyPerSec, setVocalEnergyPerSec] = useState<number[]>([]);
  const [estimatedBpm, setEstimatedBpm] = useState<number | null>(null);
  const [instrumentalSpans, setInstrumentalSpans] = useState<
    Array<{ start: number; end: number }>
  >([]);
  const [isAnalyzingAudio, setIsAnalyzingAudio] = useState<boolean>(false);
  const [isExtractingLyrics, setIsExtractingLyrics] = useState<boolean>(false);
  const [extractionProgress, setExtractionProgress] =
    useState<ExtractLyricsProgress | null>(null);
  const [verificationMeta, setVerificationMeta] =
    useState<ExtractionVerificationMeta | null>(null);
  const [dialect, setDialect] = useState<DialectId>('auto');
  const [autoExtractOnUpload, setAutoExtractOnUpload] = useState<boolean>(true);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);
  const [style, setStyle] = useState<VideoStyleConfig>(DEFAULT_STYLE);

  // Binary blob refs for persistence
  const audioBlobRef = useRef<Blob | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const customBackdropBlobRef = useRef<Blob | null>(null);
  const [customBackdropUrl, setCustomBackdropUrl] = useState<string | null>(null);

  // Audio playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const freqBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);

  // Canvas & Backdrop image refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const backdropImageRef = useRef<HTMLImageElement | null>(null);

  // Fullscreen Reading & Singing Mode
  const [isFullscreenMode, setIsFullscreenMode] = useState(false);

  // Library & Save state
  const [savedProjects, setSavedProjects] = useState<KaraokeProjectMeta[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Video & HTML export state
  const [clipMode, setClipMode] = useState<ClipMode>('full');
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingHtml, setIsExportingHtml] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatusLabel, setExportStatusLabel] = useState<string>('');
  const [exportedVideo, setExportedVideo] = useState<ExportedVideoResult | null>(
    null
  );
  const exportAbortRef = useRef<AbortController | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3400);
  }, []);

  // Ensure Web Audio graph is wired once onto the <audio> element
  const ensureAudioGraph = useCallback(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return null;

    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audioEl);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;

      const dest = ctx.createMediaStreamDestination();

      source.connect(analyser);
      analyser.connect(ctx.destination);
      analyser.connect(dest);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      mediaDestRef.current = dest;
      freqBufferRef.current = new Uint8Array(
        new ArrayBuffer(analyser.frequencyBinCount)
      );
    }

    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume();
    }

    return {
      ctx: audioCtxRef.current,
      analyser: analyserRef.current!,
      mediaDest: mediaDestRef.current!,
    };
  }, []);

  const attachAudioBlob = useCallback(
    async (
      blob: Blob,
      fileName: string,
      presetDuration?: number
    ): Promise<AcousticAnalysisResult> => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsPlaying(false);
      setCurrentTime(0);

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }

      const objectUrl = URL.createObjectURL(blob);
      audioUrlRef.current = objectUrl;
      audioBlobRef.current = blob;
      setAudioFileName(fileName);

      if (audioRef.current) {
        audioRef.current.src = objectUrl;
        audioRef.current.load();
      }

      setIsAnalyzingAudio(true);
      try {
        const result = await analyzeAudioBlob(blob, 110);
        setWaveformPeaks(result.peaks);
        setVocalEnergyPerSec(result.vocalEnergyPerSec);
        setDuration(result.duration);
        setEstimatedBpm(result.estimatedBpm);
        setInstrumentalSpans(result.instrumentalSpans);
        return result;
      } catch {
        const fallbackDur = presetDuration ?? 30;
        setDuration(fallbackDur);
        setWaveformPeaks(Array.from({ length: 80 }, () => 0.35));
        setVocalEnergyPerSec([]);
        setEstimatedBpm(null);
        setInstrumentalSpans([]);
        return {
          peaks: [],
          duration: fallbackDur,
          estimatedBpm: null,
          vocalEnergyPerSec: [],
          instrumentalSpans: [],
        };
      } finally {
        setIsAnalyzingAudio(false);
      }
    },
    []
  );

  // Load built-in playable demo song
  const loadDemoTrack = useCallback(async () => {
    const demo = createDemoSongBundle();
    setProjectId(`demo-${Date.now()}`);
    setTitle(demo.title);
    setArtist(demo.artist);
    setRawText(demo.rawText);
    setLyrics(demo.lyrics);
    setVerificationMeta(null);
    setExtractionError(null);
    setExtractionNotice(null);
    await attachAudioBlob(demo.audioBlob, demo.audioFileName, demo.duration);
  }, [attachAudioBlob]);

  // Initial boot: load demo + saved library
  useEffect(() => {
    void loadDemoTrack();
    listSavedProjects()
      .then(setSavedProjects)
      .catch(() => undefined);

    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      extractAbortRef.current?.abort();
    };
  }, [loadDemoTrack]);

  // Preload active backdrop image into HTMLImageElement for smooth 60fps canvas rendering
  useEffect(() => {
    let url: string | null = null;
    if (style.backdropId === 'custom' && customBackdropUrl) {
      url = customBackdropUrl;
    } else {
      const preset = BACKDROP_PRESETS.find((p) => p.id === style.backdropId);
      url = preset?.imageUrl ?? null;
    }

    if (!url) {
      backdropImageRef.current = null;
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      backdropImageRef.current = img;
    };
    img.onerror = () => {
      backdropImageRef.current = null;
    };
    img.src = url;
  }, [style.backdropId, customBackdropUrl]);

  // Sync audio element volume/mute
  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.volume = isMuted ? 0 : volume;
  }, [volume, isMuted]);

  // Live 60fps Karaoke Canvas Rendering Loop
  const dims = ASPECT_DIMENSIONS[style.aspectRatio];

  useEffect(() => {
    let rafId = 0;

    const renderLoop = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        if (canvas.width !== dims.width || canvas.height !== dims.height) {
          canvas.width = dims.width;
          canvas.height = dims.height;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          let freqData: Uint8Array | null = null;
          if (analyserRef.current && freqBufferRef.current && isPlaying) {
            analyserRef.current.getByteFrequencyData(freqBufferRef.current);
            freqData = freqBufferRef.current;
          }

          const liveTime = audioRef.current
            ? audioRef.current.currentTime
            : currentTime;

          renderKaraokeFrame({
            ctx,
            width: dims.width,
            height: dims.height,
            currentTime: liveTime,
            duration,
            title,
            artist,
            lyrics,
            style,
            backdropImage: backdropImageRef.current,
            frequencyData: freqData,
            isPlaying,
            bpm: verificationMeta?.bpm ?? estimatedBpm,
          });
        }
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, [
    dims.width,
    dims.height,
    duration,
    title,
    artist,
    lyrics,
    style,
    isPlaying,
    currentTime,
    verificationMeta?.bpm,
    estimatedBpm,
  ]);

  // Playback handlers
  const handleTogglePlay = useCallback(async () => {
    const audioEl = audioRef.current;
    if (!audioEl || !audioEl.src) return;

    if (audioEl.paused) {
      ensureAudioGraph();
      try {
        await audioEl.play();
        setIsPlaying(true);
      } catch {
        notify('Premi di nuovo Play per avviare l’audio.');
      }
    } else {
      audioEl.pause();
      setIsPlaying(false);
    }
  }, [ensureAudioGraph, notify]);

  const handleSeek = useCallback((nextTime: number) => {
    const audioEl = audioRef.current;
    const clamped = Math.max(0, Math.min(duration || 0, nextTime));
    if (audioEl) {
      audioEl.currentTime = clamped;
    }
    setCurrentTime(clamped);
  }, [duration]);

  // Keyboard shortcuts: Space for Play/Pause, Escape to exit fullscreen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape' && isFullscreenMode) {
        setIsFullscreenMode(false);
        return;
      }

      if (e.code === 'Space' && !isEditingText && !isExporting) {
        e.preventDefault();
        void handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, isFullscreenMode, isExporting]);

  // Extract synced lyrics directly from the loaded audio song with 3-pass web & rhythm verification
  const handleExtractLyrics = useCallback(
    async (
      overrideBlob?: Blob,
      overrideFileName?: string,
      overrideAcoustic?: AcousticAnalysisResult,
      overrideTitle?: string,
      overrideArtist?: string
    ) => {
      const targetBlob = overrideBlob ?? audioBlobRef.current;
      const targetFileName = overrideFileName ?? audioFileName;
      const targetDuration = overrideAcoustic?.duration ?? duration;
      const targetBpm = overrideAcoustic?.estimatedBpm ?? estimatedBpm;
      const targetSpans = overrideAcoustic?.instrumentalSpans ?? instrumentalSpans;
      const targetTitle = overrideTitle ?? title;
      const targetArtist = overrideArtist ?? artist;

      if (!targetBlob) {
        notify('Carica prima una canzone per estrarne il testo.');
        return;
      }

      extractAbortRef.current?.abort();
      const controller = new AbortController();
      extractAbortRef.current = controller;

      setIsExtractingLyrics(true);
      setExtractionError(null);
      setExtractionNotice(null);
      setExtractionProgress({
        step: 1,
        totalSteps: 3,
        message: 'Fase 1/3 · Riconoscimento vocale e sezioni strumentali...',
      });

      try {
        const result = await extractLyricsFromAudio(
          targetBlob,
          targetFileName,
          {
            duration: targetDuration,
            estimatedBpm: targetBpm,
            titleHint: targetTitle,
            artistHint: targetArtist,
            dialect,
            instrumentalSpans: targetSpans,
          },
          (progress) => setExtractionProgress(progress),
          controller.signal
        );

        setVerificationMeta(result.verification);
        if (result.verification.bpm) {
          setEstimatedBpm(result.verification.bpm);
        }

        if (result.instrumental || result.lyrics.length === 0) {
          const bpmText = result.verification.bpm
            ? ` (${result.verification.bpm} BPM)`
            : '';
          const msg = `Traccia strumentale rilevata${bpmText}: nessuna voce cantata trovata. Carica una canzone con voce oppure incolla il testo manualmente.`;
          setExtractionNotice(msg);
          notify('Nessuna voce rilevata: traccia strumentale.');
          return;
        }

        setRawText(result.rawText);
        setLyrics(result.lyrics);

        // Auto-fill recognized title/artist if current metadata is still generic
        if (
          result.verification.detectedTitle &&
          (!targetTitle.trim() ||
            targetTitle === "Notte d'Estate" ||
            targetTitle ===
              targetFileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '))
        ) {
          setTitle(result.verification.detectedTitle);
        }
        if (
          result.verification.detectedArtist &&
          (!targetArtist.trim() ||
            targetArtist === 'La mia traccia' ||
            targetArtist === 'KaraSync Demo')
        ) {
          setArtist(result.verification.detectedArtist);
        }

        const matchedLabel = result.verification.lyricsMatchedOnline
          ? 'verificato con fonti online'
          : 'estratto dall’audio';
        notify(
          `Testo ${matchedLabel} (${result.verification.vocalLineCount} versi${
            result.verification.instrumentalCount > 0
              ? ` · ${result.verification.instrumentalCount} pause musicali`
              : ''
          }).`
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          notify('Estrazione del testo annullata.');
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Errore durante l’estrazione del testo dalla canzone.';
        setExtractionError(message);
        notify(message);
      } finally {
        if (extractAbortRef.current === controller) {
          extractAbortRef.current = null;
        }
        setIsExtractingLyrics(false);
        setExtractionProgress(null);
      }
    },
    [audioFileName, duration, estimatedBpm, instrumentalSpans, title, artist, dialect, notify]
  );

  const handleCancelExtraction = useCallback(() => {
    extractAbortRef.current?.abort();
  }, []);

  // Upload user song file
  const handleAudioFileSelect = async (file: File) => {
    const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    setTitle(cleanTitle);
    setArtist('La mia traccia');
    setExtractionError(null);
    setExtractionNotice(null);
    setVerificationMeta(null);
    const result = await attachAudioBlob(file, file.name);

    if (autoExtractOnUpload) {
      notify('Canzone caricata: avvio riconoscimento vocale e verifica testi...');
      void handleExtractLyrics(file, file.name, result, cleanTitle, 'La mia traccia');
      return;
    }

    if (rawText.trim().length > 0) {
      const parsed = parseLyricsInput(rawText, result.duration, {
        peaks: result.peaks,
        vocalEnergyPerSec: result.vocalEnergyPerSec,
        instrumentalSpans: result.instrumentalSpans,
        bpm: result.estimatedBpm,
      });
      setLyrics(parsed);
    }
    notify(`Canzone caricata: ${file.name}`);
  };

  // Raw lyrics text edit (automatically aligns plain pasted text to active vocal regions)
  const handleRawTextChange = (nextRaw: string) => {
    setRawText(nextRaw);
    const parsed = parseLyricsInput(nextRaw, duration || 30, {
      peaks: waveformPeaks,
      vocalEnergyPerSec,
      instrumentalSpans,
      bpm: estimatedBpm,
    });
    setLyrics(parsed);
  };

  // Import .txt or .lrc lyrics file
  const handleImportLyricsFile = async (file: File) => {
    try {
      const text = await file.text();
      setRawText(text);
      const parsed = parseLyricsInput(text, duration || 30, {
        peaks: waveformPeaks,
        vocalEnergyPerSec,
        instrumentalSpans,
        bpm: estimatedBpm,
      });
      setLyrics(parsed);
      setExtractionError(null);
      setExtractionNotice(null);
      notify(`Testo importato (${parsed.length} righe).`);
    } catch {
      notify('Impossibile leggere il file di testo selezionato.');
    }
  };

  // Auto-sync lyrics to vocal-band energy & instrumental spans
  const handleAutoSync = () => {
    if (lyrics.length === 0) return;
    const synced = autoSyncWithAudioEnvelope(
      lyrics,
      waveformPeaks,
      duration || 30,
      vocalEnergyPerSec,
      instrumentalSpans
    );
    setLyrics(synced);
    if (hasLrcTimestamps(rawText)) {
      const lrcLines = formatLrc(synced, title, artist)
        .split('\n')
        .filter((line) => /^\[\d{2}:\d{2}/.test(line))
        .join('\n');
      if (lrcLines) setRawText(lrcLines);
    }
    notify('Testo sincronizzato automaticamente sulle parti cantate.');
  };

  // Shift all lyrics earlier/later in one tap (fixes uniform lag or lead)
  const handleShiftAllLyrics = (deltaSeconds: number) => {
    if (lyrics.length === 0) return;
    const shifted = shiftLyricsTiming(lyrics, deltaSeconds, duration || 30);
    setLyrics(shifted);
    if (hasLrcTimestamps(rawText)) {
      const lrcLines = formatLrc(shifted, title, artist)
        .split('\n')
        .filter((line) => /^\[\d{2}:\d{2}/.test(line))
        .join('\n');
      if (lrcLines) setRawText(lrcLines);
    }
    const label =
      deltaSeconds < 0
        ? `Testo anticipato di ${Math.abs(deltaSeconds).toFixed(1)}s`
        : `Testo posticipato di ${deltaSeconds.toFixed(1)}s`;
    notify(label);
  };

  // Speed up (< 1) or slow down (> 1) overall lyric scrolling pace in one tap
  const handleScaleLyricsTempo = (scaleFactor: number) => {
    if (lyrics.length === 0) return;
    const scaled = scaleLyricsPacing(lyrics, scaleFactor, duration || 30);
    setLyrics(scaled);
    if (hasLrcTimestamps(rawText)) {
      const lrcLines = formatLrc(scaled, title, artist)
        .split('\n')
        .filter((line) => /^\[\d{2}:\d{2}/.test(line))
        .join('\n');
      if (lrcLines) setRawText(lrcLines);
    }
    const pct = Math.round(Math.abs(1 - scaleFactor) * 100);
    notify(
      scaleFactor < 1
        ? `Scorrimento testo velocizzato (+${pct}%).`
        : `Scorrimento testo rallentato (-${pct}%).`
    );
  };

  // Update lyrics from SyncPanel (keep LRC timestamps & instrumental markers intact)
  const handleUpdateLyrics = (nextLyrics: LyricLine[]) => {
    setLyrics(nextLyrics);
    const lrcLines = formatLrc(nextLyrics, title, artist)
      .split('\n')
      .filter((line) => /^\[\d{2}:\d{2}/.test(line))
      .join('\n');
    setRawText(lrcLines || nextLyrics.map((l) => l.text).join('\n'));
  };

  // Upload custom cover photo
  const handleUploadCustomBackdrop = (file: File) => {
    if (customBackdropUrl) {
      URL.revokeObjectURL(customBackdropUrl);
    }
    const url = URL.createObjectURL(file);
    customBackdropBlobRef.current = file;
    setCustomBackdropUrl(url);
    setStyle((prev) => ({ ...prev, backdropId: 'custom' }));
    notify('Immagine di sfondo applicata al video karaoke.');
  };

  // Save project to IndexedDB
  const handleSaveProject = async () => {
    setIsSaving(true);
    try {
      const id = projectId || `proj-${Date.now()}`;
      setProjectId(id);
      await saveProjectRecord({
        id,
        title: title.trim() || 'Senza titolo',
        artist: artist.trim() || 'Artista',
        lyrics,
        rawText,
        duration,
        style,
        audioFileName,
        updatedAt: Date.now(),
        audioBlob: audioBlobRef.current ?? undefined,
        customBackdropBlob: customBackdropBlobRef.current ?? undefined,
      });
      const updatedList = await listSavedProjects();
      setSavedProjects(updatedList);
      notify('Progetto salvato nella Libreria locale.');
    } catch {
      notify('Impossibile salvare il progetto sul browser.');
    } finally {
      setIsSaving(false);
    }
  };

  // Load project from IndexedDB
  const handleLoadProject = async (id: string) => {
    try {
      const record = await loadProjectRecord(id);
      if (!record) return;
      setProjectId(record.id);
      setTitle(record.title);
      setArtist(record.artist);
      setLyrics(record.lyrics);
      setRawText(record.rawText);
      setStyle(record.style);

      if (record.customBackdropBlob) {
        if (customBackdropUrl) URL.revokeObjectURL(customBackdropUrl);
        const bgUrl = URL.createObjectURL(record.customBackdropBlob);
        customBackdropBlobRef.current = record.customBackdropBlob;
        setCustomBackdropUrl(bgUrl);
      }

      if (record.audioBlob) {
        await attachAudioBlob(
          record.audioBlob,
          record.audioFileName || 'traccia-salvata.audio',
          record.duration
        );
      } else {
        setDuration(record.duration);
      }

      setActiveTab('studio');
      notify(`Progetto aperto: ${record.title}`);
    } catch {
      notify('Errore nel caricamento del progetto salvato.');
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await deleteProjectRecord(id);
      const updated = await listSavedProjects();
      setSavedProjects(updated);
      notify('Progetto eliminato dalla Libreria.');
    } catch {
      notify('Errore durante l’eliminazione.');
    }
  };

  // Start real-time video export (Canvas + Audio)
  const handleStartExport = async () => {
    const canvas = canvasRef.current;
    const audioEl = audioRef.current;
    if (!canvas || !audioEl || duration <= 0) {
      notify('Carica una traccia audio prima di esportare il video.');
      return;
    }

    const graph = ensureAudioGraph();
    if (!graph) return;

    if (exportedVideo) {
      URL.revokeObjectURL(exportedVideo.url);
      setExportedVideo(null);
    }

    const clipStart =
      clipMode === 'full'
        ? 0
        : currentTime < duration - 4
          ? currentTime
          : 0;
    const clipLen =
      clipMode === 'full' ? duration : clipMode === '15s' ? 15 : 30;
    const clipEnd = Math.min(duration, clipStart + clipLen);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    setIsExporting(true);
    setExportProgress(0);
    setExportStatusLabel('Preparazione video MP4 con timeline...');
    setIsPlaying(false);

    try {
      const result = await recordKaraokeVideo({
        canvas,
        audioElement: audioEl,
        audioDestination: graph.mediaDest,
        audioBlob: audioBlobRef.current,
        startTime: clipStart,
        endTime: clipEnd,
        duration,
        title,
        artist,
        lyrics,
        style,
        backdropImage: backdropImageRef.current,
        bpm: verificationMeta?.bpm ?? estimatedBpm,
        onProgress: (pct) => setExportProgress(pct),
        onStatus: (label) => setExportStatusLabel(label),
        signal: controller.signal,
      });
      setExportedVideo(result);
      notify(
        result.remuxedSeekable
          ? 'Video MP4 pronto! Puoi scorrere liberamente avanti e indietro sulla timeline.'
          : 'Video karaoke creato! Scaricalo o condividilo subito.'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('Registrazione video annullata.');
      } else {
        notify(
          err instanceof Error
            ? err.message
            : 'Errore durante l’esportazione del video.'
        );
      }
    } finally {
      setIsExporting(false);
      setExportStatusLabel('');
      setIsPlaying(false);
      exportAbortRef.current = null;
    }
  };

  const handleExportStandaloneHtml = async () => {
    if (duration <= 0) {
      notify('Carica una traccia audio prima di esportare la versione HTML.');
      return;
    }
    setIsExportingHtml(true);
    try {
      let absoluteApkUrl: string | null = null;
      if (!isAndroidApkRuntime() && typeof window !== 'undefined' && /^https?:/i.test(window.location.protocol)) {
        absoluteApkUrl = new URL(getApkDownloadUrl(), window.location.href).href;
      }
      const fileName = await exportStandaloneKaraokeHtml({
        title,
        artist,
        lyrics,
        style,
        audioBlob: audioBlobRef.current,
        apkDownloadUrl: absoluteApkUrl,
      });
      notify(`Versione HTML salvata: ${fileName}`);
    } catch {
      notify('Impossibile generare il file HTML karaoke.');
    } finally {
      setIsExportingHtml(false);
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleTopBarExportClick = () => {
    const dock = document.getElementById('social-export-dock');
    dock?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (!isExporting) {
      void handleStartExport();
    }
  };

  const activeLyricState = useMemo(
    () => getActiveLyricState(lyrics, currentTime),
    [lyrics, currentTime]
  );

  const canvasAspectStyle =
    style.aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[62dvh] sm:max-h-[540px] max-w-full w-auto h-auto'
      : style.aspectRatio === '1:1'
        ? 'aspect-square w-full max-w-[min(100%,520px)] h-auto'
        : 'aspect-video w-full max-w-[820px] h-auto';

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-hidden bg-[#0B0C10] text-[#F4F4F6] flex flex-col safe-area-shell">
      {/* Hidden native audio player wired to Web Audio API */}
      <audio
        ref={audioRef}
        preload="auto"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => setIsPlaying(false)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
        }}
      />

      {/* Responsive Top Bar: Single-row 3-zone on desktop, 2-row zero-horizontal-scroll on mobile */}
      <header className="w-full max-w-full border-b border-white/[0.08] bg-[#0B0C10]/95 backdrop-blur-sm sticky top-0 z-30">
        <div className="h-14 lg:h-16 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 lg:gap-8">
          {/* Zone 1: Custom App Icon + Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="inline-flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3B5C] rounded-lg"
          >
            <img
              src="./icon-192.png"
              alt="KaraSync by Ray D"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-contain shrink-0"
            />
            <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap">
              KaraSync
            </span>
          </button>

          {/* Zone 2 (Desktop): 4 concise single-line navigation links */}
          <nav
            aria-label="Sezioni studio"
            className="hidden lg:flex items-center gap-6 lg:gap-8"
          >
            {(
              [
                { id: 'studio', label: 'Studio' },
                { id: 'sync', label: 'Sincronizza' },
                { id: 'style', label: 'Stile' },
                { id: 'library', label: 'Libreria' },
              ] as Array<{ id: WorkspaceTab; label: string }>
            ).map((nav) => {
              const active = activeTab === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveTab(nav.id)}
                  className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-white'
                      : 'text-[#8D92A3] hover:text-[#E2E4EC]'
                  }`}
                >
                  {nav.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#FF3B5C]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleTopBarExportClick}
              disabled={isExporting}
              className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg bg-[#FF3B5C] hover:bg-[#E53251] disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {isExporting
                ? `Esporta ${Math.round(exportProgress)}%`
                : 'Esporta Video'}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Row: 4 equal columns fitting 100% width with ZERO horizontal scroll */}
        <nav
          aria-label="Sezioni studio mobile"
          className="lg:hidden grid grid-cols-4 border-t border-white/[0.06] px-1.5"
        >
          {(
            [
              { id: 'studio', label: 'Studio' },
              { id: 'sync', label: 'Sync' },
              { id: 'style', label: 'Stile' },
              { id: 'library', label: 'Libreria' },
            ] as Array<{ id: WorkspaceTab; label: string }>
          ).map((nav) => {
            const active = activeTab === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveTab(nav.id)}
                className={`relative py-2.5 px-1 text-xs font-medium text-center truncate transition-colors cursor-pointer ${
                  active
                    ? 'text-white'
                    : 'text-[#8D92A3] hover:text-[#E2E4EC]'
                }`}
              >
                {nav.label}
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[#FF3B5C]" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Studio Workspace (Vertical single-column on mobile, 2-column on desktop) */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto grid grid-cols-1 lg:grid-cols-[420px_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)] overflow-x-hidden">
        {/* Left Column: Contextual Studio Controls */}
        <aside className="w-full min-w-0 max-w-full border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#0E1016] lg:h-[calc(100vh-4rem)] lg:sticky lg:top-16 overflow-hidden">
          {activeTab === 'studio' && (
            <StudioPanel
              title={title}
              artist={artist}
              audioFileName={audioFileName}
              duration={duration}
              estimatedBpm={estimatedBpm}
              rawText={rawText}
              lyrics={lyrics}
              activeIndex={activeLyricState.activeIndex}
              isAnalyzingAudio={isAnalyzingAudio}
              isExtractingLyrics={isExtractingLyrics}
              extractionProgress={extractionProgress}
              verificationMeta={verificationMeta}
              dialect={dialect}
              autoExtractOnUpload={autoExtractOnUpload}
              extractionError={extractionError}
              extractionNotice={extractionNotice}
              onTitleChange={setTitle}
              onArtistChange={setArtist}
              onDialectChange={setDialect}
              onAudioFileSelect={handleAudioFileSelect}
              onLoadDemo={() => {
                void loadDemoTrack();
                notify('Brano demo caricato.');
              }}
              onRawTextChange={(text) => {
                setExtractionError(null);
                setExtractionNotice(null);
                handleRawTextChange(text);
              }}
              onImportLyricsFile={handleImportLyricsFile}
              onExtractLyrics={() => void handleExtractLyrics()}
              onCancelExtraction={handleCancelExtraction}
              onToggleAutoExtract={setAutoExtractOnUpload}
              onAutoSync={handleAutoSync}
              onShiftAllLyrics={handleShiftAllLyrics}
              onScaleLyricsTempo={handleScaleLyricsTempo}
              onSeekToLine={(t) => {
                handleSeek(t);
                if (!isPlaying) void handleTogglePlay();
              }}
              onOpenSyncTab={() => setActiveTab('sync')}
            />
          )}

          {activeTab === 'sync' && (
            <SyncPanel
              title={title}
              artist={artist}
              lyrics={lyrics}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              activeIndex={activeLyricState.activeIndex}
              onUpdateLyrics={handleUpdateLyrics}
              onShiftAllLyrics={handleShiftAllLyrics}
              onScaleLyricsTempo={handleScaleLyricsTempo}
              onTogglePlay={() => void handleTogglePlay()}
              onSeek={handleSeek}
              onNotify={notify}
            />
          )}

          {activeTab === 'style' && (
            <StylePanel
              style={style}
              customBackdropUrl={customBackdropUrl}
              onChangeStyle={(patch) =>
                setStyle((prev) => ({ ...prev, ...patch }))
              }
              onUploadCustomBackdrop={handleUploadCustomBackdrop}
            />
          )}

          {activeTab === 'library' && (
            <LibraryPanel
              projects={savedProjects}
              currentProjectId={projectId}
              isSaving={isSaving}
              onSaveCurrent={() => void handleSaveProject()}
              onLoadProject={(id) => void handleLoadProject(id)}
              onDeleteProject={(id) => void handleDeleteProject(id)}
            />
          )}
        </aside>

        {/* Right Focal Stage: Live Karaoke Canvas + Waveform + Direct Social Share */}
        <section className="p-3.5 sm:p-5 lg:p-7 flex flex-col gap-4 sm:gap-5 min-w-0 w-full max-w-full overflow-x-hidden">
          {/* Workspace Toolbar (Clean unboxed metadata + Quick Aspect Switch + Save + Fullscreen) */}
          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="min-w-0 max-w-full">
              <h1 className="font-display text-lg font-bold text-white truncate">
                {title || 'Nuovo Karaoke'}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#8D92A3] mt-0.5 tabular-nums">
                <span className="truncate max-w-[180px]">
                  {artist || 'Artista'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatTime(duration)}</span>
                <span aria-hidden="true">·</span>
                <span>{lyrics.length} righe</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
              {/* Quick Karaoke Text Color Selector directly on the main stage */}
              <div
                aria-label="Colore testo karaoke"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#13151B] border border-white/[0.08]"
              >
                {ACCENT_COLORS.slice(0, 5).map((c) => {
                  const selected =
                    style.accentColor.toLowerCase() === c.hex.toLowerCase();
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      title={`Colore testo: ${c.name}`}
                      aria-label={`Colore testo ${c.name}`}
                      onClick={() =>
                        setStyle((prev) => ({ ...prev, accentColor: c.hex }))
                      }
                      className={`w-4 h-4 rounded-full border transition-transform cursor-pointer shrink-0 ${
                        selected
                          ? 'border-white scale-115 ring-1 ring-white/60'
                          : 'border-white/20 hover:scale-110'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  );
                })}
                <label
                  title="Scegli un colore personalizzato per il testo"
                  className="relative w-5 h-5 rounded-full border border-white/[0.2] hover:border-white flex items-center justify-center cursor-pointer transition-colors shrink-0 ml-0.5"
                >
                  <Palette className="w-3 h-3 text-white/80 pointer-events-none" />
                  <input
                    type="color"
                    aria-label="Colore personalizzato testo karaoke"
                    value={style.accentColor}
                    onChange={(e) =>
                      setStyle((prev) => ({
                        ...prev,
                        accentColor: e.target.value,
                      }))
                    }
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>

              {/* Quick Social Format Switch directly on main workspace */}
              <div className="flex items-center p-0.5 rounded-lg bg-[#13151B] border border-white/[0.08]">
                {(['9:16', '1:1', '16:9'] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    disabled={isExporting}
                    onClick={() =>
                      setStyle((prev) => ({ ...prev, aspectRatio: ratio }))
                    }
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      style.aspectRatio === ratio
                        ? 'bg-white text-[#0B0C10] font-semibold'
                        : 'text-[#8D92A3] hover:text-white'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleSaveProject()}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] hover:border-white/[0.24] text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {isSaving ? 'Salvo...' : 'Salva'}
              </button>

              <button
                type="button"
                onClick={() => setIsFullscreenMode(true)}
                title="Modalità lettura a schermo intero"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.1] hover:border-white/[0.24] text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Leggi
              </button>
            </div>
          </div>

          {/* Focal Stage Container */}
          <div
            className={
              isFullscreenMode
                ? 'fixed inset-0 z-50 bg-[#07080B] flex flex-col items-center justify-center safe-area-fullscreen gap-5 overflow-hidden'
                : 'relative w-full max-w-full overflow-hidden rounded-2xl bg-[#101218] border border-white/[0.08] p-2.5 sm:p-6 flex items-center justify-center min-h-[300px] sm:min-h-[460px]'
            }
          >
            {isFullscreenMode && (
              <div className="w-full max-w-4xl flex items-center justify-between gap-2 min-w-0">
                <div className="text-sm font-medium text-[#D1D4DF] truncate min-w-0">
                  {title} · {artist}
                </div>
                <button
                  type="button"
                  onClick={() => setIsFullscreenMode(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-medium text-white transition-colors shrink-0 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  Chiudi
                </button>
              </div>
            )}

            <div
              className={`relative flex items-center justify-center max-w-full overflow-hidden ${
                isFullscreenMode
                  ? 'flex-1 w-full min-h-0'
                  : 'w-full'
              }`}
            >
              <canvas
                ref={canvasRef}
                onClick={() => {
                  if (!isExporting) void handleTogglePlay();
                }}
                className={`rounded-xl shadow-2xl border border-white/[0.1] bg-[#0B0C10] cursor-pointer object-contain ${
                  isFullscreenMode
                    ? 'max-h-[76dvh] max-w-full w-auto h-auto'
                    : canvasAspectStyle
                }`}
              />
            </div>

            {isFullscreenMode && (
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => handleSeek(Math.max(0, currentTime - 5))}
                  className="p-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white transition-colors cursor-pointer"
                  aria-label="Indietro 5 secondi"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleTogglePlay()}
                  className="w-12 h-12 rounded-full bg-[#FF3B5C] hover:bg-[#E53251] text-white flex items-center justify-center transition-colors cursor-pointer"
                  aria-label={isPlaying ? 'Pausa' : 'Riproduci'}
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5" />
                  ) : (
                    <Play className="w-5 h-5 translate-x-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleSeek(Math.min(duration, currentTime + 5))}
                  className="p-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white transition-colors cursor-pointer"
                  aria-label="Avanti 5 secondi"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <span className="font-mono text-xs tabular-nums text-[#A1A5B5] ml-2">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              </div>
            )}
          </div>

          {/* Interactive Waveform Timeline & Transport Controls */}
          <div className="space-y-3">
            <WaveformScrubber
              peaks={waveformPeaks}
              currentTime={currentTime}
              duration={duration}
              lyrics={lyrics}
              accentColor={style.accentColor}
              disabled={isExporting}
              onSeek={handleSeek}
            />

            <div className="flex flex-wrap items-center justify-between gap-4">
              {/* Transport buttons */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleSeek(0)}
                  title="Torna all'inizio"
                  aria-label="Torna all'inizio"
                  className="p-2.5 rounded-lg bg-[#13151B] border border-white/[0.08] hover:border-white/[0.2] disabled:opacity-40 text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleSeek(Math.max(0, currentTime - 5))}
                  title="Indietro 5 secondi"
                  aria-label="Indietro 5 secondi"
                  className="p-2.5 rounded-lg bg-[#13151B] border border-white/[0.08] hover:border-white/[0.2] disabled:opacity-40 text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleTogglePlay()}
                  aria-label={isPlaying ? 'Pausa' : 'Riproduci'}
                  className="w-11 h-11 rounded-full bg-white hover:bg-[#E7E9F0] disabled:opacity-40 text-[#0B0C10] flex items-center justify-center transition-colors cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="w-5 h-5" />
                  ) : (
                    <Play className="w-5 h-5 translate-x-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => handleSeek(Math.min(duration, currentTime + 5))}
                  title="Avanti 5 secondi"
                  aria-label="Avanti 5 secondi"
                  className="p-2.5 rounded-lg bg-[#13151B] border border-white/[0.08] hover:border-white/[0.2] disabled:opacity-40 text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>

                <div className="ml-2 font-mono text-xs tabular-nums text-[#A1A5B5]">
                  <span className="text-white">{formatTime(currentTime)}</span>
                  <span className="mx-1 text-[#5B6070]">/</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Volume control */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  aria-label={isMuted ? 'Riattiva audio' : 'Disattiva audio'}
                  className="p-2 rounded-lg text-[#A1A5B5] hover:text-white transition-colors cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={isMuted ? 0 : volume}
                  aria-label="Volume"
                  onChange={(e) => {
                    const next = parseFloat(e.target.value);
                    setVolume(next);
                    if (next > 0 && isMuted) setIsMuted(false);
                  }}
                  className="w-24 studio-slider"
                />
              </div>
            </div>
          </div>

          {/* Direct Social Export & Share Experience on the Main Interface */}
          <SocialExportDock
            title={title}
            artist={artist}
            aspectRatio={style.aspectRatio}
            duration={duration}
            currentTime={currentTime}
            clipMode={clipMode}
            isExporting={isExporting}
            exportProgress={exportProgress}
            exportStatusLabel={exportStatusLabel}
            isExportingHtml={isExportingHtml}
            exportedVideo={exportedVideo}
            onClipModeChange={setClipMode}
            onStartExport={() => void handleStartExport()}
            onExportHtml={() => void handleExportStandaloneHtml()}
            onCancelExport={handleCancelExport}
            onClearExport={() => {
              if (exportedVideo) URL.revokeObjectURL(exportedVideo.url);
              setExportedVideo(null);
            }}
            onNotify={notify}
          />
        </section>
      </main>

      {/* Non-blocking ephemeral toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:bottom-5 sm:right-5 z-50 sm:max-w-sm rounded-xl bg-[#181B24] border border-white/[0.14] px-4 py-3 text-xs font-medium text-white shadow-xl break-words"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
