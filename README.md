# KaraSync by Ray D

Studio karaoke interattivo per estrarre e verificare testi (anche in dialetti regionali italiani), sincronizzarli al ritmo reale, personalizzare stile e colore del testo ed esportare video MP4 con ricerca rapida avanti/indietro o player HTML autonomi.

## Versione HTML Online e Android APK su GitHub

Questo repository è configurato con GitHub Actions (`.github/workflows/build-release.yml`) e Capacitor Android (`capacitor.config.ts`) per generare e pubblicare automaticamente **entrambe le versioni**:

- **Versione HTML Online (GitHub Pages)**: include il pulsante **Scarica APK Android** collegato direttamente al file `downloads/KaraSync-by-RayD.apk` compilato dalla stessa pipeline.
- **Versione Android APK (`KaraSync-by-RayD.apk`)**:
  - Compilata con `VITE_APP_TARGET=apk`, quindi **non mostra** il pulsante *Scarica APK Android*.
  - Configurata con `scripts/patch-android-system-bars.mjs` (`WindowCompat.setDecorFitsSystemWindows(true)`, `WindowInsetsCompat` e `windowOptOutEdgeToEdgeEnforcement` su Android 15+) per **non coprire mai** né la barra superiore del telefono (batteria, orologio, notifiche) né la barra inferiore dei pulsanti di navigazione.

### Come pubblicare su GitHub in 3 passi
1. Carica il codice sul tuo repository GitHub (`main`).
2. Su GitHub apri **Settings → Pages** e imposta **Source** su **GitHub Actions**.
3. Apri la scheda **Actions** (oppure fai un push su `main`): il workflow **Build & Deploy KaraSync (HTML Online + Android APK)** compilerà l'APK Android, lo integrerà nella versione HTML e pubblicherà subito il sito online su GitHub Pages.
   - Scaricabili anche come artefatti in **Actions** (`KaraSync-by-RayD-APK` e `KaraSync-by-RayD-HTML`) e automaticamente in **Releases** quando crei un tag `v1.0.0`.

## Avvio locale

```bash
npm install
npm run dev
```

Per l'estrazione automatica del testo e la finalizzazione MP4 imposta `GEMINI_API_KEY` nel file `.env` e assicurati che `ffmpeg` sia installato nel sistema.
