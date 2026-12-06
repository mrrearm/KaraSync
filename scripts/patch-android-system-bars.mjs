import fs from 'node:fs';
import path from 'node:path';

const androidRoot = path.resolve(process.cwd(), 'android');
const mainActivityPath = path.join(
  androidRoot,
  'app/src/main/java/com/rayd/karasync/MainActivity.java'
);
const stylesPath = path.join(
  androidRoot,
  'app/src/main/res/values/styles.xml'
);
const stylesV35Dir = path.join(
  androidRoot,
  'app/src/main/res/values-v35'
);
const stylesV35Path = path.join(stylesV35Dir, 'styles.xml');

if (!fs.existsSync(androidRoot)) {
  console.error('Cartella android/ non trovata. Esegui prima `npx cap add android`.');
  process.exit(1);
}

// 1. Patch MainActivity.java so the WebView strictly stays between the top status bar (battery/clock)
//    and the bottom system navigation bar on all Android versions (including Android 15+ edge-to-edge).
const mainActivityJava = `package com.rayd.karasync;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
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
    }
}
`;

fs.mkdirSync(path.dirname(mainActivityPath), { recursive: true });
fs.writeFileSync(mainActivityPath, mainActivityJava, 'utf8');
console.log('Patched:', mainActivityPath);

// 2. Patch res/values/styles.xml so system bar colors & fitsSystemWindows are set before first frame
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

// 3. Add API 35+ opt-out from forced edge-to-edge overlap only when compileSdkVersion >= 35
//    (Capacitor 6 defaults to compileSdkVersion = 34, where AAPT2 rejects API 35-only attributes
//     and Android 15 does not enforce edge-to-edge on targetSdk 34 apps.)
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
