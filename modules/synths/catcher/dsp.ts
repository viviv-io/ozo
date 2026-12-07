// nemen's pure maths (code name catcher), shared by the ring worklet (ring.ts), the engine and the tests. No Web Audio.
//
//   RingCore      the always-on look-back: the last N seconds of whatever is plugged in, stereo, overwritten as it
//                 goes, with a peak column every 20 ms for the live wave. Memory only.
//   trimSilence   where a capture really starts and ends (so "catch the last 8 s" doesn't keep 6 s of nothing)
//   measure       the quick measurement every capture gets: length, peak and loudness, pitch, how tonal, how many hits,
//                 and the plain tags made from them
//   randomRegion  the dice: a seeded random region inside a capture
//   varispeedSplit tape speed as semitones and cents (a sampler reading faster plays higher and shorter, like tape)
import { detectPitch, detectSlices, mono, noteName } from '../sampler/dsp';

/** Peak columns per second in the ring's live wave (20 ms each). */
export const COLS_PER_S = 50;

export class RingCore {
  readonly frames: number;
  private readonly l: Float32Array;
  private readonly r: Float32Array;
  private w = 0;
  /** Frames written since the start (or the last clear). */
  written = 0;
  private readonly colFrames: number;
  readonly cols: number;
  private readonly lo: Float32Array;
  private readonly hi: Float32Array;
  private col = 0; private colN = 0; private colLo = 1; private colHi = -1; private colCount = 0;

  constructor(readonly rate: number, readonly seconds: number) {
    this.frames = Math.max(1, Math.round(rate * seconds));
    this.l = new Float32Array(this.frames);
    this.r = new Float32Array(this.frames);
    this.colFrames = Math.max(1, Math.round(rate / COLS_PER_S));
    this.cols = Math.ceil(this.frames / this.colFrames);
    this.lo = new Float32Array(this.cols);
    this.hi = new Float32Array(this.cols);
  }

  /** Frames held now (up to the ring's length). */
  get filled(): number { return Math.min(this.written, this.frames); }

  /** Write `n` frames; `right` may be the same array as `left` (mono). */
  write(left: Float32Array, right: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const a = left[i]!, b = right[i]!;
      this.l[this.w] = a; this.r[this.w] = b;
      this.w = this.w + 1 === this.frames ? 0 : this.w + 1;
      const m = (a + b) * 0.5;
      if (m < this.colLo) this.colLo = m;
      if (m > this.colHi) this.colHi = m;
      if (++this.colN === this.colFrames) {
        this.lo[this.col] = this.colLo; this.hi[this.col] = this.colHi;
        this.col = this.col + 1 === this.cols ? 0 : this.col + 1;
        this.colCount = Math.min(this.cols, this.colCount + 1);
        this.colN = 0; this.colLo = 1; this.colHi = -1;
      }
    }
    this.written += n;
  }

  /** The last `frames` frames (capped at what is held), oldest first, as fresh arrays. */
  snapshot(frames: number): [Float32Array, Float32Array] {
    const n = Math.max(0, Math.min(Math.floor(frames), this.filled));
    const outL = new Float32Array(n), outR = new Float32Array(n);
    let p = this.w - n; if (p < 0) p += this.frames;
    for (let i = 0; i < n; i++) { outL[i] = this.l[p]!; outR[i] = this.r[p]!; p = p + 1 === this.frames ? 0 : p + 1; }
    return [outL, outR];
  }

  /** The live wave's columns, oldest first (maia-ui BufferWave's BufferPeaks). */
  peaks(): { lo: Float32Array; hi: Float32Array; count: number } {
    const n = this.colCount, lo = new Float32Array(n), hi = new Float32Array(n);
    let p = this.col - n; if (p < 0) p += this.cols;
    for (let i = 0; i < n; i++) { lo[i] = this.lo[p]!; hi[i] = this.hi[p]!; p = p + 1 === this.cols ? 0 : p + 1; }
    return { lo, hi, count: n };
  }

  clear(): void {
    this.l.fill(0); this.r.fill(0); this.w = 0; this.written = 0;
    this.col = 0; this.colN = 0; this.colLo = 1; this.colHi = -1; this.colCount = 0;
  }
}

const dbOf = (x: number): number => (x <= 1e-9 ? -180 : 20 * Math.log10(x));

/** Start and end frames of the sound inside a capture: from the first to the last 10 ms block above `thresholdDb`
 *  (relative to full scale), padded by `padMs`. A silent capture gives [0, 0]. */
