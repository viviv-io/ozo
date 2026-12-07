// Measurements the crusher tests share (crush, chipcrush, fold, glitch). Test-only helpers, kept out of testkit.ts so
// the shared kit stays the lead's.
import { SR } from '../testkit';

/** Power at one frequency (Goertzel), normalised so a full-scale sine of amplitude A reads about A. */
export function tone(x: Float32Array, hz: number, sr = SR): number {
  const w = (2 * Math.PI * hz) / sr, k = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const s0 = x[i]! + k * s1 - s2; s2 = s1; s1 = s0; }
  const re = s1 - s2 * Math.cos(w), im = s2 * Math.sin(w);
  return (2 * Math.sqrt(re * re + im * im)) / x.length;
}

/** Frequency from rising zero crossings (with linear interpolation of each crossing). */
export function zeroCrossHz(x: Float32Array, sr = SR): number {
  let first = -1, last = -1, count = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1]! < 0 && x[i]! >= 0) {
      const t = i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!);
      if (first < 0) first = t; else count++;
      last = t;
    }
  }
  return count > 0 ? (count * sr) / (last - first) : 0;
}

/** Distinct values in an array (exact). */
export const levels = (x: ArrayLike<number>): number => new Set(Array.from(x)).size;

/** Pearson correlation. */
export function corr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]!; mb += b[i]!; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i]! - ma, db = b[i]! - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return sab / Math.sqrt(saa * sbb || 1);
}

export function variance(x: ArrayLike<number>): number {
  let m = 0; for (let i = 0; i < x.length; i++) m += x[i]!; m /= x.length;
  let v = 0; for (let i = 0; i < x.length; i++) v += (x[i]! - m) ** 2;
  return v / x.length;
}

/** RMS of consecutive windows. */
export function windowRms(x: Float32Array, win: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0; for (let j = i; j < i + win; j++) s += x[j]! * x[j]!;
    out.push(Math.sqrt(s / win));
  }
  return out;
}

/** Largest change in windowed RMS between neighbouring windows: how much of a level change lands in one step. */
export function maxRmsJump(x: Float32Array, win = 64): number {
  const w = windowRms(x, win);
  let m = 0; for (let i = 1; i < w.length; i++) m = Math.max(m, Math.abs(w[i]! - w[i - 1]!));
  return m;
}

/** Slow ramp -1..1 inclusive. */
export function ramp(n: number): Float32Array {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = -1 + (2 * i) / (n - 1);
  return o;
}
