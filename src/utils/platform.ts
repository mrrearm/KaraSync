interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

export interface KaraSyncNativeBridge {
  isAvailable?: () => boolean;
  startSave: (fileName: string, mimeType: string) => string;
  appendChunk: (sessionId: string, base64Chunk: string) => boolean;
  finishSave: (sessionId: string) => string;
  cancelSave: (sessionId: string) => void;
  shareUri?: (uriString: string, mimeType: string, shareTitle: string) => boolean;
}

function getKaraSyncNativeBridge(): KaraSyncNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & { KaraSyncNative?: KaraSyncNativeBridge };
  const bridge = win.KaraSyncNative;
  if (
    bridge &&
    typeof bridge.startSave === 'function' &&
    typeof bridge.appendChunk === 'function' &&
    typeof bridge.finishSave === 'function'
  ) {
    return bridge;
  }
  return null;
}

/**
 * Returns true when running inside the compiled Android APK (either via build-time
 * VITE_APP_TARGET=apk or runtime Capacitor native WebView detection).
 * Used to hide web-only UI such as the "Scarica APK Android" button inside the app.
 */
export function isAndroidApkRuntime(): boolean {
  if (import.meta.env.VITE_APP_TARGET === 'apk') {
    return true;
  }

  if (typeof window === 'undefined') {
    return false;
  }

  const win = window as Window & { Capacitor?: CapacitorBridge };
  if (win.Capacitor?.isNativePlatform?.() === true) {
    return true;
  }

  if (getKaraSyncNativeBridge() !== null) {
    return true;
  }

  if (window.location.protocol === 'capacitor:') {
    return true;
  }

  if (document.documentElement.dataset.karasyncPlatform === 'apk') {
    return true;
  }

  return false;
}

/**
 * Resolves the direct URL to the Android APK file hosted alongside the online HTML build
 * (e.g. GitHub Pages `./downloads/KaraSync-by-RayD.apk`) or a custom VITE_APK_URL.
 */
export function getApkDownloadUrl(): string {
  const configured = (import.meta.env.VITE_APK_URL || '').trim();
  if (configured && (/^https?:\/\//i.test(configured) || configured.startsWith('/') || configured.startsWith('./'))) {
    return configured;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}downloads/KaraSync-by-RayD.apk`;
}

/**
 * Optional external KaraSync backend URL (set via VITE_API_BASE_URL at build time)
 * so static deployments (GitHub Pages) and Capacitor Android APKs can call /api/*.
 */
export function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (!raw || !/^https?:\/\//i.test(raw)) {
    return '';
  }
  return raw.replace(/\/+$/, '');
}

export function resolveApiUrl(endpoint: string): string {
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface SaveBlobResult {
  method: 'android-native' | 'browser';
  location?: string;
  uri?: string;
}

/**
 * Saves any Blob (MP4 video, standalone HTML, .LRC file) reliably on both:
 *  - Android APK WebView: streams in 384 KB chunks through `window.KaraSyncNative`
 *    directly into Android MediaStore (Movies/KaraSync for videos, Download/KaraSync otherwise).
 *  - Desktop & Mobile Web browsers: triggers a standard download link with safe deferred URL revoke.
 */
export async function saveBlobFile(
  blob: Blob,
  fileName: string,
  mimeType?: string
): Promise<SaveBlobResult> {
  const resolvedMime = mimeType || blob.type || 'application/octet-stream';
  const nativeBridge = getKaraSyncNativeBridge();

  if (nativeBridge) {
    const sessionId = nativeBridge.startSave(fileName, resolvedMime);
    if (!sessionId) {
      throw new Error('Impossibile inizializzare il salvataggio sul dispositivo Android.');
    }

    try {
      const CHUNK_SIZE = 384 * 1024; // 384 KB raw -> ~512 KB base64 per JNI call
      let offset = 0;

      while (offset < blob.size) {
        const end = Math.min(offset + CHUNK_SIZE, blob.size);
        const chunkBuffer = await blob.slice(offset, end).arrayBuffer();
        const base64 = uint8ToBase64(new Uint8Array(chunkBuffer));
        const ok = nativeBridge.appendChunk(sessionId, base64);
        if (!ok) {
          throw new Error('Errore durante la scrittura del file nella memoria del telefono.');
        }
        offset = end;
        // Yield briefly so the WebView UI stays responsive on large MP4 files
        if (offset < blob.size) {
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }

      const rawResponse = nativeBridge.finishSave(sessionId);
      const parsed = JSON.parse(rawResponse) as {
        ok?: boolean;
        location?: string;
        uri?: string;
        error?: string;
      };

      if (!parsed.ok) {
        throw new Error(parsed.error || 'Impossibile completare il salvataggio del file.');
      }

      return {
        method: 'android-native',
        location: parsed.location,
        uri: parsed.uri,
      };
    } catch (err) {
      try {
        nativeBridge.cancelSave(sessionId);
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
  }

  // Standard Web browser download
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoke so mobile Chrome/Safari finish initiating the download
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);

  return { method: 'browser' };
}

/**
 * Triggers Android's native Share Sheet for a MediaStore content:// URI returned by saveBlobFile.
 */
export function shareNativeAndroidUri(
  uri: string | undefined,
  mimeType: string,
  title: string
): boolean {
  if (!uri) return false;
  const nativeBridge = getKaraSyncNativeBridge();
  if (!nativeBridge?.shareUri) return false;
  return nativeBridge.shareUri(uri, mimeType, title);
}

export function hasNativeAndroidBridge(): boolean {
  return getKaraSyncNativeBridge() !== null;
}
