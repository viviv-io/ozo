// Steering: moods (named presets) and five dials the listener moves while it plays. Each maps onto what the engine
// already has: energy walks the genre space (half-time to jungle, thinning to texture), the other dials tilt the mixed
// params (glided, never cut) and a mood also leans the sample picks (dirty or clean hits). Pure script: no model.

import type { Tilt } from './flow/engine';

export interface Dials {
  /** 0 calm (half-time thinning to texture) .. 1 driving (jungle). */
  energy: number;
  /** 0 dark and muffled .. 1 open and bright (hats stay under their harsh-highs guard). */
  brightness: number;
  /** 0 sparse .. 1 busy drums and more notes. */
  density: number;
  /** 0 relaxed .. 1 tense: more bass bite, static and noise, less pad. */
  tension: number;
  /** 0 dry .. 1 wet: echo and reverb. */
  space: number;
}

export type Prefer = 'dirty' | 'clean' | null;
export interface Mood { id: string; name: string; dials: Dials; prefer: Prefer; line: string }

export const NEUTRAL: Dials = { energy: 0.4, brightness: 0.5, density: 0.5, tension: 0.5, space: 0.5 };

export const MOODS: readonly Mood[] = [
  { id: 'written', name: 'As written', dials: NEUTRAL, prefer: null, line: 'The anchors as they are.' },
  { id: 'calm', name: 'Calm', dials: { energy: 0.15, brightness: 0.35, density: 0.3, tension: 0.2, space: 0.7 }, prefer: 'clean', line: 'Half-time thinning to a floor, soft and wide.' },
  { id: 'dark', name: 'Dark', dials: { energy: 0.5, brightness: 0.2, density: 0.5, tension: 0.65, space: 0.45 }, prefer: null, line: 'Muffled and heavy, the sub forward.' },
  { id: 'euphoric', name: 'Euphoric', dials: { energy: 0.9, brightness: 0.75, density: 0.7, tension: 0.35, space: 0.55 }, prefer: 'clean', line: 'Jungle, open and rolling.' },
  { id: 'gritty', name: 'Gritty', dials: { energy: 0.7, brightness: 0.5, density: 0.65, tension: 0.8, space: 0.3 }, prefer: 'dirty', line: 'Crushed hits, static, a biting sub, dry.' },
  { id: 'dreamy', name: 'Dreamy', dials: { energy: 0.3, brightness: 0.45, density: 0.35, tension: 0.3, space: 0.9 }, prefer: 'clean', line: 'Slow and washed out, lots of echo.' },
];

export const DIAL_NAMES: readonly (keyof Dials)[] = ['energy', 'brightness', 'density', 'tension', 'space'];

const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** The dials (all but energy) as a tilt on the mixed params. Neutral dials give the neutral tilt. */
export function tiltOf(d: Dials): Tilt {
  const b = clamp(d.brightness), n = clamp(d.density), t = clamp(d.tension), w = clamp(d.space);
  return {
    cutoff: 2 ** ((b - 0.5) * 1.6),
    density: 0.4 + 1.2 * n,
    lanes: 0.55 + 0.9 * n,
    space: (w - 0.5) * 0.6,
    resonance: (t - 0.5) * 0.3,
    bassEnv: 0.5 + t,
    noise: 0.6 + 0.8 * t,
    crackle: Math.max(0, t - 0.5) * 0.2,
    pad: 1.2 - 0.4 * t,
  };
}

/** The sampled hats' lowpass ceiling for a brightness (Hz). Bright never goes past 12 kHz. */
export const hatCeiling = (brightness: number) => 6000 + 6000 * clamp(brightness);

/** Which mood the dials match, or 'custom'. */
export function moodOf(d: Dials, prefer: Prefer): string {
  const m = MOODS.find((x) => x.prefer === prefer && DIAL_NAMES.every((k) => Math.abs(x.dials[k] - d[k]) < 0.01));
  return m ? m.id : 'custom';
}

/** Every control here and what it runs on (AGENTS.md, "Say what needs AI"). The first slice is pure script. */
export const SETTINGS = [
  { id: 'play', label: 'Play / Stop', runs_on: 'script', model: null },
  { id: 'mood', label: 'Mood (calm, dark, euphoric, gritty, dreamy)', runs_on: 'script', model: null },
  { id: 'energy', label: 'Energy (half-time to jungle)', runs_on: 'script', model: null },
  { id: 'brightness', label: 'Brightness', runs_on: 'script', model: null },
  { id: 'density', label: 'Density', runs_on: 'script', model: null },
  { id: 'tension', label: 'Tension', runs_on: 'script', model: null },
  { id: 'space', label: 'Space', runs_on: 'script', model: null },
] as const;
