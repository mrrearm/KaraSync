import { LyricLine, VideoStyleConfig } from '../types';

export interface StandaloneHtmlOptions {
  title: string;
  artist: string;
  lyrics: LyricLine[];
  style: VideoStyleConfig;
  audioBlob: Blob | null;
  apkDownloadUrl?: string | null;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function slugifyFileName(title: string): string {
  const clean = (title || 'karasync-karaoke')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'karasync-karaoke';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Errore nella lettura del file audio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Generates and downloads a standalone single-file HTML karaoke player
 * containing the synced lyrics, custom accent color, audio track, and
 * "KaraSync by Ray D" branding. Works offline in any modern browser.
 */
export async function exportStandaloneKaraokeHtml(
  options: StandaloneHtmlOptions
): Promise<string> {
  const { title, artist, lyrics, style, audioBlob, apkDownloadUrl } = options;

  const safeTitle = (title || 'Karaoke').trim();
  const safeArtist = (artist || 'Artista').trim();
  const safeAccent = /^#[0-9a-fA-F]{6}$/.test(style.accentColor)
    ? style.accentColor
    : '#FF3B5C';
  const safeApkHref =
    apkDownloadUrl && /^https?:\/\//i.test(apkDownloadUrl)
      ? apkDownloadUrl
      : '';

  const audioDataUrl = audioBlob ? await blobToDataUrl(audioBlob) : '';

  const payload = {
    title: safeTitle,
    artist: safeArtist,
    accent: safeAccent,
    showWatermark: style.showWatermark,
    lyrics: lyrics.map((l) => ({
      text: l.text,
      startTime: Number(l.startTime) || 0,
      endTime: Number(l.endTime) || (Number(l.startTime) || 0) + 2,
      isInstrumental: Boolean(l.isInstrumental),
    })),
    audioDataUrl,
  };

  const html = `<!doctype html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(safeTitle)} — KaraSync by Ray D</title>
  <style>
    :root { --accent: ${safeAccent}; --bg: #0B0C10; --panel: #13151B; --text: #F4F4F6; --muted: #8D92A3; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: radial-gradient(circle at 50% 25%, #1d1626 0%, var(--bg) 72%); color: var(--text); min-height: 100vh; display: flex; flex-direction: column; padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); }
    .apk-link { display: inline-flex; align-items: center; gap: 6px; text-decoration: none; background: #1A2420; color: #6EE7B7; border: 1px solid rgba(16,185,129,0.45); border-radius: 10px; padding: 7px 12px; font-size: 0.78rem; font-weight: 600; }
    .apk-link:hover { border-color: #10B981; color: #fff; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 24px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .meta h1 { font-size: 1.1rem; font-weight: 700; }
    .meta p { font-size: 0.8rem; color: var(--muted); margin-top: 2px; }
    .brand { display: flex; align-items: baseline; gap: 6px; white-space: nowrap; }
    .brand strong { font-size: 1rem; letter-spacing: -0.02em; }
    .brand span { font-size: 0.78rem; color: rgba(255,255,255,0.62); }
    main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 20px; text-align: center; gap: 22px; }
    .line-side { font-size: clamp(1rem, 2.5vw, 1.45rem); color: rgba(244,244,246,0.34); max-width: 820px; line-height: 1.35; min-height: 1.6em; transition: opacity 0.2s; }
    .line-next { color: rgba(244,244,246,0.58); }
    .line-active-wrap { position: relative; max-width: 900px; }
    .line-active { font-size: clamp(1.75rem, 4.8vw, 3.3rem); font-weight: 800; line-height: 1.22; color: rgba(255,255,255,0.32); position: relative; display: inline-block; }
    .line-active-fill { position: absolute; inset: 0; color: var(--accent); overflow: hidden; clip-path: inset(0 100% 0 0); pointer-events: none; text-shadow: 0 0 24px rgba(0,0,0,0.45); }
    .inst-note { font-size: 2rem; color: var(--accent); margin-bottom: 6px; }
    footer { padding: 16px 24px 22px; border-top: 1px solid rgba(255,255,255,0.08); background: rgba(11,12,16,0.92); display: flex; flex-direction: column; gap: 12px; max-width: 900px; width: 100%; margin: 0 auto; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .transport { display: flex; align-items: center; gap: 8px; }
    button { background: var(--panel); color: #fff; border: 1px solid rgba(255,255,255,0.14); border-radius: 10px; padding: 8px 14px; font-size: 0.82rem; font-weight: 600; cursor: pointer; }
    button:hover { border-color: rgba(255,255,255,0.34); }
    button.primary { background: var(--accent); border-color: transparent; color: #0B0C10; }
    .color-row { display: flex; align-items: center; gap: 8px; font-size: 0.78rem; color: var(--muted); }
    .color-row input[type="color"] { width: 28px; height: 28px; border: 0; background: none; cursor: pointer; }
    input[type="range"] { width: 100%; accent-color: var(--accent); cursor: pointer; }
    .time { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
  <header>
    <div class="meta">
      <h1 id="song-title"></h1>
      <p id="song-artist"></p>
    </div>
    <div class="brand" id="brand-mark">
      <strong>KaraSync</strong>
      <span>by Ray D</span>
    </div>
  </header>

  <main>
    <div id="prev-line" class="line-side"></div>
    <div class="line-active-wrap">
      <div id="inst-indicator" class="inst-note" style="display:none">♪</div>
      <div class="line-active">
        <span id="active-base"></span>
        <span id="active-fill" class="line-active-fill"></span>
      </div>
    </div>
    <div id="next-line" class="line-side line-next"></div>
  </main>

  <footer>
    <input id="seek-bar" type="range" min="0" max="100" step="0.05" value="0" aria-label="Avanzamento brano" />
    <div class="controls">
      <div class="transport">
        <button type="button" id="btn-back">-5s</button>
        <button type="button" id="btn-play" class="primary">Play</button>
        <button type="button" id="btn-fwd">+5s</button>
        <span id="time-label" class="time">0:00 / 0:00</span>
      </div>
      <div class="color-row">
        <label for="accent-picker">Colore testo</label>
        <input id="accent-picker" type="color" value="${safeAccent}" />${
          safeApkHref
            ? `\n        <a class="apk-link" href="${escapeHtml(safeApkHref)}" download="KaraSync-by-RayD.apk">Scarica APK Android</a>`
            : ''
        }
      </div>
    </div>
  </footer>

  <audio id="audio-el" preload="auto"></audio>

  <script>
    const DATA = ${safeJsonForScript(payload)};
    const audio = document.getElementById('audio-el');
    const titleEl = document.getElementById('song-title');
    const artistEl = document.getElementById('song-artist');
    const brandEl = document.getElementById('brand-mark');
    const prevEl = document.getElementById('prev-line');
    const baseEl = document.getElementById('active-base');
    const fillEl = document.getElementById('active-fill');
    const nextEl = document.getElementById('next-line');
    const instEl = document.getElementById('inst-indicator');
    const seekBar = document.getElementById('seek-bar');
    const timeLabel = document.getElementById('time-label');
    const playBtn = document.getElementById('btn-play');
    const accentPicker = document.getElementById('accent-picker');

    titleEl.textContent = DATA.title;
    artistEl.textContent = DATA.artist;
    if (!DATA.showWatermark) brandEl.style.display = 'none';
    if (DATA.audioDataUrl) audio.src = DATA.audioDataUrl;

    accentPicker.addEventListener('input', (e) => {
      document.documentElement.style.setProperty('--accent', e.target.value);
    });

    function fmt(sec) {
      if (!isFinite(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return m + ':' + String(s).padStart(2, '0');
    }

    function updateFrame() {
      const t = audio.currentTime || 0;
      const dur = isFinite(audio.duration) ? audio.duration : 0;
      if (dur > 0) {
        seekBar.max = String(dur);
        seekBar.value = String(t);
      }
      timeLabel.textContent = fmt(t) + ' / ' + fmt(dur);

      const lines = DATA.lyrics || [];
      let idx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (t >= lines[i].startTime && t <= lines[i].endTime) { idx = i; break; }
      }
      if (idx === -1 && lines.length > 0) {
        for (let i = lines.length - 1; i >= 0; i--) {
          if (t >= lines[i].startTime) { idx = i; break; }
        }
      }

      const focus = idx >= 0 ? idx : 0;
      const curr = lines[focus];
      prevEl.textContent = focus > 0 ? (lines[focus - 1].isInstrumental ? '♪ ' + lines[focus - 1].text : lines[focus - 1].text) : '';
      nextEl.textContent = focus + 1 < lines.length ? (lines[focus + 1].isInstrumental ? '♪ ' + lines[focus + 1].text : lines[focus + 1].text) : '';

      if (curr) {
        instEl.style.display = curr.isInstrumental ? 'block' : 'none';
        baseEl.textContent = curr.text;
        fillEl.textContent = curr.text;
        const span = Math.max(0.15, curr.endTime - curr.startTime);
        const pct = idx >= 0 ? Math.max(0, Math.min(100, ((t - curr.startTime) / span) * 100)) : 0;
        fillEl.style.clipPath = 'inset(0 ' + (100 - pct).toFixed(1) + '% 0 0)';
      } else {
        baseEl.textContent = 'Premi Play per iniziare';
        fillEl.textContent = '';
      }
      requestAnimationFrame(updateFrame);
    }

    playBtn.addEventListener('click', () => {
      if (audio.paused) { audio.play(); playBtn.textContent = 'Pausa'; }
      else { audio.pause(); playBtn.textContent = 'Play'; }
    });
    document.getElementById('btn-back').addEventListener('click', () => {
      audio.currentTime = Math.max(0, audio.currentTime - 5);
    });
    document.getElementById('btn-fwd').addEventListener('click', () => {
      audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
    });
    seekBar.addEventListener('input', (e) => {
      audio.currentTime = parseFloat(e.target.value);
    });
    audio.addEventListener('ended', () => { playBtn.textContent = 'Play'; });
    requestAnimationFrame(updateFrame);
  </script>
</body>
</html>`;

  const fileName = `${slugifyFileName(safeTitle)}-karasync-by-ray-d.html`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  return fileName;
}
