// The 4D paths: where a layer sits around the listener over time (the fourth dimension is time). A position on any path
// is a fixed mix of six phase-locked sine oscillators (sin and cos at the cycle rate, twice it and half it), so the
// audio graph drives a PannerNode with plain OscillatorNodes and gains (no timers on the main thread), and the same
// coefficients give the orbit view and the tests the same positions. Owner, 6 Dec 2026: "like 4d dimensional audio".
//
// Coordinates are Web Audio's: x right, y up, z towards the back (the listener faces -z). Metres.

/** The oscillators, in order: sin θ, cos θ, sin 2θ, cos 2θ, sin θ/2, cos θ/2. */
export const BASIS = 6;
export type Coeffs = [c: number, k: number[]];
export interface PathCoeffs { x: Coeffs; y: Coeffs; z: Coeffs; /** distance from the head, fitted (Doppler, air) */ d: Coeffs }

const basisAt = (t: number): number[] => [Math.sin(t), Math.cos(t), Math.sin(2 * t), Math.cos(2 * t), Math.sin(t / 2), Math.cos(t / 2)];
export const evalCoeffs = ([c, k]: Coeffs, theta: number): number => basisAt(theta).reduce((s, b, i) => s + b * (k[i] ?? 0), c);

/** Shift a set of coefficients by a phase φ (so sin θ becomes sin(θ+φ), and so on), using only the same oscillators. */
function shift([c, k]: Coeffs, phi: number): Coeffs {
  const out = [0, 0, 0, 0, 0, 0];
  const pairs: [number, number, number][] = [[0, 1, 1], [2, 3, 2], [4, 5, 0.5]];
  for (const [si, ci, m] of pairs) {
    const a = k[si] ?? 0, b = k[ci] ?? 0, cp = Math.cos(phi * m), sp = Math.sin(phi * m);
    // a sin(mθ+mφ) + b cos(mθ+mφ) = (a cp - b sp) sin mθ + (a sp + b cp) cos mθ
    out[si] = a * cp - b * sp;
    out[ci] = a * sp + b * cp;
  }
  return [c, out];
}

/**
 * A path's position coefficients. `path` (PATHS): 0 orbit, 1 figure-8 crossing in front, 2 tilted orbit (rises on
 * the right, dips on the left), 3 trade places (an orbit; the stage runs left and right half a turn apart). `radius`
 * in metres, `phase` in radians (each layer and each side gets its own).
 */
export function pathCoeffs(path: number, radius: number, phase: number, height = 0.6): PathCoeffs {
  const r = radius, z0: number[] = [0, 0, 0, 0, 0, 0];
  let x: Coeffs, y: Coeffs, z: Coeffs;
  if (path === 1) {
    x = [0, [r, 0, 0, 0, 0, 0]];
    z = [0, [0, 0, 0, -0.6 * r, 0, 0]];
    y = [0, [0, 0, height * 0.5, 0, 0, 0]];
  } else if (path === 2) {
    x = [0, [r, 0, 0, 0, 0, 0]];
    z = [0, [0, -r, 0, 0, 0, 0]];
    y = [0, [height, 0, 0, 0, 0, 0]];
  } else {
    x = [0, [r, 0, 0, 0, 0, 0]];
    z = [0, [0, -r, 0, 0, 0, 0]];
    y = [0, [...z0.slice(0, 4), height * 0.4, 0]];
  }
  x = shift(x, phase); y = shift(y, phase); z = shift(z, phase);
  return { x, y, z, d: fitDistance(x, y, z) };
}

/** Least-squares fit of the distance from the head onto the basis, sampled round two full cycles (the half-rate
 *  oscillators repeat every two). Exact enough for Doppler and air damping. */
export function fitDistance(x: Coeffs, y: Coeffs, z: Coeffs): Coeffs {
  const N = 256, k = [0, 0, 0, 0, 0, 0];
  let mean = 0;
  const ds: number[] = [], ts: number[] = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 4;
    const d = Math.hypot(evalCoeffs(x, t), evalCoeffs(y, t), evalCoeffs(z, t));
    ds.push(d); ts.push(t); mean += d / N;
  }
  // The basis is orthogonal over 4π, each with mean square 1/2: a projection is the fit.
  for (let i = 0; i < N; i++) { const b = basisAt(ts[i]!); for (let j = 0; j < BASIS; j++) k[j]! += (2 / N) * (ds[i]! - mean) * b[j]!; }
  return [mean, k];
}

export interface Point3 { x: number; y: number; z: number }
export const positionAt = (c: PathCoeffs, theta: number): Point3 => ({ x: evalCoeffs(c.x, theta), y: evalCoeffs(c.y, theta), z: evalCoeffs(c.z, theta) });

/** The cycle's angle at AudioContext time `t`, for a path that started at `t0` with `bars` 4/4 bars per turn. */
export function thetaAt(t: number, t0: number, bpm: number, bars: number): number {
  return ((t - t0) * (bpm / 60) / (bars * 4)) * Math.PI * 2;
}

/** The radial speed (m/s) at θ, from the fitted distance, for the Doppler shift (a ratio, 1 = none). */
export function dopplerRatio(c: PathCoeffs, theta: number, omega: number, scale = 1, sound = 343): number {
  const eps = 1e-3;
  const v = ((evalCoeffs(c.d, theta + eps) - evalCoeffs(c.d, theta - eps)) / (2 * eps)) * omega * scale;
  return sound / (sound + v);
}
