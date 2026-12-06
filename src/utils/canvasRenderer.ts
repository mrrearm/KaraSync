import {
  BACKDROP_PRESETS,
  LyricLine,
  VideoStyleConfig,
} from '../types';
import { formatTime, getActiveLyricState } from './lyrics';

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  currentTime: number;
  duration: number;
  title: string;
  artist: string;
  lyrics: LyricLine[];
  style: VideoStyleConfig;
  backdropImage: HTMLImageElement | null;
  frequencyData: Uint8Array | null;
  isPlaying: boolean;
  bpm?: number | null;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number,
  scaleBoost = 1.0
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasRatio = width / Math.max(1, height);
  let drawW = width;
  let drawH = height;

  if (imgRatio > canvasRatio) {
    drawH = height * scaleBoost;
    drawW = drawH * imgRatio;
  } else {
    drawW = width * scaleBoost;
    drawH = drawW / imgRatio;
  }

  const dx = (width - drawW) / 2;
  const dy = (height - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function renderKaraokeFrame(params: RenderFrameParams): void {
  const {
    ctx,
    width,
    height,
    currentTime,
    duration,
    title,
    artist,
    lyrics,
    style,
    backdropImage,
    frequencyData,
    isPlaying,
    bpm,
  } = params;

  const isPortrait = height > width;
  const isSquare = Math.abs(width - height) < 40;
  const minDim = Math.min(width, height);

  // Beat pulse (0..1) synchronized to detected BPM when playing
  const beatHz = bpm && bpm >= 50 && bpm <= 220 ? bpm / 60 : 0;
  const beatPulse =
    isPlaying && beatHz > 0
      ? Math.pow(0.5 + 0.5 * Math.cos(currentTime * beatHz * Math.PI * 2), 3)
      : 0;

  // Calculate bass energy (0..1) from live frequency data
  let bassEnergy = 0;
  if (frequencyData && frequencyData.length > 8) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += frequencyData[i];
    bassEnergy = sum / (10 * 255);
  }

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Backdrop layer (photographic or curated studio gradient)
  const preset =
    BACKDROP_PRESETS.find((p) => p.id === style.backdropId) ??
    BACKDROP_PRESETS[0];

  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, preset.gradient[0]);
  grad.addColorStop(0.55, preset.gradient[1]);
  grad.addColorStop(1, preset.gradient[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  if (
    backdropImage &&
    backdropImage.complete &&
    backdropImage.naturalWidth > 0
  ) {
    // Gentle cinematic slow breathing zoom
    const kenBurns = 1.03 + Math.sin(currentTime * 0.25) * 0.025 + bassEnergy * 0.015;
    drawCoverImage(ctx, backdropImage, width, height, kenBurns);
  } else {
    // Ambient atmospheric lighting for pure gradient themes
    const orbX = width * (0.5 + Math.sin(currentTime * 0.35) * 0.14);
    const orbY = height * (0.42 + Math.cos(currentTime * 0.28) * 0.08);
    const orbRadius = minDim * (0.55 + bassEnergy * 0.12);
    const radial = ctx.createRadialGradient(orbX, orbY, 10, orbX, orbY, orbRadius);
    radial.addColorStop(0, hexToRgba(style.accentColor, 0.22 + bassEnergy * 0.12));
    radial.addColorStop(1, 'rgba(11, 12, 16, 0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, width, height);
  }

  // 2. Measured Contrast Scrim (ensures crisp legibility across all frames)
  const scrimAlpha = Math.max(0.2, Math.min(0.85, style.scrimOpacity));
  const scrim = ctx.createLinearGradient(0, 0, 0, height);
  scrim.addColorStop(0, `rgba(9, 10, 15, ${Math.min(0.92, scrimAlpha + 0.18)})`);
  scrim.addColorStop(0.45, `rgba(9, 10, 15, ${scrimAlpha})`);
  scrim.addColorStop(1, `rgba(9, 10, 15, ${Math.min(0.94, scrimAlpha + 0.28)})`);
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, width, height);

  // Pulse aura behind lyrics when in Pulse style
  if (style.karaokeStyle === 'pulse') {
    const aura = ctx.createRadialGradient(
      width / 2,
      height * 0.48,
      20,
      width / 2,
      height * 0.48,
      minDim * (0.48 + bassEnergy * 0.18)
    );
    aura.addColorStop(0, hexToRgba(style.accentColor, 0.18 + bassEnergy * 0.18));
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);
  }

  const padX = Math.round(width * (isPortrait ? 0.085 : 0.07));
  const topPad = Math.round(height * (isPortrait ? 0.068 : 0.075));
  const bottomPad = Math.round(height * (isPortrait ? 0.058 : 0.07));

  // 3. Top Header (Song Title & Artist)
  const watermarkReserve = style.showWatermark
    ? Math.round(minDim * (isPortrait ? 0.34 : 0.28))
    : 0;

  if (style.showHeader) {
    const titleSize = Math.round(minDim * (isPortrait ? 0.04 : 0.036));
    const artistSize = Math.round(minDim * (isPortrait ? 0.025 : 0.023));
    const maxHeaderWidth = Math.max(120, width - padX * 2 - watermarkReserve);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.font = `700 ${titleSize}px "Bricolage Grotesque", system-ui, sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    const safeTitle = (title || 'Nuovo Karaoke').trim();
    ctx.fillText(safeTitle, padX, topPad, maxHeaderWidth);

    ctx.font = `500 ${artistSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(244, 244, 246, 0.68)';
    const safeArtist = (artist || 'Artista').trim();
    ctx.fillText(safeArtist, padX, topPad + titleSize * 1.18, maxHeaderWidth);
  }

  // Optional clean "KaraSync by Ray D" watermark top-right
  if (style.showWatermark) {
    const brandSize = Math.round(minDim * 0.024);
    const bySize = Math.round(minDim * 0.0185);
    const rightX = width - padX;
    const markY = topPad + 4;

    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';

    // Measure "by Ray D" on the right, then place "KaraSync" cleanly right next to it
    const baselineY = markY + brandSize;
    ctx.font = `500 ${bySize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const byLabel = 'by Ray D';
    const byWidth = ctx.measureText(byLabel).width;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.fillText(byLabel, rightX, baselineY);

    ctx.font = `700 ${brandSize}px "Bricolage Grotesque", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fillText('KaraSync', rightX - byWidth - Math.round(minDim * 0.01), baselineY);
  }

  // 4. Karaoke Lyrics Stage (Center Focal Anchor)
  const { activeIndex, lineProgress, upcomingIndex, countdownSeconds } =
    getActiveLyricState(lyrics, currentTime);

  const stageCenterY = height * (isPortrait ? 0.47 : 0.48);
  const maxTextWidth = width - padX * 2;
  const baseFontSize = Math.round(
    minDim * (isPortrait ? 0.068 : isSquare ? 0.056 : 0.064) * style.fontSize
  );
  const sideFontSize = Math.round(baseFontSize * 0.68);
  const activeLineHeight = Math.round(baseFontSize * 1.24);
  const sideLineHeight = Math.round(sideFontSize * 1.28);

  if (lyrics.length === 0) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(baseFontSize * 0.72)}px "Bricolage Grotesque", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.fillText('Aggiungi o incolla il testo per iniziare', width / 2, stageCenterY);
  } else {
    // Draw countdown indicator before singing starts
    if (countdownSeconds !== null) {
      const cdY = stageCenterY - baseFontSize * 2.1;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${Math.round(minDim * 0.026)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = style.accentColor;
      ctx.fillText(`INIZIA TRA  ${countdownSeconds}`, width / 2, cdY);

      // Clean geometric progress dots (functional musical beat countdown)
      const dotGap = 18;
      const startX = width / 2 - dotGap;
      for (let d = 0; d < 3; d++) {
        ctx.beginPath();
        ctx.arc(startX + d * dotGap, cdY + 26, 4.5, 0, Math.PI * 2);
        ctx.fillStyle =
          d < countdownSeconds
            ? style.accentColor
            : 'rgba(255, 255, 255, 0.18)';
        ctx.fill();
      }
    }

    const focusIdx = activeIndex >= 0 ? activeIndex : 0;
    const isActuallySinging = activeIndex >= 0;
    const focusedLine = lyrics[focusIdx];
    const isInstrumentalActive = Boolean(
      isActuallySinging && focusedLine?.isInstrumental
    );

    if (isInstrumentalActive && focusedLine) {
      // Dedicated Instrumental / Musical Break Display with beat pulse & next verse preview
      const remaining = Math.max(0, focusedLine.endTime - currentTime);
      const nextVocalLine = lyrics
        .slice(focusIdx + 1)
        .find((l) => !l.isInstrumental);

      const noteSize = Math.round(baseFontSize * (0.95 + beatPulse * 0.14));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${noteSize}px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.fillStyle = style.accentColor;
      ctx.fillText('♪', width / 2, stageCenterY - baseFontSize * 1.15);

      const labelSize = Math.round(baseFontSize * 0.62);
      ctx.font = `700 ${labelSize}px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(focusedLine.text, width / 2, stageCenterY - baseFontSize * 0.18);

      // Smooth beat-synced instrumental progress bar
      const breakBarW = Math.min(maxTextWidth * 0.68, 360);
      const breakBarH = Math.max(5, Math.round(minDim * 0.008));
      const breakBarX = (width - breakBarW) / 2;
      const breakBarY = stageCenterY + baseFontSize * 0.42;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.roundRect(breakBarX, breakBarY, breakBarW, breakBarH, breakBarH / 2);
      ctx.fill();

      ctx.fillStyle = style.accentColor;
      ctx.beginPath();
      ctx.roundRect(
        breakBarX,
        breakBarY,
        Math.max(breakBarH, breakBarW * lineProgress),
        breakBarH,
        breakBarH / 2
      );
      ctx.fill();

      // Countdown when <= 3.2s remain before the next vocal line
      if (nextVocalLine && remaining <= 3.2 && remaining > 0.1) {
        const cd = Math.ceil(remaining);
        ctx.font = `600 ${Math.round(minDim * 0.026)}px "JetBrains Mono", monospace`;
        ctx.fillStyle = style.accentColor;
        ctx.fillText(
          `VOCE TRA  ${cd}`,
          width / 2,
          breakBarY + baseFontSize * 0.62
        );
      }

      // Upcoming vocal line preview below
      if (nextVocalLine) {
        ctx.font = `600 ${sideFontSize}px "Bricolage Grotesque", system-ui, sans-serif`;
        const wrappedUp = wrapTextLines(ctx, nextVocalLine.text, maxTextWidth * 0.9).slice(0, 2);
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(244, 244, 246, 0.54)';
        const previewStartY = breakBarY + baseFontSize * 1.1;
        wrappedUp.forEach((sub, idx) => {
          ctx.fillText(sub, width / 2, previewStartY + idx * sideLineHeight);
        });
      }
    } else {
      // Measure active line wrapped sub-lines first so prev & next stack cleanly around it
      ctx.font = `800 ${baseFontSize}px "Bricolage Grotesque", system-ui, sans-serif`;
      const activeText = focusedLine?.text ?? '';
      const activeWrapped = wrapTextLines(ctx, activeText, maxTextWidth);
      const activeBlockHeight = activeWrapped.length * activeLineHeight;
      const activeStartY = stageCenterY - activeBlockHeight / 2;

      // 4a. Previous line (above active)
      if (focusIdx > 0) {
        const prevEntry = lyrics[focusIdx - 1];
        const prevText = prevEntry.isInstrumental
          ? `♪ ${prevEntry.text}`
          : prevEntry.text;
        ctx.font = `600 ${sideFontSize}px "Bricolage Grotesque", system-ui, sans-serif`;
        const prevWrapped = wrapTextLines(ctx, prevText, maxTextWidth * 0.92).slice(-2);
        const prevBlockH = prevWrapped.length * sideLineHeight;
        const prevStartY = activeStartY - prevBlockH - Math.round(baseFontSize * 0.65);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(244, 244, 246, 0.28)';
        prevWrapped.forEach((sub, idx) => {
          ctx.fillText(sub, width / 2, prevStartY + idx * sideLineHeight);
        });
      }

      // 4b. Active line with silky karaoke word sweep
      ctx.font = `800 ${baseFontSize}px "Bricolage Grotesque", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      const subWidths = activeWrapped.map((sub) => ctx.measureText(sub).width);
      const totalLineWidth = Math.max(
        1,
        subWidths.reduce((a, b) => a + b, 0)
      );
      const sweptWidth = isActuallySinging ? totalLineWidth * lineProgress : 0;

      let consumedWidth = 0;

      activeWrapped.forEach((sub, idx) => {
        const subW = subWidths[idx];
        const y = activeStartY + idx * activeLineHeight;
        const leftX = width / 2 - subW / 2;

        if (style.karaokeStyle === 'minimal') {
          ctx.fillStyle = isActuallySinging
            ? '#FFFFFF'
            : 'rgba(255, 255, 255, 0.55)';
          ctx.fillText(sub, width / 2, y);

          if (isActuallySinging) {
            const localFilled = Math.max(0, Math.min(subW, sweptWidth - consumedWidth));
            if (localFilled > 0) {
              ctx.fillStyle = style.accentColor;
              const barY = y + baseFontSize * 1.05;
              ctx.beginPath();
              ctx.roundRect(leftX, barY, localFilled, Math.max(4, baseFontSize * 0.085), 4);
              ctx.fill();
            }
          }
        } else {
          ctx.fillStyle = isActuallySinging
            ? 'rgba(255, 255, 255, 0.36)'
            : 'rgba(255, 255, 255, 0.52)';
          ctx.fillText(sub, width / 2, y);

          const localFilled = Math.max(0, Math.min(subW, sweptWidth - consumedWidth));
          if (isActuallySinging && localFilled > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(leftX - 8, y - 14, localFilled + 8, activeLineHeight + 28);
            ctx.clip();

            ctx.shadowColor = hexToRgba(
              style.accentColor,
              style.karaokeStyle === 'pulse' ? 0.72 : 0.42
            );
            ctx.shadowBlur =
              style.karaokeStyle === 'pulse' ? 24 + bassEnergy * 16 + beatPulse * 8 : 14;

            if (style.karaokeStyle === 'pulse') {
              const textGrad = ctx.createLinearGradient(leftX, y, leftX + subW, y);
              textGrad.addColorStop(0, style.accentColor);
              textGrad.addColorStop(1, '#FFFFFF');
              ctx.fillStyle = textGrad;
            } else {
              ctx.fillStyle = style.accentColor;
            }

            ctx.fillText(sub, width / 2, y);
            ctx.restore();
          }
        }

        consumedWidth += subW;
      });

      // 4c. Next 1–2 upcoming lines (below active)
      const nextStartIdx = isActuallySinging ? focusIdx + 1 : 1;
      const maxUpcoming = isPortrait ? 2 : 1;
      let nextCursorY = activeStartY + activeBlockHeight + Math.round(baseFontSize * 0.72);

      for (let u = 0; u < maxUpcoming; u++) {
        const targetIdx = nextStartIdx + u;
        if (targetIdx >= lyrics.length) break;
        const nextEntry = lyrics[targetIdx];
        const nextText = nextEntry.isInstrumental
          ? `♪ ${nextEntry.text}`
          : nextEntry.text;
        ctx.font = `600 ${sideFontSize}px "Bricolage Grotesque", system-ui, sans-serif`;
        const wrappedNext = wrapTextLines(ctx, nextText, maxTextWidth * 0.92).slice(0, 2);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle =
          u === 0 ? 'rgba(244, 244, 246, 0.56)' : 'rgba(244, 244, 246, 0.25)';

        wrappedNext.forEach((sub, idx) => {
          ctx.fillText(sub, width / 2, nextCursorY + idx * sideLineHeight);
        });
        nextCursorY += wrappedNext.length * sideLineHeight + Math.round(sideFontSize * 0.65);
      }

      if (!isActuallySinging && upcomingIndex === 0 && countdownSeconds === null) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.font = `500 ${Math.round(minDim * 0.023)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.fillText('Intro strumentale', width / 2, activeStartY - 22);
      }
    }
  }

  // 5. Live Audio Spectrum Visualizer (lower stage)
  const progressAreaY = height - bottomPad - 22;
  if (style.showVisualizer) {
    const barCount = isPortrait ? 36 : 48;
    const vizWidth = width - padX * 2;
    const maxBarH = Math.round(height * (isPortrait ? 0.085 : 0.1));
    const vizBaseY = progressAreaY - Math.round(height * 0.036);
    const slotW = vizWidth / barCount;
    const barW = Math.max(3, slotW * 0.52);

    for (let i = 0; i < barCount; i++) {
      // Symmetrical spectrum feel from center outward
      const normDist = Math.abs((i / (barCount - 1)) * 2 - 1);
      let amp = 0.08;
      if (frequencyData && frequencyData.length > 0) {
        const binIndex = Math.floor(
          normDist * Math.min(frequencyData.length * 0.55, 64)
        );
        amp = Math.max(0.07, frequencyData[binIndex] / 255);
      } else {
        // Gentle idle wave when paused
        amp = 0.08 + 0.05 * Math.sin(i * 0.55 + currentTime * 2.5) ** 2;
      }

      const h = Math.max(4, amp * maxBarH * (1 - normDist * 0.35));
      const x = padX + i * slotW + (slotW - barW) / 2;
      const y = vizBaseY - h;

      ctx.fillStyle =
        amp > 0.45
          ? hexToRgba(style.accentColor, 0.88)
          : 'rgba(255, 255, 255, 0.34)';
      ctx.beginPath();
      ctx.roundRect(x, y, barW, h, barW / 2);
      ctx.fill();
    }
  }

  // 6. Clean Bottom Progress Rail & Tabular Timestamps
  const railW = width - padX * 2;
  const railH = Math.max(4, Math.round(minDim * 0.0055));
  const songProgress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.beginPath();
  ctx.roundRect(padX, progressAreaY, railW, railH, railH / 2);
  ctx.fill();

  if (songProgress > 0) {
    ctx.fillStyle = style.accentColor;
    ctx.beginPath();
    ctx.roundRect(padX, progressAreaY, Math.max(railH, railW * songProgress), railH, railH / 2);
    ctx.fill();
  }

  const timeFontSize = Math.round(minDim * 0.02);
  ctx.font = `500 ${timeFontSize}px "JetBrains Mono", monospace`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(formatTime(currentTime), padX, progressAreaY + railH + 10);
  ctx.textAlign = 'right';
  ctx.fillText(formatTime(duration), width - padX, progressAreaY + railH + 10);

  ctx.restore();
}
