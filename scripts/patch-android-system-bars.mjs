import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const androidRoot = path.resolve(process.cwd(), 'android');
const mainActivityPath = path.join(
  androidRoot,
  'app/src/main/java/com/rayd/karasync/MainActivity.java'
);
const manifestPath = path.join(
  androidRoot,
  'app/src/main/AndroidManifest.xml'
);
const resRoot = path.join(androidRoot, 'app/src/main/res');
const stylesPath = path.join(resRoot, 'values/styles.xml');
const stylesV35Dir = path.join(resRoot, 'values-v35');
const stylesV35Path = path.join(stylesV35Dir, 'styles.xml');
const appIconSourcePath = path.resolve(process.cwd(), 'public/app-icon.png');

if (!fs.existsSync(androidRoot)) {
  console.error('Cartella android/ non trovata. Esegui prima `npx cap add android`.');
  process.exit(1);
}

// 1. Patch MainActivity.java:
//    - Keeps the WebView strictly between the top status bar and bottom navigation bar
//    - Registers `window.KaraSyncNative` JS bridge so MP4 videos, HTML players, and LRC files
//      save reliably to Android Gallery (Movies/KaraSync) & Downloads (Download/KaraSync)
//      via MediaStore (no permissions required on Android 10+) and support native Android Share.
const mainActivityJava = `package com.rayd.karasync;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private boolean nativeBridgeAttached = false;
    private final ConcurrentHashMap<String, ExportSession> exportSessions = new ConcurrentHashMap<>();

    private static final class ExportSession {
        final File tempFile;
        final OutputStream outputStream;
        final String fileName;
        final String mimeType;

        ExportSession(File tempFile, OutputStream outputStream, String fileName, String mimeType) {
            this.tempFile = tempFile;
            this.outputStream = outputStream;
            this.fileName = fileName;
            this.mimeType = mimeType;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        // Keep system bars visible and outside the app WebView
        WindowCompat.setDecorFitsSystemWindows(window, true);

        int barColor = Color.parseColor("#0B0C10");
        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);

        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            // Light icons on dark #0B0C10 status & navigation bars
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        // Enforce explicit padding for system bars & display cutouts even on Android 15+ / OEM ROMs
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(barColor);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        attachNativeBridge();
    }

    @Override
    public void onStart() {
        super.onStart();
        attachNativeBridge();
    }

    private void attachNativeBridge() {
        if (nativeBridgeAttached) {
            return;
        }
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.addJavascriptInterface(new KaraSyncNativeBridge(), "KaraSyncNative");
            nativeBridgeAttached = true;
        }
    }

    private static String sanitizeFileName(String rawName, String mimeType) {
        String base = (rawName == null || rawName.trim().isEmpty())
                ? "karasync-video"
                : rawName.trim().replaceAll("[^a-zA-Z0-9._-]", "-");
        while (base.startsWith(".")) {
            base = base.substring(1);
        }
        if (base.isEmpty()) {
            base = "karasync-file";
        }
        if (!base.contains(".")) {
            if (mimeType != null && mimeType.toLowerCase(Locale.US).contains("webm")) {
                base = base + ".webm";
            } else if (mimeType != null && mimeType.toLowerCase(Locale.US).startsWith("video/")) {
                base = base + ".mp4";
            } else if (mimeType != null && mimeType.toLowerCase(Locale.US).contains("html")) {
                base = base + ".html";
            } else {
                base = base + ".bin";
            }
        }
        return base;
    }

    private static boolean isVideoFile(String fileName, String mimeType) {
        String lowerMime = mimeType != null ? mimeType.toLowerCase(Locale.US) : "";
        String lowerName = fileName != null ? fileName.toLowerCase(Locale.US) : "";
        return lowerMime.startsWith("video/")
                || lowerName.endsWith(".mp4")
                || lowerName.endsWith(".webm")
                || lowerName.endsWith(".mov");
    }

    private static void copyStream(InputStream in, OutputStream out) throws Exception {
        byte[] buffer = new byte[65536];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        out.flush();
    }

    private final class KaraSyncNativeBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public String startSave(String fileName, String mimeType) {
            try {
                File cacheDir = new File(getCacheDir(), "karasync-exports");
                if (!cacheDir.exists()) {
                    cacheDir.mkdirs();
                }
                String safeName = sanitizeFileName(fileName, mimeType);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();
                String sessionId = UUID.randomUUID().toString();
                File tempFile = new File(cacheDir, sessionId + "-" + safeName);
                OutputStream os = new BufferedOutputStream(new FileOutputStream(tempFile), 65536);
                exportSessions.put(sessionId, new ExportSession(tempFile, os, safeName, safeMime));
                return sessionId;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean appendChunk(String sessionId, String base64Chunk) {
            ExportSession session = exportSessions.get(sessionId);
            if (session == null || base64Chunk == null) {
                return false;
            }
            try {
                byte[] decoded = Base64.decode(base64Chunk, Base64.DEFAULT);
                session.outputStream.write(decoded);
                return true;
            } catch (Exception e) {
                cancelSave(sessionId);
                return false;
            }
        }

        @JavascriptInterface
        public void cancelSave(String sessionId) {
            ExportSession session = exportSessions.remove(sessionId);
            if (session == null) {
                return;
            }
            try {
                session.outputStream.close();
            } catch (Exception ignored) {
            }
            if (session.tempFile.exists()) {
                session.tempFile.delete();
            }
        }

        @JavascriptInterface
        public String finishSave(String sessionId) {
            JSONObject result = new JSONObject();
            ExportSession session = exportSessions.remove(sessionId);
            if (session == null) {
                try {
                    result.put("ok", false);
                    result.put("error", "Sessione di salvataggio non trovata.");
                } catch (Exception ignored) {
                }
                return result.toString();
            }

            try {
                session.outputStream.flush();
                session.outputStream.close();

                boolean video = isVideoFile(session.fileName, session.mimeType);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, session.fileName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, session.mimeType);
                    String relativeFolder = (video
                            ? Environment.DIRECTORY_MOVIES
                            : Environment.DIRECTORY_DOWNLOADS) + "/KaraSync";
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativeFolder);
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                    Uri collection = video
                            ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                            : MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    Uri itemUri = resolver.insert(collection, values);
                    if (itemUri == null) {
                        throw new Exception("Impossibile creare il file nella memoria del dispositivo.");
                    }

                    try (InputStream in = new FileInputStream(session.tempFile);
                         OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            throw new Exception("Impossibile aprire lo stream di scrittura.");
                        }
                        copyStream(in, out);
                    } catch (Exception copyErr) {
                        resolver.delete(itemUri, null, null);
                        throw copyErr;
                    }

                    ContentValues publish = new ContentValues();
                    publish.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(itemUri, publish, null, null);

                    result.put("ok", true);
                    result.put("location", relativeFolder + "/" + session.fileName);
                    result.put("uri", itemUri.toString());
                    return result.toString();
                }

                // Legacy Android 9 and lower
                String dirType = video
                        ? Environment.DIRECTORY_MOVIES
                        : Environment.DIRECTORY_DOWNLOADS;
                File targetDir = new File(Environment.getExternalStoragePublicDirectory(dirType), "KaraSync");
                if (!targetDir.exists() && !targetDir.mkdirs()) {
                    File appFallback = getExternalFilesDir(dirType);
                    targetDir = new File(appFallback != null ? appFallback : getFilesDir(), "KaraSync");
                    targetDir.mkdirs();
                }

                File outFile = new File(targetDir, session.fileName);
                if (outFile.exists()) {
                    String stem = session.fileName;
                    String ext = "";
                    int dot = session.fileName.lastIndexOf('.');
                    if (dot > 0) {
                        stem = session.fileName.substring(0, dot);
                        ext = session.fileName.substring(dot);
                    }
                    outFile = new File(targetDir, stem + "-" + System.currentTimeMillis() + ext);
                }

                try (InputStream in = new FileInputStream(session.tempFile);
                     OutputStream out = new FileOutputStream(outFile)) {
                    copyStream(in, out);
                }

                MediaScannerConnection.scanFile(
                        getApplicationContext(),
                        new String[]{outFile.getAbsolutePath()},
                        new String[]{session.mimeType},
                        null
                );

                result.put("ok", true);
                result.put("location", outFile.getAbsolutePath());
                result.put("uri", "");
                return result.toString();
            } catch (Exception e) {
                try {
                    result.put("ok", false);
                    result.put("error", e.getMessage() != null ? e.getMessage() : "Errore durante il salvataggio.");
                } catch (Exception ignored) {
                }
                return result.toString();
            } finally {
                if (session.tempFile.exists()) {
                    session.tempFile.delete();
                }
            }
        }

        @JavascriptInterface
        public boolean shareUri(String uriString, String mimeType, String shareTitle) {
            if (uriString == null || !uriString.startsWith("content://")) {
                return false;
            }
            try {
                final Uri uri = Uri.parse(uriString);
                final String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "video/mp4"
                        : mimeType.trim();
                final String title = (shareTitle == null || shareTitle.trim().isEmpty())
                        ? "Condividi con KaraSync"
                        : shareTitle.trim();

                runOnUiThread(() -> {
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType(safeMime);
                    sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
                    sendIntent.putExtra(Intent.EXTRA_TITLE, title);
                    sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(sendIntent, title);
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}
`;

