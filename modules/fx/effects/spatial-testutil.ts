// Measurements shared by the spatial effects' tests (multitap, cloud, reverse, space, room, placer). Test-only.
import type { EffectDef } from '../core';
import { BLOCK, cpuPercent, make, noise, SR } from '../testkit';

/** Power of one frequency in x (Goertzel). */
export function goertzel(x: Float32Array, hz: number, sr = SR): number {
  const w = (2 * Math.PI * hz) / sr, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const s0 = x[i]! + c * s1 - s2; s2 = s1; s1 = s0; }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

/** The strongest frequency between lo and hi: a 2 Hz scan, then a 0.05 Hz refine around the best bin. */
export function dominantHz(x: Float32Array, lo: number, hi: number, sr = SR): number {
  let best = lo, bp = -1;
  for (let f = lo; f <= hi; f += 2) { const p = goertzel(x, f, sr); if (p > bp) { bp = p; best = f; } }
  const c = best;
  for (let f = c - 2; f <= c + 2; f += 0.05) { const p = goertzel(x, f, sr); if (p > bp) { bp = p; best = f; } }
  return best;
}

/** Normalised correlation of two equal-length arrays (1 = identical shape). */
export function corr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i]! * b[i]!; aa += a[i]! * a[i]!; bb += b[i]! * b[i]!; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Lag (in samples, b relative to a) where the cross-correlation of a and b peaks, searched over ±maxLag. */
export function xcorrLag(a: Float32Array, b: Float32Array, maxLag: number): number {
  let best = 0, bv = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = Math.max(0, -lag); i < a.length && i + lag < b.length; i++) s += a[i]! * b[i + lag]!;
    if (s > bv) { bv = s; best = lag; }
  }
  return best;
}

/** RMS of x after a simple 2nd-order high-pass at hz (two cascaded one-poles), for "how bright is it". */
export function highRms(x: Float32Array, hz: number, sr = SR): number {
  const g = Math.tan((Math.PI * hz) / sr) / (1 + Math.tan((Math.PI * hz) / sr));
  let s1 = 0, s2 = 0, acc = 0;
  for (const v of x) {
    const a = (v - s1) * g, lp1 = a + s1; s1 = lp1 + a; const h1 = v - lp1;
    const b = (h1 - s2) * g, lp2 = b + s2; s2 = lp2 + b; const h2 = h1 - lp2;
    acc += h2 * h2;
  }
  return Math.sqrt(acc / (x.length || 1));
}

/**
 * RT60 from an impulse response by Schroeder backward integration: the time the energy decay curve takes from -5 to
 * -25 dB, times 3.
 */
export function rt60(ir: Float32Array, sr = SR): number {
  const e = new Float64Array(ir.length);
  let acc = 0;
  for (let i = ir.length - 1; i >= 0; i--) { acc += ir[i]! * ir[i]!; e[i] = acc; }
  const db = (i: number) => 10 * Math.log10(e[i]! / e[0]! + 1e-30);
  let i5 = -1, i25 = -1;
  for (let i = 0; i < ir.length; i++) { if (i5 < 0 && db(i) <= -5) i5 = i; if (db(i) <= -25) { i25 = i; break; } }
  return i5 < 0 || i25 < 0 ? Infinity : ((i25 - i5) / sr) * 3;
}

/** First index where |x| reaches thr. */
export function firstAbove(x: Float32Array, thr: number): number {
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) >= thr) return i;
  return -1;
}

/**
 * Like testkit's cpuPercent, but from the process's own CPU time (process.cpuUsage) instead of wall time, so a busy
 * machine doesn't inflate it. Percent of one core needed for real time.
 */
export function cpuTimePercent(def: EffectDef, values: Record<string, number> = {}, seconds = 2): number {
  const d = make(def, values);
  const L = noise(BLOCK, 0.3, 3), R = noise(BLOCK, 0.3, 4);
  const blocks = Math.ceil((seconds * SR) / BLOCK);
  for (let b = 0; b < 200; b++) d.process(L, R, BLOCK);
  const t0 = process.cpuUsage();
  for (let b = 0; b < blocks; b++) d.process(L, R, BLOCK);
  const u = process.cpuUsage(t0);
  return ((u.user + u.system) / 1000 / (seconds * 1000)) * 100;
}

/** Logs both CPU measures at defaults and at max, and returns the CPU-time one at max (for an assertion). */
export function reportCpu(name: string, def: EffectDef, maxValues: Record<string, number>, defValues: Record<string, number> = {}): number {
  const wallDef = cpuPercent(def, defValues), wallMax = cpuPercent(def, maxValues);
  const cpuDef = cpuTimePercent(def, defValues), cpuMax = cpuTimePercent(def, maxValues);
  console.log(`${name} CPU: default ${wallDef.toFixed(2)}% (cpu time ${cpuDef.toFixed(2)}%), max ${wallMax.toFixed(2)}% (cpu time ${cpuMax.toFixed(2)}%)`);
  return cpuMax;
}
