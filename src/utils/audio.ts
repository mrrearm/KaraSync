import { LyricLine } from '../types';

export interface AcousticAnalysisResult {
  peaks: number[];
  duration: number;
  estimatedBpm: number | null;
  vocalEnergyPerSec: number[];
  instrumentalSpans: Array<{ start: number; end: number }>;
}

/**
 * Estimates BPM from an onset energy envelope via autocorrelation (65..175 BPM).
 */
function estimateBpmFromSamples(
  samples: Float32Array,
  sampleRate: number
): number | null {
  const hop = Math.max(256, Math.floor(sampleRate / 100)); // ~100 frames/sec
  const frameRate = sampleRate / hop;
  const numFrames = Math.floor(samples.length / hop);
  if (numFrames < 300) return null; // need at least ~3 seconds

  // Compute RMS energy per frame, then positive first-order onset flux
  const energy = new Float32Array(numFrames);
  for (let i = 0; i < numFrames; i++) {
    let sum = 0;
    const base = i * hop;
    for (let j = 0; j < hop; j++) {
      const s = samples[base + j];
      sum += s * s;
    }
    energy[i] = Math.sqrt(sum / hop);
  }

  const onset = new Float32Array(numFrames);
  for (let i = 1; i < numFrames; i++) {
    onset[i] = Math.max(0, energy[i] - energy[i - 1]);
  }

  // Autocorrelate over lags corresponding to 68..176 BPM
  const minLag = Math.floor((frameRate * 60) / 176);
  const maxLag = Math.min(Math.floor((frameRate * 60) / 68), Math.floor(numFrames / 2));
  if (maxLag <= minLag) return null;

  let bestLag = minLag;
  let bestScore = -1;
  // Analyze up to first 60 seconds for speed
  const limitFrames = Math.min(numFrames, Math.floor(frameRate * 60));

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const count = limitFrames - lag;
    for (let i = 0; i < count; i++) {
      corr += onset[i] * onset[i + lag];
    }
    const norm = corr / Math.max(1, count);
    if (norm > bestScore) {
      bestScore = norm;
      bestLag = lag;
    }
  }

  if (bestScore <= 0.00001) return null;
  let bpm = (frameRate * 60) / bestLag;
  // Keep in natural pop/rock/ballad range (72..164)
  while (bpm < 72) bpm *= 2;
  while (bpm > 164) bpm /= 2;
  return Math.round(bpm);
}

/**
 * Computes per-second vocal-band (300Hz-3400Hz) energy profile & candidate instrumental spans.
 */
