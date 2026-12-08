// Shapes shared by the station (server) and the Broadcast page and dashboard. Types only.
import type { Alert } from './alerts';
import type { StationEvent } from './events';
import type { Progress } from './ffmpeg';
import type { FeedSettings, Track } from './feed';
import type { Slot } from './rotation';
import type { Verdict } from './rights';

export type SinkKind = 'test' | 'file' | 'youtube' | 'twitch' | 'both';
export interface DestinationHealth { id: 'youtube' | 'twitch' | 'file' | 'test'; target: string; state: 'idle' | 'ok' | 'failing'; lastError: string | null }
export type StationState = 'off' | 'starting' | 'live' | 'reconnecting' | 'waiting-page';

export interface PageReport {
  t: number;
  hidden: boolean;
  fps: number;
  audio: { peakDb: number; rmsDb: number; clip: boolean; silentFor: number };
  /** -1..1 between left and right (1 = mono, 0 = wide, below 0 = out of phase). */
  correlation: number | null;
  heap: { usedMB: number; limitMB: number } | null;
  now: { title: string; kind: Slot['kind']; endsIn: number; gainDb: number } | null;
  next: { title: string; kind: Slot['kind'] } | null;
  look: { id: string; name: string; licence: string } | null;
  /** The folof layer, when the stream shows one (modules/folof/station.ts): its preset, how far it has faded in, and
   *  whether Holo still draws under it, and whether its drift runs. */
  folof?: { preset: string; name: string; mix: number; seeThrough: boolean; drift?: boolean } | null;
  /** What the picture holds: mean luma (0-255) and its spread (std) for the Holo layer alone and the finished output.
   *  A Holo layer near black with no spread means the look isn't drawing (the overlays alone still show). */
  picture?: { holoLuma: number; holoSpread: number; outLuma: number; outSpread: number };
  space: { on: boolean; amount: number };
  loadedAt: number;
  reloadAt: number;
  recorder: { mime: string; state: string; videoKbps: number } | null;
  /** Where the stream mix plays out (the capture device), and "Hear it here" on the default output. */
  streamOut?: import('./layout').StreamOut;
  /** The station's key now ("B harmonic minor"; null: not known, as with Generate): kekek in the cockpit marks it. */
  key?: string | null;
}

export interface HistoryPoint { t: number; kbps: number; fps: number; rms: number; peak: number; heap: number; rss: number; speed: number }

export interface StationStatus {
  now: number;
  state: StationState;
  want: boolean;
  sink: SinkKind;
  target: string;
  radio: { on: boolean; dir: string | null; r2: boolean };
  startedAt: number | null;
  liveSince: number | null;
  chunks: number;
  bytes: number;
  lastChunkAt: number | null;
  kbps: number;
  targetKbps: number;
  mime: string | null;
  ffmpeg: { path: boolean; encoder: string; copy: boolean };
  destinations: DestinationHealth[];
  /** Upload needed for the outputs, and this machine's upload when station.json gives it. */
  upload: { needMbps: number; haveMbps: number | null };
  twitch: { url: string; ingests: { name: string; url: string }[] };
  progress: Progress | null;
  reconnects: number;
  lastError: string | null;
  page: PageReport | null;
  pageConnected: boolean;
  server: { rssMB: number; heapMB: number; ffmpegMB: number | null };
  keys: { youtube: boolean; twitch: boolean; token: boolean; command: string; twitchCommand: string; tokenCommand: string };
  queue: { onAir: number; fresh: number; freshMinutes: number; upNext: string | null };
  /** The card on screen, or null for the stream. */
  card: import('./layout').ScreenCard | null;
  /** The output page's "Hear it here" (null: no page has reported yet). */
  monitor: boolean | null;
  viewers: import('./viewers').ViewerView;
  history: HistoryPoint[];
  events: StationEvent[];
  alerts: Alert[];
  settings: { watchdogSeconds: number; reloadHours: number; remote: boolean };
}

export type NextSlot = Slot & { title: string; url?: string; gainDb?: number };
export interface FeedView { settings: FeedSettings; tracks: (Track & { eligible: boolean; lastPlayed: number | null })[]; inbox: string; scanning: boolean; lastScan: number; ffmpeg: boolean }
export interface LookExclusion { id: string; name: string; verdict: Verdict }