fs.mkdirSync(path.dirname(mainActivityPath), { recursive: true });
fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');
console.log('Patched:', mainActivityPath);

// 2. Patch AndroidManifest.xml with legacy maxSdkVersion=28 WRITE_EXTERNAL_STORAGE (Android 10+ needs none)
if (fs.existsSync(manifestPath)) {
  let manifestXml = fs.readFileSync(manifestPath, 'utf8');
  if (!manifestXml.includes('WRITE_EXTERNAL_STORAGE')) {
    manifestXml = manifestXml.replace(
      /(<manifest[^>]*>)/,
      `$1\n    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />`
    );
    fs.writeFileSync(manifestPath, manifestXml, 'utf8');
    console.log('Patched:', manifestPath);
  }
}

// 3. Patch res/values/styles.xml so system bar colors & fitsSystemWindows are set before first frame
if (fs.existsSync(stylesPath)) {
  let stylesXml = fs.readFileSync(stylesPath, 'utf8');
  if (!stylesXml.includes('android:fitsSystemWindows')) {
    stylesXml = stylesXml.replace(
      /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)/,
      `$1
        <item name="android:fitsSystemWindows">true</item>
        <item name="android:statusBarColor">#0B0C10</item>
        <item name="android:navigationBarColor">#0B0C10</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowBackground">#0B0C10</item>`
    );
    fs.writeFileSync(stylesPath, stylesXml, 'utf8');
    console.log('Patched:', stylesPath);
  }
}

