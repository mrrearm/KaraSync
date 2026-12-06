import React, { useRef } from 'react';
import { LyricLine } from '../types';

interface WaveformScrubberProps {
  peaks: number[];
  currentTime: number;
  duration: number;
  lyrics: LyricLine[];
  accentColor: string;
  disabled?: boolean;
  onSeek: (time: number) => void;
}

export const WaveformScrubber: React.FC<WaveformScrubberProps> = ({
  peaks,
  currentTime,
  duration,
  lyrics,
  accentColor,
  disabled = false,
  onSeek,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);

  const seekFromClientX = (clientX: number) => {
    if (disabled || !trackRef.current || duration <= 0) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  const progressRatio =
    duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const bars = peaks.length > 0 ? peaks : Array.from({ length: 80 }, () => 0.25);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label="Timeline audio"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      onPointerDown={(e) => {
        if (disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (disabled || e.buttons !== 1) return;
        seekFromClientX(e.clientX);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeek(Math.min(duration, currentTime + 2));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeek(Math.max(0, currentTime - 2));
        }
      }}
      className={`relative h-12 w-full max-w-full overflow-hidden touch-none select-none flex items-center gap-[2px] px-1 rounded-lg bg-[#13151B] border border-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3B5C] ${
        disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      {bars.map((peak, idx) => {
        const barRatio = idx / Math.max(1, bars.length - 1);
        const isPlayed = barRatio <= progressRatio;
        const heightPct = Math.max(14, Math.round(peak * 78));
        return (
          <div
            key={idx}
            className="flex-1 rounded-full transition-colors duration-75"
            style={{
              height: `${heightPct}%`,
              backgroundColor: isPlayed
                ? accentColor
                : 'rgba(255, 255, 255, 0.16)',
            }}
          />
        );
      })}

      {/* Lyric line start markers along the bottom edge */}
      {duration > 0 &&
        lyrics.map((line) => {
          const leftPct = Math.max(
            0,
            Math.min(100, (line.startTime / duration) * 100)
          );
          return (
            <div
              key={line.id}
              title={`${line.text}`}
              className="pointer-events-none absolute bottom-0.5 w-[2px] h-1.5 rounded-full bg-white/50"
              style={{ left: `${leftPct}%` }}
            />
          );
        })}

      {/* Playhead needle */}
      <div
        className="pointer-events-none absolute top-1 bottom-1 w-[2px] rounded-full bg-white shadow-sm"
        style={{ left: `calc(${progressRatio * 100}% - 1px)` }}
      />
    </div>
  );
};