export function trimSilence(chans: readonly Float32Array[], rate: number, thresholdDb = -50, padMs = 15): [number, number] {
  const m = mono(chans as Float32Array[]);
  const block = Math.max(1, Math.round(rate * 0.01)), th = 10 ** (thresholdDb / 20);
  let first = -1, last = -1;
  for (let b = 0; b * block < m.length; b++) {
    let pk = 0;
    for (let i = b * block; i < Math.min(m.length, (b + 1) * block); i++) { const a = Math.abs(m[i]!); if (a > pk) pk = a; }
    if (pk >= th) { if (first < 0) first = b; last = b; }
  }
  if (first < 0) return [0, 0];
  const pad = Math.round((padMs / 1000) * rate);
  return [Math.max(0, first * block - pad), Math.min(m.length, (last + 1) * block + pad)];
}

/** Cut every channel to [a, b). */
export const cut = (chans: readonly Float32Array[], a: number, b: number): Float32Array[] => chans.map((c) => c.slice(a, b));

export interface Measure {
  seconds: number;
  peakDb: number;
  /** Loudness as gated RMS in dBFS (400 ms blocks above -60 dBFS), a quick stand-in for LUFS. */
  loudDb: number;
  /** A clear pitch, if there is one. */
  pitch: { note: number; hz: number; clarity: number; name: string } | null;
  /** Transients found (lupul's slicer at the default sensitivity), the first slice included. */
  hits: number;
  tags: string[];
}

/** The quick measurement: plain numbers and the tags made from them. Reads at most the first 30 s for pitch. */
export function measure(chans: readonly Float32Array[], rate: number): Measure {
  const m = mono(chans as Float32Array[]);
  const seconds = m.length / rate;
  let pk = 0;
  for (let i = 0; i < m.length; i++) { const a = Math.abs(m[i]!); if (a > pk) pk = a; }
  const block = Math.max(1, Math.round(rate * 0.4));
  let sum = 0, count = 0, all = 0;
  for (let b = 0; b * block < m.length; b++) {
    let s = 0; const end = Math.min(m.length, (b + 1) * block);
    for (let i = b * block; i < end; i++) s += m[i]! * m[i]!;
    const ms = s / Math.max(1, end - b * block);
    all += ms;
    if (ms > 1e-6) { sum += ms; count++; }
  }
  const loudDb = count ? dbOf(Math.sqrt(sum / count)) : dbOf(Math.sqrt(all / Math.max(1, Math.ceil(m.length / block))));
  const det = m.length > rate * 0.05 ? detectPitch(m.subarray(0, Math.min(m.length, rate * 30)), rate) : null;
  const pitch = det && det.clarity >= 0.8 ? { ...det, note: Math.round(det.note), name: noteName(Math.round(det.note)) } : null;
  const hits = m.length > rate * 0.1 ? detectSlices(m, rate, 0.5).length : 1;
  const tags: string[] = [];
  tags.push(seconds < 1 ? 'one-shot' : seconds <= 12 ? 'loop length' : 'long');
  tags.push(pitch ? `tonal · ${pitch.name}` : 'noisy or chordal');
  if (hits >= 4 && seconds >= 1) tags.push(`${hits} hits`);
  tags.push(loudDb > -14 ? 'loud' : loudDb < -36 ? 'quiet' : 'medium');
  if (pk >= 0.999) tags.push('clipped');
  return { seconds, peakDb: dbOf(pk), loudDb, pitch, hits, tags };
}

/** A seeded random source (mulberry32) in 0..1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The dice: a region `minLen`..`maxLen` long (fractions of the capture) somewhere inside it, start <= end. */
export function randomRegion(rand: () => number, minLen = 0.04, maxLen = 0.4): { start: number; end: number } {
  const len = minLen + (maxLen - minLen) * rand();
  const start = (1 - len) * rand();
  return { start: Math.round(start * 1e4) / 1e4, end: Math.round(Math.min(1, start + len) * 1e4) / 1e4 };
}

/** Tape speed (a ratio, 1 = as recorded) as whole semitones plus cents within +/-50. */
export function varispeedSplit(ratio: number): { semis: number; cents: number } {
  const c = 1200 * Math.log2(Math.max(1e-3, ratio));
  const semis = Math.round(c / 100);
  return { semis, cents: Math.round(c - semis * 100) };
}
