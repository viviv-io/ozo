// The genre matrix: the project's genre map (genres.gen.json, made by tools/genres.ts) as points on two axes, tempo
// (slow to fast) and dark to bright, and the blend under the puck: the genres within reach, weighted by closeness,
// add up to one set of traits the composer writes from. Auto travel moves the puck slowly across the map.
import DATA from './genres.gen.json';
import { voxLive } from './vox-gate';

export type DrumKind = 'four' | 'break' | 'dnb' | 'half' | 'twostep' | 'triplet' | 'boombap' | 'dembow' | 'chip' | 'backbeat' | 'thrash' | 'blast' | 'swing' | 'none';
export type BassKind = 'acid' | 'roll' | 'long' | 'chip' | 'walk';
export type PadEngine = 'humuh' | 'wawaw' | 'tabat';

export interface Genre {
  id: string; label: string; family: string; x: number; y: number;
  tempo: number; swing: number; drums: DrumKind; kit: string; density: number;
  chip: number; acid: number; pad: number; padEngine: PadEngine; texture: string | null; bass: BassKind; bright: number; modes: string[];
  /** fm's extra layers: tumut's break builder (how much, its style and kit), how warped and how airy the corner is. */
  brk: number; brkStyle: 'hiphop' | 'breaks' | 'jungle' | 'dnb'; brkKit: string; warp: number; air: number;
  /** Voice-led (vovov sings the genre): on the public matrix only once vovov is (vox-gate.ts). */
  voice?: boolean;
}
export interface Family { id: string; label: string; x: number; y: number }

/** Every genre in the map, voice-led ones included. */
export const ALL_GENRES = DATA.genres as Genre[];
/** The genres this build can play: all of them where vovov sings, the rest until then. */
export const GENRES: Genre[] = ALL_GENRES.filter((g) => !g.voice || voxLive());
export const FAMILIES = DATA.families as Family[];

/** What the composer writes from: numbers averaged by weight, choices kept as weights to draw from per phrase. */
export interface Blend {
  weights: { genre: Genre; w: number }[];
  tempo: number; swing: number; density: number; chip: number; acid: number; pad: number; bright: number;
  /** Set while a genre meld (genreMeld.ts) writes the blend: the composer takes its tempo as given and keeps the key. */
  meld?: { from: string; to: string; s: number; key: 'keep' | 'fifth' | 'relative'; modes: readonly string[] };
}

/** Field aspect, so "near" is round on the 4:3 pad. */
const ASPECT = 4 / 3;
export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot((a.x - b.x) * ASPECT, a.y - b.y) / ASPECT;

/** The blend at the puck: up to three genres within `reach`, closer ones weigh more; with none in reach, the nearest. */
export function blendAt(at: { x: number; y: number }, reach = 0.11): Blend {
  const near = GENRES.map((g) => ({ genre: g, d: dist(g, at) })).sort((a, b) => a.d - b.d);
  let ws = near.filter((n) => n.d < reach).slice(0, 3).map((n) => ({ genre: n.genre, w: (1 - n.d / reach) ** 2 + 1e-3 }));
  if (!ws.length) ws = [{ genre: near[0]!.genre, w: 1 }];
  const sum = ws.reduce((a, b) => a + b.w, 0);
  const weights = ws.map((x) => ({ genre: x.genre, w: x.w / sum }));
  const avg = (k: 'tempo' | 'swing' | 'density' | 'chip' | 'acid' | 'pad' | 'bright') => weights.reduce((a, x) => a + x.genre[k] * x.w, 0);
  return { weights, tempo: avg('tempo'), swing: avg('swing'), density: avg('density'), chip: avg('chip'), acid: avg('acid'), pad: avg('pad'), bright: avg('bright') };
}

/** The genre that weighs most. */
export const lead = (b: Blend) => b.weights.reduce((a, x) => (x.w > a.w ? x : a)).genre;

/** A choice drawn from the blend's genres by weight (so a blend alternates between its genres phrase by phrase). */
export function draw<K extends keyof Genre>(b: Blend, k: K, r: number): Genre[K] {
  let acc = 0;
  for (const x of b.weights) { acc += x.w; if (r < acc) return x.genre[k]; }
  return b.weights[b.weights.length - 1]!.genre[k];
}

/** The blend as words: "house / deep house" or "60% techno (peak) · 40% acid lines". */
export function blendName(b: Blend): string {
  if (b.weights.length === 1 || b.weights[0]!.w > 0.85) return lead(b).label;
  return [...b.weights].sort((a, c) => c.w - a.w).map((x) => `${Math.round(x.w * 100)}% ${x.genre.label}`).join(' · ');
}

/**
 * Auto travel: a slow, smooth wander over the map (two incommensurate loops), about one genre neighbourhood every
 * 16 to 32 bars, so it lingers and blends rather than jumps. `bar` may be fractional.
 */
export function travel(bar: number, seed: number): { x: number; y: number } {
  const a = (seed % 997) / 997 * Math.PI * 2, t = bar / 64;
  const x = 0.5 + 0.42 * Math.sin(t * 1.0 + a) * Math.cos(t * 0.37 + a * 0.5);
  const y = 0.5 + 0.38 * Math.sin(t * 0.73 + a * 1.3);
  return { x: Math.max(0.03, Math.min(0.97, x)), y: Math.max(0.05, Math.min(0.95, y)) };
}
