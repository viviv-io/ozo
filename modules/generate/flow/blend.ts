import type { Params } from './types';

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth 0..1 easing, clamped at both ends. */
export function smoothstep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/** Anchor weights by id. They need not sum to 1; mixes normalise. */
export type Weights = Record<string, number>;

export interface Place { id: string; energy: number; warmth: number }

const PARAM_KEYS = [
  'tempo', 'density', 'pad', 'pluck', 'noise', 'drums', 'cutoff', 'resonance', 'space', 'swing', 'brightness',
  'bass', 'bassCutoff', 'bassQ', 'bassEnv', 'bassDecay', 'bassSaw', 'bassReese', 'glide', 'stab', 'fm',
  'crackle', 'delay', 'feedback', 'chordBars',
] as const satisfies readonly (keyof Params)[];

/** Weighted mean of every numeric field. Tempo is averaged here too, but the clock plays its own circular mean. */
export function mixParams(items: readonly { weight: number; params: Params }[]): Params {
  const out = {} as Params;
  let total = 0;
  for (const k of PARAM_KEYS) out[k] = 0;
  for (const { weight, params } of items) {
    if (weight <= 0) continue;
    total += weight;
    for (const k of PARAM_KEYS) out[k] += weight * params[k];
  }
  if (total > 0) for (const k of PARAM_KEYS) out[k] /= total;
  return out;
}

/** Two-anchor blend with easing, kept for tests and simple uses. */
export function blendParams(a: Params, b: Params, t: number): Params {
  const e = smoothstep(t);
  return mixParams([{ weight: 1 - e, params: a }, { weight: e, params: b }]);
}

/** Linear mix of two weight maps, normalised. */
export function mixWeights(a: Weights, b: Weights, t: number): Weights {
  const out: Weights = {};
  for (const [id, w] of Object.entries(a)) out[id] = (out[id] ?? 0) + w * (1 - t);
  for (const [id, w] of Object.entries(b)) out[id] = (out[id] ?? 0) + w * t;
  return normalise(out);
}

export function normalise(w: Weights): Weights {
  let total = 0;
  for (const v of Object.values(w)) total += Math.max(0, v);
  const out: Weights = {};
  if (total <= 0) return out;
  for (const [id, v] of Object.entries(w)) if (v > 1e-4) out[id] = v / total;
  return out;
}

/**
 * Weights for a point on the energy x warmth pad: Gaussian bumps around each
 * anchor, normalised. A small sigma keeps each genre recognisable near its
 * own spot; between spots neighbours share.
 */
export function padWeights(energy: number, warmth: number, places: readonly Place[], sigma = 0.08): Weights {
  const out: Weights = {};
  let best = places[0]?.id;
  let bestD = Infinity;
  for (const p of places) {
    const d2 = (p.energy - energy) ** 2 + (p.warmth - warmth) ** 2;
    if (d2 < bestD) { bestD = d2; best = p.id; }
    out[p.id] = Math.exp(-d2 / (2 * sigma * sigma));
  }
  // Far from every anchor all bumps underflow; fall back to the nearest one.
  const n = normalise(out);
  return Object.keys(n).length > 0 || !best ? n : { [best]: 1 };
}

/** The heaviest anchor, unless the current leader is within `margin` (hysteresis, so discrete choices don't flap). */
export function leaderOf(w: Weights, current: string | null, margin = 0.08): string | null {
  let top: string | null = null;
  let topW = -1;
  for (const [id, v] of Object.entries(w)) if (v > topW) { topW = v; top = id; }
  if (current !== null && top !== current && (w[current] ?? 0) + margin > topW) return current;
  return top;
}

/** Weighted centre of a weight map on the pad. */
export function centroid(w: Weights, places: ReadonlyMap<string, Place>): { energy: number; warmth: number } {
  let e = 0;
  let h = 0;
  let total = 0;
  for (const [id, v] of Object.entries(w)) {
    const p = places.get(id);
    if (!p) continue;
    e += v * p.energy; h += v * p.warmth; total += v;
  }
  return total > 0 ? { energy: e / total, warmth: h / total } : { energy: 0.2, warmth: 0.4 };
}

/**
 * How deep the midpoint tunnel goes for a blend, 0..1. Nearby pairs (lo-fi to
 * downtempo, house to techno) barely dip; distant ones pass through the
 * ambient end. A blend that changes the leader always dips a little, so its
 * discrete switches are covered.
 */
export function tunnelDepth(a: Weights, b: Weights, places: ReadonlyMap<string, Place>): number {
  const ca = centroid(a, places);
  const cb = centroid(b, places);
  const d = Math.hypot(ca.energy - cb.energy, ca.warmth - cb.warmth);
  const base = Math.max(0, Math.min(1, (d - 0.3) / 0.35));
  return leaderOf(a, null) !== leaderOf(b, null) ? Math.max(base, 0.25) : base;
}

/** Tunnel shape over blend progress: 0 at both ends, 1 in the middle, flat-ish across 0.4..0.6. */
export function tunnelShape(t: number): number {
  const s = Math.sin(Math.PI * Math.max(0, Math.min(1, t)));
  return s * s;
}

/**
 * The soundscape macro S (0 music .. 1 soundscape) on continuous params:
 * fewer notes, a drone-like harmonic rhythm, a darker and wetter mix, a
 * masking noise bed, a softer bass. Drum thinning and timing slip happen per
 * hit in the engine (see laneFactor).
 */
