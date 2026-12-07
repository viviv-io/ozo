// Test helpers for the WebAssembly engines: load a .wasm from disk, render a core quantum by quantum (with optional
// CV inputs), estimate pitch by autocorrelation, and time the render for CPU figures.
import { readFileSync } from 'node:fs';

export function wasmModule(url: URL): WebAssembly.Module {
  return new WebAssembly.Module(readFileSync(url));
}

export interface Renderable {
  readonly Q: number;
  loadCv(inputs: Float32Array[][] | null): void;
}

/**
 * Renders `seconds` of a core. `step(q, frame)` runs before each quantum (notes, params); `cv(q)` gives that
 * quantum's inputs (inputs[port][channel]). `draw(outs, q)` renders one quantum into the given arrays.
 */
export function renderQuanta(
  core: Renderable, sr: number, seconds: number, draw: (outs: Float32Array[]) => void, outCount: number,
  step?: (q: number, frame: number) => void, cv?: (q: number) => Float32Array[][] | null,
): Float32Array[] {
  const Q = core.Q;
  const n = Math.ceil((seconds * sr) / Q);
  const bufs = Array.from({ length: outCount }, () => new Float32Array(n * Q));
  const tmp = Array.from({ length: outCount }, () => new Float32Array(Q));
  for (let q = 0; q < n; q++) {
    step?.(q, q * Q);
    core.loadCv(cv ? cv(q) : null);
    draw(tmp);
    for (let k = 0; k < outCount; k++) bufs[k]!.set(tmp[k]!, q * Q);
  }
  return bufs;
}

/** Fundamental by normalised autocorrelation over [from, from+len), with parabolic interpolation; 0 if unclear. */
export function pitchHz(buf: Float32Array, sr: number, from: number, len: number, minHz = 25, maxHz = 5000): number {
  const x = buf.subarray(from, from + len);
  const maxLag = Math.min(Math.floor(sr / minHz), Math.floor(len / 2));
  const minLag = Math.max(2, Math.floor(sr / maxHz));
  const r = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i + lag < x.length; i++) { s += x[i]! * x[i + lag]!; e1 += x[i]! * x[i]!; e2 += x[i + lag]! * x[i + lag]!; }
    r[lag] = s / Math.sqrt(e1 * e2 + 1e-20);
  }
  // The first lag whose correlation is within 5% of the best: the period, not a multiple of it.
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) best = Math.max(best, r[lag]!);
  if (best < 0.5) return 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag]! >= 0.95 * best && r[lag]! >= r[lag - 1]! && r[lag]! >= r[lag + 1]!) {
      const a = r[lag - 1]!, b = r[lag]!, c = r[lag + 1]!;
      const d = a - 2 * b + c;
      const off = d === 0 ? 0 : (0.5 * (a - c)) / d;
      return sr / (lag + off);
    }
  }
  return 0;
}

export const cents = (hz: number, want: number) => 1200 * Math.log2(hz / want);
export const midiHz = (n: number) => 440 * 2 ** ((n - 69) / 12);
