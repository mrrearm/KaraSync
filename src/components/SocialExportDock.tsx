import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Film,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import { ASPECT_DIMENSIONS, AspectRatio } from '../types';
import { formatTime } from '../utils/lyrics';
import { getApkDownloadUrl, isAndroidApkRuntime } from '../utils/platform';
import { ExportedVideoResult } from '../utils/videoExporter';

export type ClipMode = 'full' | '15s' | '30s';

interface SocialExportDockProps {
  title: string;
  artist: string;
  aspectRatio: AspectRatio;
  duration: number;
  currentTime: number;
  clipMode: ClipMode;
  isExporting: boolean;
  exportProgress: number;
  exportStatusLabel: string;
  isExportingHtml: boolean;
  exportedVideo: ExportedVideoResult | null;
  onClipModeChange: (mode: ClipMode) => void;
  onStartExport: () => void;
  onExportHtml: () => void;
  onCancelExport: () => void;
  onClearExport: () => void;
  onNotify: (msg: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SocialExportDock: React.FC<SocialExportDockProps> = ({
  title,
  artist,
  aspectRatio,
  duration,
  currentTime,
  clipMode,
  isExporting,
  exportProgress,
  exportStatusLabel,
  isExportingHtml,
  exportedVideo,
  onClipModeChange,
  onStartExport,
  onExportHtml,
  onCancelExport,
  onClearExport,
  onNotify,
}) => {
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [isCheckingApk, setIsCheckingApk] = useState(false);
  const showAndroidApkDownload = !isAndroidApkRuntime();

  const handleDownloadAndroidApk = async () => {
    const apkUrl = getApkDownloadUrl();
    setIsCheckingApk(true);
    try {
      const check = await fetch(apkUrl, { method: 'HEAD' });
      const contentType = (check.headers.get('content-type') || '').toLowerCase();
      if (!check.ok || contentType.includes('text/html')) {
        onNotify(
          'APK pronto dopo la pubblicazione su GitHub Pages / GitHub Actions (KaraSync-by-RayD.apk).'
        );
        return;
      }

      const a = document.createElement('a');
      a.href = apkUrl;
      a.download = 'KaraSync-by-RayD.apk';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotify('Download APK Android avviato: KaraSync-by-RayD.apk');
    } catch {
      onNotify(
        'APK disponibile sulla versione HTML pubblicata su GitHub Pages o nelle GitHub Releases.'
      );
    } finally {
      setIsCheckingApk(false);
    }
  };

  const shareCaption = `Canta con me "${title || 'Nuovo Brano'}"${
    artist ? ` — ${artist}` : ''
  } creato con KaraSync by Ray D #KaraSync #Karaoke #Musica`;

  const encodedText = encodeURIComponent(shareCaption);

  const handleDownloadVideo = () => {
    if (!exportedVideo) return;
    const a = document.createElement('a');
    a.href = exportedVideo.url;
    a.download = exportedVideo.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onNotify(`Video salvato: ${exportedVideo.fileName}`);
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(shareCaption);
      setCopiedCaption(true);
      onNotify('Didascalia e hashtag copiati negli appunti.');
      setTimeout(() => setCopiedCaption(false), 2000);
    } catch {
      onNotify('Impossibile copiare automaticamente la didascalia.');
    }
  };

  const handleNativeShare = async () => {
    if (!exportedVideo) return;
    const videoFile = new File([exportedVideo.blob], exportedVideo.fileName, {
      type: exportedVideo.mimeType,
    });

    if (
      typeof navigator !== 'undefined' &&
      'share' in navigator &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [videoFile] })
    ) {
      try {
        await navigator.share({
          title: `${title || 'Karaoke'} — KaraSync`,
          text: shareCaption,
          files: [videoFile],
        });
        onNotify('Video condiviso.');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    // Fallback: download file + copy caption so the user can post immediately
    handleDownloadVideo();
    await handleCopyCaption();
    onNotify('Video scaricato e didascalia copiata: pronto da pubblicare sui social.');
  };

  const estimatedDuration =
    clipMode === 'full'
      ? duration
      : Math.min(
          clipMode === '15s' ? 15 : 30,
          Math.max(3, duration - (currentTime < duration - 4 ? currentTime : 0))
        );

  return (
    <div
      id="social-export-dock"
      className="rounded-xl bg-[#13151B] border border-white/[0.08] p-4 space-y-3.5"
    >
      {/* Top row: Export controls & Clip range */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center p-0.5 rounded-lg bg-[#0B0C10] border border-white/[0.08]">
            {(
              [
                { id: 'full', label: 'Brano intero' },
                { id: '15s', label: 'Clip 15s' },
                { id: '30s', label: 'Clip 30s' },
              ] as Array<{ id: ClipMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isExporting}
                onClick={() => onClipModeChange(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  clipMode === opt.id
                    ? 'bg-white/[0.12] text-white'
                    : 'text-[#8D92A3] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-[#8D92A3] tabular-nums">
            <span>{ASPECT_DIMENSIONS[aspectRatio].label}</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>{formatTime(estimatedDuration)}</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            <span>{ASPECT_DIMENSIONS[aspectRatio].platform}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isExporting ? (
            <>
              {showAndroidApkDownload && (
                <button
                  type="button"
                  onClick={() => void handleDownloadAndroidApk()}
                  disabled={isCheckingApk}
                  title="Scarica l'app Android KaraSync by Ray D (.apk)"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1A2420] border border-[#10B981]/40 hover:border-[#10B981] disabled:opacity-50 text-xs font-semibold text-[#6EE7B7] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  {isCheckingApk ? 'Verifica APK...' : 'Scarica APK Android'}
                </button>
              )}

              <button
                type="button"
                onClick={onExportHtml}
                disabled={duration <= 0 || isExportingHtml}
                title="Scarica player karaoke autonomo in formato HTML"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] hover:border-white/[0.26] disabled:opacity-40 text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                {isExportingHtml ? 'Creo HTML...' : 'Esporta HTML'}
              </button>

              <button
                type="button"
                onClick={onStartExport}
                disabled={duration <= 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF3B5C] hover:bg-[#E53251] disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" />
                Crea Video MP4
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onCancelExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.14] hover:border-white/[0.28] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Annulla ({Math.round(exportProgress)}%)
            </button>
          )}
        </div>
      </div>

      {/* Live export progress bar */}
      {isExporting && (
        <div className="space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-[#FF3B5C] transition-all duration-150"
              style={{ width: `${Math.max(2, exportProgress)}%` }}
            />
          </div>
          <p className="text-xs text-[#A1A5B5] tabular-nums">
            {exportStatusLabel || 'Registrazione video e audio sincronizzati'} —{' '}
            {Math.round(exportProgress)}%
          </p>
        </div>
      )}

      {/* Ready-to-share exported video panel */}
      {exportedVideo && !isExporting && (
        <div className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
          <video
            src={exportedVideo.url}
            controls
            playsInline
            preload="metadata"
            className="w-full sm:w-64 h-40 rounded-lg bg-black object-contain border border-white/[0.1] shrink-0"
          />

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  Video MP4 pronto per i social
                </p>
                <p className="text-xs text-[#8D92A3] tabular-nums mt-0.5">
                  {exportedVideo.extension.toUpperCase()} ·{' '}
                  {formatFileSize(exportedVideo.sizeBytes)} ·{' '}
                  {formatTime(exportedVideo.duration)}
                  {exportedVideo.remuxedSeekable ? ' · Timeline attiva' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={onClearExport}
                title="Chiudi anteprima video"
                className="p-1 rounded text-[#757A8C] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadVideo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#0B0C10] hover:bg-[#E7E9F0] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Scarica .{exportedVideo.extension}
              </button>

              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF3B5C] hover:bg-[#E53251] text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                Condividi
              </button>

              <button
                type="button"
                onClick={handleCopyCaption}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.12] hover:border-white/[0.25] text-xs font-medium text-[#D1D4DF] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedCaption ? (
                  <Check className="w-3.5 h-3.5 text-[#10B981]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedCaption ? 'Copiata' : 'Copia didascalia'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Social Destinations Strip */}
      <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[#8D92A3]">Pubblica direttamente su:</span>
        <div className="flex flex-wrap items-center gap-3">
          {[
            {
              name: 'TikTok',
              href: 'https://www.tiktok.com/upload',
            },
            {
              name: 'Instagram',
              href: 'https://www.instagram.com/',
            },
            {
              name: 'YouTube Shorts',
              href: 'https://studio.youtube.com/',
            },
            {
              name: 'WhatsApp',
              href: `https://wa.me/?text=${encodedText}`,
            },
            {
              name: 'X',
              href: `https://twitter.com/intent/tweet?text=${encodedText}`,
            },
            {
              name: 'Telegram',
              href: `https://t.me/share/url?url=${encodeURIComponent(
                typeof window !== 'undefined' ? window.location.href : ''
              )}&text=${encodedText}`,
            },
          ].map((social) => (
            <a
              key={social.name}
              href={social.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#C6CAD6] hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span>{social.name}</span>
              <ExternalLink className="w-3 h-3 opacity-60" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
};
