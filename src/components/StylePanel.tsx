import React, { useRef, useState } from 'react';
import { ImagePlus, Palette } from 'lucide-react';
import {
  ACCENT_COLORS,
  ASPECT_DIMENSIONS,
  AspectRatio,
  BACKDROP_PRESETS,
  KaraokeStyle,
  VideoStyleConfig,
} from '../types';

interface StylePanelProps {
  style: VideoStyleConfig;
  customBackdropUrl: string | null;
  onChangeStyle: (patch: Partial<VideoStyleConfig>) => void;
  onUploadCustomBackdrop: (file: File) => void;
}

const KARAOKE_STYLES: Array<{
  id: KaraokeStyle;
  label: string;
  desc: string;
}> = [
  {
    id: 'sweep',
    label: 'Scorrimento',
    desc: 'Evidenziazione fluida parola per parola',
  },
  {
    id: 'minimal',
    label: 'Editoriale',
    desc: 'Tipografia pulita con linea guida scorrevole',
  },
  {
    id: 'pulse',
    label: 'Onda Sonora',
    desc: 'Bagliore ritmico reattivo ai bassi',
  },
];

export const StylePanel: React.FC<StylePanelProps> = ({
  style,
  customBackdropUrl,
  onChangeStyle,
  onUploadCustomBackdrop,
}) => {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-y-auto overflow-x-hidden divide-y divide-white/[0.08]">
      {/* Aspect Ratio */}
      <section className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Formato Social</h2>
          <span className="text-xs text-[#8D92A3]">
            {ASPECT_DIMENSIONS[style.aspectRatio].platform}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#13151B] border border-white/[0.08]">
          {(['9:16', '1:1', '16:9'] as AspectRatio[]).map((ratio) => {
            const active = style.aspectRatio === ratio;
            return (
              <button
                key={ratio}
                type="button"
                onClick={() => onChangeStyle({ aspectRatio: ratio })}
                className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-[#0B0C10]'
                    : 'text-[#A1A5B5] hover:text-white'
                }`}
              >
                {ratio}
              </button>
            );
          })}
        </div>
      </section>

      {/* Karaoke Animation Style */}
      <section className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Animazione Testo</h2>
        <div className="space-y-1.5">
          {KARAOKE_STYLES.map((item) => {
            const active = style.karaokeStyle === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeStyle({ karaokeStyle: item.id })}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#171922] border-[#FF3B5C] text-white'
                    : 'bg-[#13151B] border-white/[0.08] text-[#A1A5B5] hover:border-white/[0.18] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">{item.label}</div>
                <div className="text-[11px] text-[#8D92A3] mt-0.5">
                  {item.desc}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Visual Backdrops */}
      <section className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Scena di Sfondo</h2>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FF3B5C] hover:text-[#ff607b] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Carica foto
          </button>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onUploadCustomBackdrop(file);
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-3 gap-2">
          {BACKDROP_PRESETS.map((preset) => {
            const active = style.backdropId === preset.id;
            const showImg = preset.imageUrl && !failedImages[preset.id];
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeStyle({ backdropId: preset.id })}
                className={`group relative aspect-[4/3] rounded-lg overflow-hidden border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF3B5C] ${
                  active
                    ? 'border-[#FF3B5C] ring-1 ring-[#FF3B5C]'
                    : 'border-white/[0.1] hover:border-white/[0.28]'
                }`}
                style={{
                  background: `linear-gradient(135deg, ${preset.gradient[0]}, ${preset.gradient[1]}, ${preset.gradient[2]})`,
                }}
              >
                {showImg && (
                  <img
                    src={preset.imageUrl}
                    alt={preset.name}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [preset.id]: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                <span className="absolute inset-x-1.5 bottom-1.5 text-[10px] font-medium text-white truncate text-left">
                  {preset.name}
                </span>
              </button>
            );
          })}

          {customBackdropUrl && (
            <button
              type="button"
              onClick={() => onChangeStyle({ backdropId: 'custom' })}
              className={`relative aspect-[4/3] rounded-lg overflow-hidden border transition-all cursor-pointer ${
                style.backdropId === 'custom'
                  ? 'border-[#FF3B5C] ring-1 ring-[#FF3B5C]'
                  : 'border-white/[0.1] hover:border-white/[0.28]'
              }`}
            >
              <img
                src={customBackdropUrl}
                alt="Sfondo personalizzato"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <span className="absolute inset-x-1.5 bottom-1.5 text-[10px] font-medium text-white truncate text-left">
                La tua foto
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Color, Typography & Stage Toggles */}
      <section className="p-5 space-y-4">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white">Colore Karaoke</span>
            <span className="font-mono text-[#8D92A3]">
              {style.accentColor.toUpperCase()}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ACCENT_COLORS.map((c) => {
              const selected =
                style.accentColor.toLowerCase() === c.hex.toLowerCase();
              return (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  aria-label={`Colore ${c.name}`}
                  onClick={() => onChangeStyle({ accentColor: c.hex })}
                  className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                    selected
                      ? 'border-white scale-110'
                      : 'border-white/[0.15] hover:scale-105'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              );
            })}

            <label
              title="Scegli un colore personalizzato"
              className="relative w-7 h-7 rounded-full border border-white/[0.24] bg-[#171922] hover:border-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <Palette className="w-3.5 h-3.5 text-white/80 pointer-events-none" />
              <input
                type="color"
                aria-label="Scegli colore personalizzato per il testo karaoke"
                value={style.accentColor}
                onChange={(e) => onChangeStyle({ accentColor: e.target.value })}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </label>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="font-scale" className="text-[#D1D4DF] font-medium">
              Dimensione testo
            </label>
            <span className="font-mono tabular-nums text-[#8D92A3]">
              {Math.round(style.fontSize * 100)}%
            </span>
          </div>
          <input
            id="font-scale"
            type="range"
            min={0.8}
            max={1.3}
            step={0.05}
            value={style.fontSize}
            onChange={(e) =>
              onChangeStyle({ fontSize: parseFloat(e.target.value) })
            }
            className="w-full studio-slider"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="scrim-opacity" className="text-[#D1D4DF] font-medium">
              Contrasto sfondo
            </label>
            <span className="font-mono tabular-nums text-[#8D92A3]">
              {Math.round(style.scrimOpacity * 100)}%
            </span>
          </div>
          <input
            id="scrim-opacity"
            type="range"
            min={0.25}
            max={0.78}
            step={0.03}
            value={style.scrimOpacity}
            onChange={(e) =>
              onChangeStyle({ scrimOpacity: parseFloat(e.target.value) })
            }
            className="w-full studio-slider"
          />
        </div>

        <div className="space-y-2 pt-1">
          {[
            {
              key: 'showVisualizer' as const,
              label: 'Visualizzatore spettro audio',
            },
            {
              key: 'showHeader' as const,
              label: 'Mostra titolo e artista',
            },
            {
              key: 'showWatermark' as const,
              label: 'Mostra firma KaraSync by Ray D',
            },
          ].map((toggle) => {
            const active = style[toggle.key];
            return (
              <button
                key={toggle.key}
                type="button"
                role="switch"
                aria-checked={active}
                onClick={() => onChangeStyle({ [toggle.key]: !active })}
                className="w-full flex items-center justify-between py-1.5 text-xs text-[#D1D4DF] hover:text-white transition-colors cursor-pointer"
              >
                <span>{toggle.label}</span>
                <span
                  className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                    active ? 'bg-[#FF3B5C]' : 'bg-white/[0.14]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full bg-white transition-transform ${
                      active ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
