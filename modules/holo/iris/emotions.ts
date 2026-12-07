/**
 * The six emotional states Iris can wear. Each one pairs a signal profile
 * (the made-up "audio") with a visual look, so the whole mood blends as plain
 * number and colour interpolation.
 *
 * Values are original, in the Merope/MilkDrop spirit: small per-frame zooms,
 * slow rotations, and palettes that stay soft rather than neon.
 */

import { clamp01, lerp, parseHex, toHex } from './color/color';
import type { Emotion, EmotionLook, SignalProfile } from './types';

interface LookInput extends Omit<EmotionLook, 'mirror' | 'tunnel' | 'scope' | 'torus'> {
  mirror?: number;
  tunnel?: number;
  scope?: number;
  torus?: number;
}

function look(input: LookInput): EmotionLook {
  return {
    ...input,
    mirror: input.mirror ?? 0,
    tunnel: input.tunnel ?? 0,
    scope: input.scope ?? 0,
    torus: input.torus ?? 0,
  };
}

function defineEmotion(emotion: Emotion): Emotion {
  return emotion;
}

export const EMOTIONS: readonly Emotion[] = [
  defineEmotion({
    id: 'idle',
    name: 'Idle',
    key: '1',
    blendSeconds: 4.5,
    look: look({
      palette: ['#5f9f4a', '#86c068', '#3d6b3a'],
      zoom: 0.005,
      rotation: 0.001,
      swirl: 0.35,
      decay: 0.983,
      waveAmp: 0.4,
      glow: 0.45,
      speed: 0.55,
      saturation: 1.31,
      contrast: 1.02,
      vignette: 0.55,
    }),
    signal: {
      energy: 0.12,
      pulseRate: 0.3,
      pulseIrregularity: 0,
      pulseStrength: 0.35,
      pulseDecay: 0.96,
      bands: { bass: 0.5, low: 0.5, mid: 0.45, high: 0.4 },
      shimmer: 0.1,
      flicker: 0.05,
    },
  }),
  defineEmotion({
    id: 'thinking',
    name: 'Thinking',
    key: '2',
    blendSeconds: 3,
    look: look({
      palette: ['#4f8fe8', '#3fd0b0', '#b8dcff'],
      zoom: 0,
      rotation: 0.0012,
      swirl: 0.8,
      decay: 0.958,
      waveAmp: 0.4,
      glow: 1,
      speed: 1.1,
      saturation: 1.40,
      contrast: 1.08,
      vignette: 0.65,
      mirror: 0,
      tunnel: 0,
      torus: 1,
    }),
    signal: {
      energy: 0.6,
      pulseRate: 2,
      pulseIrregularity: 0.6,
      pulseStrength: 0.6,
      pulseDecay: 0.9,
      bands: { bass: 0.6, low: 0.7, mid: 0.8, high: 0.55 },
      shimmer: 0.4,
      flicker: 0.3,
    },
  }),
  defineEmotion({
    id: 'listening',
    name: 'Listening',
    key: '3',
    blendSeconds: 3.5,
    look: look({
      palette: ['#2fb5a0', '#5fcf9a', '#a8e6d8'],
      zoom: 0.007,
      rotation: 0.0011,
      swirl: 0.45,
      decay: 0.978,
      waveAmp: 0.45,
      glow: 0.55,
      speed: 0.6,
      saturation: 1.37,
      contrast: 1.03,
      vignette: 0.45,
    }),
    signal: {
      energy: 0.25,
      pulseRate: 0.5,
      pulseIrregularity: 0.2,
      pulseStrength: 0.45,
      pulseDecay: 0.95,
      bands: { bass: 0.35, low: 0.55, mid: 0.6, high: 0.9 },
      shimmer: 0.9,
      flicker: 0.08,
    },
  }),
  defineEmotion({
    id: 'waiting',
    name: 'Waiting on you',
    key: '4',
    blendSeconds: 4,
    look: look({
      palette: ['#e0a43a', '#e0763a', '#b8c860'],
      zoom: -0.018,
      rotation: 0.0076,
      swirl: 0.7,
      decay: 0.98,
      waveAmp: 0.5,
      glow: 0.6,
      speed: 0.55,
      saturation: 1.40,
      contrast: 1.02,
      vignette: 0.55,
    }),
    signal: {
      energy: 0.69,
      pulseRate: 0.22,
      pulseIrregularity: 0,
      pulseStrength: 0.32,
      pulseDecay: 0.97,
      bands: { bass: 0.5, low: 0.5, mid: 0.45, high: 0.35 },
      shimmer: 0.79,
      flicker: 0.78,
    },
  }),
  defineEmotion({
    id: 'done',
    name: 'Done',
    key: '5',
    blendSeconds: 0.8,
    look: look({
      palette: ['#f2c85a', '#8fe08a', '#fff0b8'],
      zoom: 0.01,
      rotation: 0.0018,
      swirl: 0.6,
      decay: 0.97,
      waveAmp: 0.6,
      glow: 1.2,
      speed: 0.9,
      saturation: 1.45,
      contrast: 1.1,
      vignette: 0.4,
    }),
    signal: {
      energy: 0.8,
      pulseRate: 0.9,
      pulseIrregularity: 0.15,
      pulseStrength: 1,
      pulseDecay: 0.93,
      bands: { bass: 0.7, low: 0.75, mid: 0.7, high: 0.65 },
      shimmer: 0.3,
      flicker: 0.1,
    },
    then: { id: 'idle', afterSeconds: 3.5 },
  }),
  defineEmotion({
    id: 'error',
    name: 'Error',
    key: '6',
    blendSeconds: 4.5,
    look: look({
      palette: ['#e9604d', '#c9453f', '#7a2d34'],
      zoom: 0.005,
      rotation: 0.0011,
      swirl: 0.4,
      decay: 0.982,
      waveAmp: 0.5,
      glow: 0.5,
      speed: 0.5,
      saturation: 1.25,
      contrast: 1,
      vignette: 0.6,
    }),
    signal: {
      energy: 0.3,
      pulseRate: 0.3,
      pulseIrregularity: 0.8,
      pulseStrength: 0.4,
      pulseDecay: 0.98,
      bands: { bass: 0.6, low: 0.5, mid: 0.4, high: 0.25 },
      shimmer: 0.1,
      flicker: 0.5,
    },
  }),
];