async function computeVocalEnergyMap(
  audioBuffer: AudioBuffer
): Promise<{
  vocalEnergyPerSec: number[];
  instrumentalSpans: Array<{ start: number; end: number }>;
}> {
  const duration = audioBuffer.duration;
  const totalSecs = Math.max(1, Math.ceil(duration));
  try {
    const targetRate = 16000;
    const maxLen = Math.min(audioBuffer.length, Math.ceil(duration * audioBuffer.sampleRate));
    const frameCount = Math.max(1, Math.ceil((maxLen / audioBuffer.sampleRate) * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = audioBuffer;

    // Bandpass focused on human singing voice formants (320Hz - 3200Hz)
    const highpass = offline.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 320;
    highpass.Q.value = 0.7;

    const lowpass = offline.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 3200;
    lowpass.Q.value = 0.7;

    src.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(offline.destination);
    src.start(0);

    const filtered = await offline.startRendering();
    const data = filtered.getChannelData(0);

    const rawSec: number[] = [];
    for (let s = 0; s < totalSecs; s++) {
      const startIdx = s * targetRate;
      const endIdx = Math.min(data.length, (s + 1) * targetRate);
      if (startIdx >= endIdx) {
        rawSec.push(0);
        continue;
      }
      let sumSq = 0;
      for (let i = startIdx; i < endIdx; i++) {
        sumSq += data[i] * data[i];
      }
      rawSec.push(Math.sqrt(sumSq / (endIdx - startIdx)));
    }

    const sorted = [...rawSec].sort((a, b) => a - b);
    const p90 = sorted[Math.floor(sorted.length * 0.9)] || 0.001;
    const vocalEnergyPerSec = rawSec.map((v) =>
      Number(Math.min(1, v / Math.max(0.0005, p90)).toFixed(2))
    );

    // Detect low-vocal spans >= 3 seconds (candidate intro/breaks/outro)
    const instrumentalSpans: Array<{ start: number; end: number }> = [];
    const lowThreshold = 0.28;
    let spanStart: number | null = null;

    for (let s = 0; s < vocalEnergyPerSec.length; s++) {
      if (vocalEnergyPerSec[s] < lowThreshold) {
        if (spanStart === null) spanStart = s;
      } else if (spanStart !== null) {
        if (s - spanStart >= 3) {
          instrumentalSpans.push({ start: spanStart, end: s });
        }
        spanStart = null;
      }
    }
    if (spanStart !== null && vocalEnergyPerSec.length - spanStart >= 3) {
      instrumentalSpans.push({
        start: spanStart,
        end: Math.min(Math.round(duration), vocalEnergyPerSec.length),
      });
    }

    return { vocalEnergyPerSec, instrumentalSpans };
  } catch {
    return { vocalEnergyPerSec: [], instrumentalSpans: [] };
  }
}

/**
 * Decodes an audio Blob and computes normalized waveform bar peaks, duration,
 * real BPM estimation, and vocal-band energy regions.
 */
export async function analyzeAudioBlob(
  blob: Blob,
  numBars = 120
): Promise<AcousticAnalysisResult> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / numBars));
    const peaks: number[] = [];

    for (let i = 0; i < numBars; i++) {
      const start = i * blockSize;
      let sumSquares = 0;
      const end = Math.min(start + blockSize, channelData.length);
      for (let j = start; j < end; j++) {
        const val = channelData[j];
        sumSquares += val * val;
      }
      const rms = Math.sqrt(sumSquares / Math.max(1, end - start));
      peaks.push(rms);
    }

    const maxVal = Math.max(...peaks, 0.001);
    const normalized = peaks.map((p) => Math.max(0.06, Math.min(1, p / maxVal)));
    const estimatedBpm = estimateBpmFromSamples(
      channelData,
      audioBuffer.sampleRate
    );
    const { vocalEnergyPerSec, instrumentalSpans } =
      await computeVocalEnergyMap(audioBuffer);

    return {
      peaks: normalized,
      duration: audioBuffer.duration,
      estimatedBpm,
      vocalEnergyPerSec,
      instrumentalSpans,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Encodes stereo Float32Array samples into a standard 16-bit PCM WAV Blob.
 */
function encodeWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface DemoSongBundle {
  title: string;
  artist: string;
  audioFileName: string;
  audioBlob: Blob;
  duration: number;
  lyrics: LyricLine[];
  rawText: string;
}

/**
 * Generates a warm, studio-quality 28-second indie-pop instrumental WAV track
 * paired with synced Italian lyrics so KaraSync works instantly on first visit.
 */
export function createDemoSongBundle(): DemoSongBundle {
  const sampleRate = 22050;
  const bpm = 104;
  const beatDur = 60 / bpm; // ~0.5769s
  const totalBeats = 48; // 12 bars -> ~27.7s
  const duration = totalBeats * beatDur;
  const totalSamples = Math.floor(duration * sampleRate);

  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  // Warm chord progression: Fmaj7 -> Dm7 -> Bbmaj7 -> C9 (repeated 3x)
  const chords = [
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [146.83, 220.0, 261.63, 349.23], // Dm7
    [116.54, 174.61, 220.0, 293.66], // Bbmaj7
    [130.81, 196.0, 233.08, 293.66], // C9
  ];

  // Expressive vocal-guide bell melody notes (beatIndex, freq, lengthBeats)
  const melody: Array<[number, number, number]> = [
    [4, 523.25, 1.5],
    [5.5, 587.33, 1.0],
    [6.5, 659.25, 1.5],
    [8, 523.25, 1.5],
    [9.5, 440.0, 2.0],
    [12, 466.16, 1.5],
    [13.5, 523.25, 1.0],
    [14.5, 587.33, 1.5],
    [16, 523.25, 2.5],
    [20, 659.25, 1.5],
    [21.5, 587.33, 1.0],
    [22.5, 523.25, 1.5],
    [24, 587.33, 1.5],
    [25.5, 440.0, 2.0],
    [28, 523.25, 1.5],
    [29.5, 587.33, 1.5],
    [31, 659.25, 2.0],
    [34, 783.99, 1.5],
    [35.5, 659.25, 1.5],
    [37, 587.33, 2.0],
    [40, 523.25, 3.0],
  ];

  // Deterministic pseudo-random for crisp hi-hat/snare noise
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 1073741823.5 - 1;
  };

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const beatPos = t / beatDur;
    const barIdx = Math.floor(beatPos / 4);
    const beatInBar = beatPos % 4;
    const beatFrac = beatPos % 1;
    const chord = chords[barIdx % chords.length];

    // 1. Warm Rhodes pad / electric piano chords
    const barT = beatInBar * beatDur;
    const chordEnv =
      Math.min(1, barT / 0.04) * Math.exp(-barT * 0.68) * (0.85 + 0.15 * Math.sin(2 * Math.PI * 3.2 * t));
    let padL = 0;
    let padR = 0;
    for (let c = 0; c < chord.length; c++) {
      const f = chord[c];
      const wave =
        Math.sin(2 * Math.PI * f * t) * 0.72 +
        Math.sin(2 * Math.PI * f * 2 * t) * 0.22 +
        Math.sin(2 * Math.PI * f * 3 * t) * 0.06;
      const pan = c % 2 === 0 ? 0.62 : 0.38;
      padL += wave * pan;
      padR += wave * (1 - pan);
    }
    padL *= chordEnv * 0.14;
    padR *= chordEnv * 0.14;

    // 2. Deep warm bass following chord root
    const bassFreq = chord[0] * 0.5;
    const bassEnv =
      Math.min(1, (beatFrac * beatDur) / 0.015) *
      Math.exp(-(beatFrac * beatDur) * 3.2);
    const bassHit =
      beatInBar < 0.99 || (beatInBar >= 2 && beatInBar < 2.99) ? 1 : 0.35;
    const bass =
      (Math.sin(2 * Math.PI * bassFreq * t) * 0.8 +
        Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.2) *
      bassEnv *
      bassHit *
      0.24;

    // 3. Soft kick drum on beats 0 and 2 (+ pickup on 2.5)
    let kick = 0;
    const kickBeat =
      beatInBar < 0.5
        ? beatInBar
        : beatInBar >= 2 && beatInBar < 2.5
          ? beatInBar - 2
          : beatInBar >= 2.5 && beatInBar < 3.0 && barIdx % 2 === 1
            ? beatInBar - 2.5
            : -1;
    if (kickBeat >= 0) {
      const kt = kickBeat * beatDur;
      const kFreq = 48 + 95 * Math.exp(-kt * 28);
      kick = Math.sin(2 * Math.PI * kFreq * kt) * Math.exp(-kt * 11) * 0.38;
    }

    // 4. Crisp lo-fi clap/snare on beats 1 and 3 (after intro bar)
    let snare = 0;
    if (barIdx >= 1) {
      const snareBeat =
        beatInBar >= 1 && beatInBar < 1.5
          ? beatInBar - 1
          : beatInBar >= 3 && beatInBar < 3.5
            ? beatInBar - 3
            : -1;
      if (snareBeat >= 0) {
        const st = snareBeat * beatDur;
        snare =
          (nextRand() * 0.7 + Math.sin(2 * Math.PI * 195 * st) * 0.3) *
          Math.exp(-st * 20) *
          0.18;
      }
    }

    // 5. Subtle 8th-note shaker/hat
    let hat = 0;
    if (barIdx >= 1 && barIdx < 11) {
      const eighthT = ((beatPos * 2) % 1) * (beatDur * 0.5);
      hat = nextRand() * Math.exp(-eighthT * 55) * 0.045;
    }

    // 6. Global smooth fade-in and fade-out
    const masterFade =
      Math.min(1, t / 0.35) * Math.min(1, Math.max(0, (duration - t) / 1.4));

    left[i] = (padL + bass + kick + snare + hat * 0.85) * masterFade;
    right[i] = (padR + bass + kick + snare + hat * 1.15) * masterFade;
  }

  // Layer the melodic guide synth cleanly
  for (const [startBeat, freq, lenBeats] of melody) {
    const startIdx = Math.floor(startBeat * beatDur * sampleRate);
    const noteSamples = Math.floor(lenBeats * beatDur * sampleRate);
    for (let j = 0; j < noteSamples; j++) {
      const idx = startIdx + j;
      if (idx >= totalSamples) break;
      const nt = j / sampleRate;
      const env = Math.min(1, nt / 0.025) * Math.exp(-nt * 2.1);
      const tone =
        (Math.sin(2 * Math.PI * freq * nt) * 0.78 +
          Math.sin(2 * Math.PI * freq * 2 * nt) * 0.22) *
        env *
        0.11;
      left[idx] += tone * 0.92;
      right[idx] += tone * 1.08;
    }
  }

  const audioBlob = encodeWav(left, right, sampleRate);

  const lyrics: LyricLine[] = [
    {
      id: 'demo-1',
      text: 'Le luci della città si accendono piano',
      startTime: 2.2,
      endTime: 5.1,
    },
    {
      id: 'demo-2',
      text: 'Sul tetto resta il profumo di questa sera',
      startTime: 5.3,
      endTime: 8.3,
    },
    {
      id: 'demo-3',
      text: 'Alza il volume che il ritmo ci porta lontano',
      startTime: 8.6,
      endTime: 11.7,
    },
    {
      id: 'demo-4',
      text: 'Ogni parola diventa una musica vera',
      startTime: 12.0,
      endTime: 15.1,
    },
    {
      id: 'demo-5',
      text: 'Canta con me sotto un cielo color corallo',
      startTime: 15.4,
      endTime: 18.7,
    },
    {
      id: 'demo-6',
      text: 'Lascia che il tempo si fermi su questo ritornello',
      startTime: 19.0,
      endTime: 22.4,
    },
    {
      id: 'demo-7',
      text: 'Finché la notte ci abbraccia ancora una volta',
      startTime: 22.8,
      endTime: 26.4,
    },
  ];

  const rawText = lyrics.map((l) => l.text).join('\n');

  return {
    title: "Notte d'Estate",
    artist: 'KaraSync Demo',
    audioFileName: 'notte-destate-demo.wav',
    audioBlob,
    duration,
    lyrics,
    rawText,
  };
}
