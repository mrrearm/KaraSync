interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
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