function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  return toHex({
    r: lerp(ca.r, cb.r, t),
    g: lerp(ca.g, cb.g, t),
    b: lerp(ca.b, cb.b, t),
  });
}

function normalizePalette(
  palette: readonly [string, string, string],
): [string, string, string] {
  return [toHex(parseHex(palette[0])), toHex(parseHex(palette[1])), toHex(parseHex(palette[2]))];
}

/** Smoothstep: 0 at 0, 1 at 1, eased in between. Input is clamped. */
export function easeInOut(k: number): number {
  const t = clamp01(k);
  return t * t * (3 - 2 * t);
}

/** Interpolate every signal number, including the four band multipliers. */
export function blendSignal(a: SignalProfile, b: SignalProfile, k: number): SignalProfile {
  const t = clamp01(k);
  if (t === 0) return { ...a, bands: { ...a.bands } };
  if (t === 1) return { ...b, bands: { ...b.bands } };
  return {
    energy: lerp(a.energy, b.energy, t),
    pulseRate: lerp(a.pulseRate, b.pulseRate, t),
    pulseIrregularity: lerp(a.pulseIrregularity, b.pulseIrregularity, t),
    pulseStrength: lerp(a.pulseStrength, b.pulseStrength, t),
    pulseDecay: lerp(a.pulseDecay, b.pulseDecay, t),
    bands: {
      bass: lerp(a.bands.bass, b.bands.bass, t),
      low: lerp(a.bands.low, b.bands.low, t),
      mid: lerp(a.bands.mid, b.bands.mid, t),
      high: lerp(a.bands.high, b.bands.high, t),
    },
    shimmer: lerp(a.shimmer, b.shimmer, t),
    flicker: lerp(a.flicker, b.flicker, t),
  };
}

/** Interpolate every look number and blend the palette channel by channel. */
export function blendLook(a: EmotionLook, b: EmotionLook, k: number): EmotionLook {
  const t = clamp01(k);
  if (t === 0) return { ...a, palette: normalizePalette(a.palette) };
  if (t === 1) return { ...b, palette: normalizePalette(b.palette) };
  return {
    palette: [
      mixHex(a.palette[0], b.palette[0], t),
      mixHex(a.palette[1], b.palette[1], t),
      mixHex(a.palette[2], b.palette[2], t),
    ],
    zoom: lerp(a.zoom, b.zoom, t),
    rotation: lerp(a.rotation, b.rotation, t),
    swirl: lerp(a.swirl, b.swirl, t),
    decay: lerp(a.decay, b.decay, t),
    waveAmp: lerp(a.waveAmp, b.waveAmp, t),
    glow: lerp(a.glow, b.glow, t),
    speed: lerp(a.speed, b.speed, t),
    saturation: lerp(a.saturation, b.saturation, t),
    contrast: lerp(a.contrast, b.contrast, t),
    vignette: lerp(a.vignette, b.vignette, t),
    mirror: lerp(a.mirror, b.mirror, t),
    tunnel: lerp(a.tunnel, b.tunnel, t),
    scope: lerp(a.scope, b.scope, t),
    torus: lerp(a.torus, b.torus, t),
  };
}

/**
 * Seconds until the next pulse. Irregularity widens the gap around the
 * average, but never below zero.
 */
export function nextPulseGap(profile: SignalProfile, rand01: number): number {
  if (profile.pulseRate <= 0) return Number.POSITIVE_INFINITY;
  const r = clamp01(rand01);
  return (1 / profile.pulseRate) * (1 + (r * 2 - 1) * profile.pulseIrregularity * 0.8);
}

/** Current overall level: energy with a gentle flicker wobble. */
export function levelAt(profile: SignalProfile, t: number): number {
  const wobble = 1 + profile.flicker * 0.5 * (Math.sin(t * 13.1) * Math.sin(t * 7.7 + 1));
  return clamp01(profile.energy * wobble);
}

function wobble(t: number, rate: number, phase: number): number {
  return 0.5 + 0.5 * Math.sin(t * rate + phase);
}

/** Per-band levels, each band riding its own slow wobble. */
export function bandLevels(
  profile: SignalProfile,
  energy: number,
  t: number,
): { bass: number; low: number; mid: number; high: number } {
  return {
    bass: clamp01(energy * (0.55 + 0.45 * wobble(t, 0.9, 0)) * profile.bands.bass),
    low: clamp01(energy * (0.45 + 0.4 * wobble(t, 1.3, 1.7)) * profile.bands.low),
    mid: clamp01(energy * (0.35 + 0.5 * wobble(t, 2.1, 0.4)) * profile.bands.mid),
    high: clamp01(energy * (0.2 + 0.6 * wobble(t, 3.7, 2.2)) * profile.bands.high),
  };
}

export function emotionById(id: string): Emotion | undefined {
  return EMOTIONS.find((emotion) => emotion.id === id);
}

/** Pretty JSON for debugging or saving a state snapshot. */
export function emotionToJson(emotion: Emotion): string {
  return JSON.stringify(emotion, null, 2);
}
