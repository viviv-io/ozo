import type { StyleKey } from './visualizer/presets';

/** The made-up signal that stands in for audio. All numbers 0..1 unless noted. */
export interface SignalProfile {
  /** Overall level the source eases toward. */
  energy: number;
  /** Pulses per second at rest (e.g. 0.3 = one every ~3s). */
  pulseRate: number;
  /** 0 = metronome, 1 = very irregular intervals. */
  pulseIrregularity: number;
  /** Peak strength of a pulse, 0..1. */
  pulseStrength: number;
  /** How fast a pulse dies away, per second (higher = shorter). */
  pulseDecay: number;
  /** Multipliers for the four bands. */
  bands: { bass: number; low: number; mid: number; high: number };
  /** Extra high-band shimmer added while the pointer moves, 0..1. */
  shimmer: number;
  /** Flicker: fast random wobble on the level, 0..1. */
  flicker: number;
}

/** Numeric preset fields an emotion controls (palette is hex strings). */
export interface EmotionLook {
  palette: [string, string, string];
  zoom: number; rotation: number; swirl: number; decay: number;
  waveAmp: number; glow: number; speed: number;
  saturation: number; contrast: number; vignette: number;
  mirror: number; tunnel: number; scope: number; torus: number;
}

export interface Emotion {
  id: string;
  name: string;
  /** Keyboard shortcut, '1'..'9'. */
  key: string;
  /** Seconds to blend into this state. */
  blendSeconds: number;
  look: EmotionLook;
  signal: SignalProfile;
  /** Optional one-shot after entering: switch to another emotion after N seconds (e.g. Done -> Idle). */
  then?: { id: string; afterSeconds: number };
}

export type { StyleKey };