// 4. Add API 35+ opt-out from forced edge-to-edge overlap only when compileSdkVersion >= 35
const variablesGradlePath = path.join(androidRoot, 'variables.gradle');
let compileSdk = 34;
if (fs.existsSync(variablesGradlePath)) {
  const varsContent = fs.readFileSync(variablesGradlePath, 'utf8');
  const match = varsContent.match(/compileSdkVersion\s*=\s*(\d+)/);
  if (match) {
    compileSdk = Number(match[1]);
  }
}

if (compileSdk >= 35) {
  fs.mkdirSync(stylesV35Dir, { recursive: true });
  const stylesV35Xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:fitsSystemWindows">true</item>
        <item name="android:statusBarColor">#0B0C10</item>
        <item name="android:navigationBarColor">#0B0C10</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowBackground">#0B0C10</item>
        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>
    </style>
</resources>
`;
  fs.writeFileSync(stylesV35Path, stylesV35Xml, 'utf8');
  console.log('Created:', stylesV35Path);
} else {
  console.log(
    `Skipped values-v35/styles.xml (compileSdkVersion=${compileSdk} < 35; MainActivity insets & fitsSystemWindows handle system bars).`
  );
}

// 5. Generate custom Android launcher icons from public/app-icon.png (using Java 17 built-in ImageIO)
if (fs.existsSync(appIconSourcePath)) {
  const javaHelperPath = path.join(os.tmpdir(), 'KaraSyncIconGen.java');
  const javaHelperSource = `import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;

public class KaraSyncIconGen {
    public static void main(String[] args) throws Exception {
        File srcFile = new File(args[0]);
        File resDir = new File(args[1]);
        BufferedImage src = ImageIO.read(srcFile);
        if (src == null) {
            throw new RuntimeException("Cannot read icon PNG: " + srcFile);
        }

        String[] densities = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
        int[] legacySizes = {48, 72, 96, 144, 192};
        int[] fgSizes = {108, 162, 216, 324, 432};
        Color bg = new Color(0x0B, 0x0C, 0x10);

        for (int i = 0; i < densities.length; i++) {
            File dir = new File(resDir, "mipmap-" + densities[i]);
            dir.mkdirs();
            // Square legacy icon on #0B0C10 background with crisp margin
            writeIcon(src, new File(dir, "ic_launcher.png"), legacySizes[i], 0.92, bg);
            // Round icon (logo itself is circular)
            writeIcon(src, new File(dir, "ic_launcher_round.png"), legacySizes[i], 0.96, null);
            // Adaptive icon foreground (inner 66% safe zone so masks never clip the circular ring)
            writeIcon(src, new File(dir, "ic_launcher_foreground.png"), fgSizes[i], 0.66, null);
        }
    }

    private static void writeIcon(BufferedImage src, File outFile, int canvasSize, double fillRatio, Color bg) throws Exception {
        BufferedImage out = new BufferedImage(canvasSize, canvasSize, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);

        if (bg != null) {
            g.setColor(bg);
            g.fillRect(0, 0, canvasSize, canvasSize);
        }

        double maxDim = canvasSize * fillRatio;
        double scale = Math.min(maxDim / src.getWidth(), maxDim / src.getHeight());
        int drawW = Math.max(1, (int) Math.round(src.getWidth() * scale));
        int drawH = Math.max(1, (int) Math.round(src.getHeight() * scale));
        int x = (canvasSize - drawW) / 2;
        int y = (canvasSize - drawH) / 2;
        g.drawImage(src, x, y, drawW, drawH, null);
        g.dispose();

        ImageIO.write(out, "png", outFile);
    }
}
`;
  fs.writeFileSync(javaHelperPath, javaHelperSource, 'utf8');
  try {
    execFileSync('java', ['-Djava.awt.headless=true', javaHelperPath, appIconSourcePath, resRoot], {
      stdio: 'inherit',
    });
    console.log('Generated Android mipmap launcher icons from:', appIconSourcePath);
  } finally {
    if (fs.existsSync(javaHelperPath)) {
      fs.unlinkSync(javaHelperPath);
    }
  }

  // Set adaptive icon background color to #0B0C10
  const bgColorXmlPath = path.join(resRoot, 'values/ic_launcher_background.xml');
  fs.mkdirSync(path.dirname(bgColorXmlPath), { recursive: true });
  fs.writeFileSync(
    bgColorXmlPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B0C10</color>\n</resources>\n`,
    'utf8'
  );

  // Ensure adaptive icon XMLs point to @color/ic_launcher_background & @mipmap/ic_launcher_foreground
  const anydpiDir = path.join(resRoot, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');

  // Remove any default vector drawable foregrounds that could conflict
  for (const rel of [
    'drawable/ic_launcher_foreground.xml',
    'drawable-v24/ic_launcher_foreground.xml',
  ]) {
    const candidate = path.join(resRoot, rel);
    if (fs.existsSync(candidate)) {
      fs.unlinkSync(candidate);
    }
  }

  console.log('Configured Android adaptive launcher icon resources.');
} else {
  console.warn('Icona sorgente non trovata:', appIconSourcePath);
}
