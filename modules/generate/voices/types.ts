// The voices layer's shapes. Generate's parts can each be played by one of ozo's own engines (3-Osc, Wavetable,
// vovov, pipip) instead of the built-in oscillators. Plain TypeScript, no Web Audio here.

/** Generate's parts a voice can play. bass, pad and lead replace built-in voices; vocal and chip are new parts. */
export type PartId = 'bass' | 'pad' | 'lead' | 'vocal' | 'chip';
export const PARTS: readonly PartId[] = ['bass', 'pad', 'lead', 'vocal', 'chip'];

/** 'builtin' is Generate's own sound (for vocal and chip: silence). */
export type EngineId = 'builtin' | 'three-osc' | 'wavetable' | 'vox' | 'chip';
export const ENGINES: readonly EngineId[] = ['builtin', 'three-osc', 'wavetable', 'vox', 'chip'];

/** One part's voice: an engine, one of its presets, and optional param overrides (ids from the engine's schema). */
export interface VoiceSpec {
  engine: EngineId;
  preset: string;
  params?: Readonly<Record<string, number>>;
  /** Part level trim in dB (default 0). */
  trimDb?: number;
}

/** Built-in for this part, or ours (the voice map's pick, or a pinned voice). */
export type PartMode = 'builtin' | 'ours';

/** Where the station runs: stream mode caps voices harder (24/7 machine). */
export type CapMode = 'studio' | 'stream';

/** What the engines are told about the music, every bar. */
export interface BarInfo {
  bar: number;
  /** AudioContext time of the bar line. */
  time: number;
  barSeconds: number;
  /** Played tempo (BPM). */
  tempo: number;
  /** Sounding chord: root pitch class and pitch classes, root first. */
  root: number;
  pcs: number[];
  chord: string;
  /** Home tonic pitch class and mode name. */
  tonic: number;
  mode: string;
  /** 0..1, where the music sits on the energy axis (the dynamics). */
  energy: number;
  leader: string;
}

/** One step (a 16th at the leader's grid). */
export interface StepInfo { time: number; step: number; stepSeconds: number; root: number; pcs: number[]; tonic: number; energy: number; density: number }
