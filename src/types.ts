export type AspectRatio = '9:16' | '1:1' | '16:9';

export type KaraokeStyle = 'sweep' | 'minimal' | 'pulse';

export type BackdropId =
  | 'twilight'
  | 'vinyl'
  | 'concert'
  | 'obsidian'
  | 'ember'
  | 'custom';

export type WorkspaceTab = 'studio' | 'sync' | 'style' | 'library';

export interface LyricLine {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  isInstrumental?: boolean;
}

export interface ExtractionSource {
  title: string;
  uri: string;
}

export interface ExtractionVerificationMeta {
  detectedTitle?: string;
  detectedArtist?: string;
  bpm?: number;
  timeSignature?: string;
  musicalKey?: string;
  lyricsMatchedOnline: boolean;
  sheetMusicAnalyzed: boolean;
  vocalLineCount: number;
  instrumentalCount: number;
  sources: ExtractionSource[];
}

export interface VideoStyleConfig {
  aspectRatio: AspectRatio;
  karaokeStyle: KaraokeStyle;
  backdropId: BackdropId;
  accentColor: string;
  fontSize: number; // scale multiplier 0.85 to 1.3
  showVisualizer: boolean;
  showHeader: boolean;
  showWatermark: boolean;
  scrimOpacity: number; // 0.25 to 0.78
}

export interface KaraokeProjectMeta {
  id: string;
  title: string;
  artist: string;
  lyrics: LyricLine[];
  rawText: string;
  duration: number;
  style: VideoStyleConfig;
  audioFileName: string;
  updatedAt: number;
  bpm?: number;
}

export interface SavedProjectRecord extends KaraokeProjectMeta {
  audioBlob?: Blob;
  customBackdropBlob?: Blob;
}

export interface BackdropPreset {
  id: BackdropId;
  name: string;
  imageUrl?: string;
  gradient: [string, string, string];
}

const ASSET_BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

export const BACKDROP_PRESETS: BackdropPreset[] = [
  {
    id: 'twilight',
    name: 'Terrazza al Tramonto',
    imageUrl: `${ASSET_BASE}src/assets/images/stage_twilight_rooftop_1796498642603.jpg`,
    gradient: ['#11192B', '#2A233A', '#3D2430'],
  },
  {
    id: 'vinyl',
    name: 'Vinile Notturno',
    imageUrl: `${ASSET_BASE}src/assets/images/stage_midnight_vinyl_1796498639844.jpg`,
    gradient: ['#0D1017', '#1E1A16', '#100E0C'],
  },
  {
    id: 'concert',
    name: 'Palco Acustico',
    imageUrl: `${ASSET_BASE}src/assets/images/stage_golden_concert_1796498641490.jpg`,
    gradient: ['#0C0B0A', '#261A0E', '#0B0B0D'],
  },
  {
    id: 'obsidian',
    name: 'Studio Ossidiana',
    gradient: ['#0B0C10', '#141722', '#0B0C10'],
  },
  {
    id: 'ember',
    name: 'Notte Corallo',
    gradient: ['#140C14', '#2B111C', '#0D0E14'],
  },
];

export type DialectId =
  | 'auto'
  | 'italiano'
  | 'napoletano'
  | 'siciliano'
  | 'romano'
  | 'veneto'
  | 'lombardo'
  | 'pugliese'
  | 'calabrese'
  | 'sardo'
  | 'inglese'
  | 'spagnolo';

export const DIALECT_OPTIONS: Array<{ id: DialectId; label: string }> = [
  { id: 'auto', label: 'Auto (Italiano, Dialetti, Lingue)' },
  { id: 'napoletano', label: 'Napoletano / Campano' },
  { id: 'siciliano', label: 'Siciliano' },
  { id: 'romano', label: 'Romano / Laziale' },
  { id: 'veneto', label: 'Veneto' },
  { id: 'lombardo', label: 'Lombardo / Milanese' },
  { id: 'pugliese', label: 'Pugliese / Salentino' },
  { id: 'calabrese', label: 'Calabrese' },
  { id: 'sardo', label: 'Sardo' },
  { id: 'italiano', label: 'Italiano' },
  { id: 'inglese', label: 'English' },
  { id: 'spagnolo', label: 'Español' },
];

export const ACCENT_COLORS = [
  { name: 'Corallo', hex: '#FF3B5C' },
  { name: 'Oro', hex: '#FACC15' },
  { name: 'Ambra', hex: '#F59E0B' },
  { name: 'Menta', hex: '#10B981' },
  { name: 'Cielo', hex: '#38BDF8' },
  { name: 'Lavanda', hex: '#C084FC' },
  { name: 'Bianco', hex: '#FFFFFF' },
];

export const DEFAULT_STYLE: VideoStyleConfig = {
  aspectRatio: '9:16',
  karaokeStyle: 'sweep',
  backdropId: 'twilight',
  accentColor: '#FF3B5C',
  fontSize: 1.0,
  showVisualizer: true,
  showHeader: true,
  showWatermark: true,
  scrimOpacity: 0.48,
};

export const ASPECT_DIMENSIONS: Record<
  AspectRatio,
  { width: number; height: number; label: string; platform: string }
> = {
  '9:16': {
    width: 720,
    height: 1280,
    label: '9:16',
    platform: 'TikTok · Reels · Shorts',
  },
  '1:1': {
    width: 960,
    height: 960,
    label: '1:1',
    platform: 'Instagram · Feed',
  },
  '16:9': {
    width: 1280,
    height: 720,
    label: '16:9',
    platform: 'YouTube · Schermo Intero',
  },
};