export function applySoundscape(p: Params, s: number): Params {
  if (s <= 0) return p;
  const q = Math.min(1, s);
  return {
    ...p,
    density: p.density * (1 - 0.6 * q),
    pluck: p.pluck * (1 - 0.3 * q),
    pad: lerp(p.pad, Math.max(p.pad, 0.8), q),
    noise: Math.max(p.noise, 0.4 * q * q),
    cutoff: Math.min(p.cutoff, lerp(p.cutoff, 2500, q)),
    resonance: lerp(p.resonance, Math.min(p.resonance, 0.7), q),
    space: lerp(p.space, Math.max(p.space, 0.8), q),
    swing: p.swing * (1 - q),
    bass: p.bass * (1 - 0.5 * q),
    bassEnv: p.bassEnv * (1 - q),
    bassQ: lerp(p.bassQ, Math.min(p.bassQ, 1), q),
    stab: p.stab * (1 - q) ** 2,
    fm: p.fm * (1 - q),
    chordBars: p.chordBars * (1 + 3 * q),
    feedback: lerp(p.feedback, Math.max(p.feedback, 0.4), q),
  };
}

/** Probability scale for a lane at soundscape S. Hats go first, then backbeat, the kick last. */
export function laneFactor(lane: string, s: number): number {
  const q = 1 - Math.max(0, Math.min(1, s));
  if (lane === 'kick') return q;
  if (lane === 'snare' || lane === 'clap' || lane === 'stab') return q * q;
  return q * q * q;
}

/** 0..1 progress of a crossfade that starts at `startSec` and lasts `durationSec`. */
export function crossfadeProgress(startSec: number, nowSec: number, durationSec: number): number {
  if (durationSec <= 0) return 1;
  const progress = (nowSec - startSec) / durationSec;
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return progress;
}

export interface TimeOfDayTint {
  tempoScale: number;
  cutoffScale: number;
  warmth: number;
}

interface TintAnchor extends TimeOfDayTint {
  hour: number;
}

/** Hour anchors; neighbouring anchors are eased together so the tint never jumps. */
const TINT_ANCHORS: readonly TintAnchor[] = [
  { hour: 0, tempoScale: 0.85, cutoffScale: 0.7, warmth: 0.6 },
  { hour: 4, tempoScale: 0.85, cutoffScale: 0.7, warmth: 0.6 },
  { hour: 5, tempoScale: 0.9, cutoffScale: 0.8, warmth: 1 },
  { hour: 9, tempoScale: 0.9, cutoffScale: 0.8, warmth: 1 },
  { hour: 12, tempoScale: 1, cutoffScale: 1, warmth: 0 },
  { hour: 15, tempoScale: 1, cutoffScale: 1, warmth: 0 },
  { hour: 18, tempoScale: 0.9, cutoffScale: 0.8, warmth: 1 },
  { hour: 22, tempoScale: 0.9, cutoffScale: 0.8, warmth: 1 },
  { hour: 23, tempoScale: 0.85, cutoffScale: 0.7, warmth: 0.6 },
  { hour: 24, tempoScale: 0.85, cutoffScale: 0.7, warmth: 0.6 },
];

/** A continuous time-of-day tint: slower and warmer at the edges, neutral at midday. */
export function timeOfDayTint(hour: number): TimeOfDayTint {
  let h = hour % 24;
  if (h < 0) h += 24;

  for (let i = 0; i < TINT_ANCHORS.length - 1; i++) {
    const a = TINT_ANCHORS[i];
    const b = TINT_ANCHORS[i + 1];
    if (h >= a.hour && h <= b.hour) {
      const span = b.hour - a.hour;
      const t = span <= 0 ? 0 : smoothstep((h - a.hour) / span);
      return {
        tempoScale: lerp(a.tempoScale, b.tempoScale, t),
        cutoffScale: lerp(a.cutoffScale, b.cutoffScale, t),
        warmth: lerp(a.warmth, b.warmth, t),
      };
    }
  }

  const first = TINT_ANCHORS[0];
  return {
    tempoScale: first.tempoScale,
    cutoffScale: first.cutoffScale,
    warmth: first.warmth,
  };
}

/** Scale a mood's tempo and cutoff by a tint, leaving everything else untouched. */
export function applyTint(p: Params, tint: TimeOfDayTint): Params {
  return {
    ...p,
    tempo: p.tempo * tint.tempoScale,
    cutoff: p.cutoff * tint.cutoffScale,
  };
}

/** Flow 0..1 as energy on the pad: calm at 0.05, deep focus mid-way, energised at 0.95. */
export const flowEnergy = (flow: number): number => 0.05 + 0.9 * Math.max(0, Math.min(1, flow));

/**
 * Mood and flow as a weight map: the mood itself keeps 40%, and the rest is
 * the genre space at (flow energy, the mood's warmth). Calm walks the warm,
 * slow genres; energised the driving ones.
 */
export function flowWeights(moodId: string, moodWarmth: number, flow: number, genres: readonly Place[]): Weights {
  const pad = padWeights(flowEnergy(flow), moodWarmth, genres, 0.12);
  const out: Weights = { [moodId]: 0.4 };
  for (const [id, v] of Object.entries(pad)) out[id] = (out[id] ?? 0) + 0.6 * v;
  return normalise(out);
}

/** Calm flow leans toward the soundscape end: +0.4 at 0, +0.1 at deep focus, none when energised. */
export function flowSoundscape(flow: number): number {
  const f = Math.max(0, Math.min(1, flow));
  return 0.4 * (1 - f) * (1 - f);
}

/** The ~100-minute ultradian rhythm: 1 at the peak (start), 0 in the trough 50 minutes later. */
export function ultradian(minutes: number): number {
  return 0.5 + 0.5 * Math.cos((2 * Math.PI * minutes) / 100);
}
