import type { LaneName } from './types';

/** Drum lane order, used for per-lane random ranks. */
export const LANES: readonly LaneName[] = ['kick', 'snare', 'clap', 'hat', 'openHat', 'rim', 'shaker', 'stab'];

/** Two felt bars of 32nd-note ticks (8 ticks per felt beat). */
export const CYCLE_TICKS = 64;

export interface Hit { prob: number; vel: number }

/** Parse a 16-character lane pattern into per-step hits. */
export function parseLane(pattern: string): Hit[] {
  if (pattern.length !== 16) throw new Error(`lane pattern must be 16 chars, got ${pattern.length}`);
  const hits: Hit[] = [];
  for (const ch of pattern) {
    if (ch === 'X') hits.push({ prob: 1, vel: 1 });
    else if (ch === 'x') hits.push({ prob: 1, vel: 0.7 });
    else if (ch === 'o') hits.push({ prob: 1, vel: 0.3 });
    else if (ch >= '1' && ch <= '9') hits.push({ prob: Number(ch) / 10, vel: 0.5 });
    else if (ch === '.') hits.push({ prob: 0, vel: 0 });
    else throw new Error(`unknown lane char '${ch}'`);
  }
  return hits;
}

/** Repeat a 16-step lane across the 64-tick cycle at a subdivision. */
export function expandLane(hits: Hit[], k: -1 | 0 | 1): Hit[] {
  const stepTicks = 2 ** (1 - k);
  const ticks: Hit[] = Array.from({ length: CYCLE_TICKS }, () => ({ prob: 0, vel: 0 }));
  for (let n = 0; n * 16 * stepTicks < CYCLE_TICKS; n += 1) {
    for (let i = 0; i < 16; i += 1) {
      const tick = n * 16 * stepTicks + i * stepTicks;
      ticks[tick] = { prob: hits[i].prob, vel: hits[i].vel };
    }
  }
  return ticks;
}

/** The standard mulberry32 PRNG (same as engine.ts). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One deterministic rank per lane and tick, for probability checks. */
export function makeRanks(seed: number): Record<LaneName, Float32Array> {
  const ranks = {} as Record<LaneName, Float32Array>;
  LANES.forEach((lane, laneIndex) => {
    const rand = mulberry32(seed * 31 + laneIndex * 1009 + 7);
    const values = new Float32Array(CYCLE_TICKS);
    for (let t = 0; t < CYCLE_TICKS; t += 1) values[t] = rand();
    ranks[lane] = values;
  });
  return ranks;
}

/** Blend weighted layers into one probability and velocity array. */
export function blendHits(layers: { weight: number; hits: Hit[] }[]): { prob: Float32Array; vel: Float32Array } {
  const prob = new Float32Array(CYCLE_TICKS);
  const vel = new Float32Array(CYCLE_TICKS);
  const active = layers.filter((layer) => layer.weight > 0);
  const W = active.reduce((sum, layer) => sum + layer.weight, 0);
  if (W === 0) return { prob, vel };
  for (let t = 0; t < CYCLE_TICKS; t += 1) {
    let weighted = 0;
    let weightedVel = 0;
    for (const layer of active) {
      const w = layer.weight * layer.hits[t].prob;
      weighted += w;
      weightedVel += w * layer.hits[t].vel;
    }
    prob[t] = weighted / W;
    vel[t] = weighted === 0 ? 0 : weightedVel / weighted;
  }
  return { prob, vel };
}

export function fires(rank: number, prob: number): boolean {
  return rank < prob;
}

export interface BassStep { degree: number; octave: number; accent: boolean; slide: boolean }
export type BassSlot = BassStep | 'hold' | null;

/** Parse a 16-token bass line into steps, holds and rests. */
export function parseBassLine(line: string): BassSlot[] {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length !== 16) throw new Error(`bass line must be 16 tokens, got ${tokens.length}`);
  if (tokens[0] === '-') throw new Error('bass line cannot start with a hold');
  return tokens.map((token) => {
    if (token === '.') return null;
    if (token === '-') return 'hold';
    if (!/^[1-8][!~,]*$/.test(token)) throw new Error(`bad bass token '${token}'`);
    return {
      degree: Number(token[0]) - 1,
      octave: token.includes(',') ? -1 : 0,
      accent: token.includes('!'),
      slide: token.includes('~'),
    };
  });
}
