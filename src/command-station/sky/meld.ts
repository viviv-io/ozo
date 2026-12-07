// starfield sky: the meld option. Two wormholes on a long, calm cycle: they spiral toward each other, merge into one
// (a soft flare where they meet), hold, and separate again. Pure: the same time gives the same sky (the Reduce
// Motion still uses one fixed moment). Packed like the gravity sim (classic/gravity.ts) so the shader takes either.
import { PACK_SIZE } from './classic/gravity';

export const MELD_PERIOD = 150; // seconds of sky time for one apart → one → apart cycle
const R = 0.05;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How together the pair is at time t: 0 apart .. 1 one body (held for the middle part of the cycle). */
export function meldCloseness(t: number, period = MELD_PERIOD): number {
  const ph = (((t / period) % 1) + 1) % 1;
  return smooth(0.12, 0.88, 0.5 - 0.5 * Math.cos(ph * Math.PI * 2));
}

export function meldBodies(t: number, period = MELD_PERIOD, out = new Float32Array(PACK_SIZE)): { bodies: Float32Array; closeness: number } {
  const k = meldCloseness(t, period);
  const d = 0.3 * (1 - k);                         // separation
  const ang = t * 0.045 + (1 - k) * 0.6;           // a slow shared orbit, winding in as they close
  const cx = Math.cos(ang) * d / 2, cy = Math.sin(ang) * d / 2;
  out.fill(0);
  out[0] = 2;
  // The flare: a slow swell as they become one (k crosses ~0.96), never a flash.
  out[1] = 0; out[2] = 0; out[3] = 0.55 * Math.exp(-(((k - 0.96) / 0.05) ** 2));
  out.set([cx, cy, R * (1 + 0.41 * smooth(0.6, 1, k)), 1, 0, 0], 4);
  out.set([-cx, -cy, R, 1 - smooth(0.85, 0.99, k), 0, 0], 10);
  return { bodies: out, closeness: k };
}
