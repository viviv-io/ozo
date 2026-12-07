// The sampler's maths, plain TypeScript with no audio nodes, so every part is tested: playback ratios, the mip levels
// that keep pitched-up notes clean, key and velocity zones, root-note detection and transient slicing.

/** Frequency ratio for a shift in semitones. */
export const semitoneRatio = (st: number): number => 2 ** (st / 12);

/**
 * Level-0 source frames to step per output frame: the key's distance from the root, plus the pitch and fine shift,
 * times the sample's own rate over the output's (so a 48 kHz file plays in tune at 44.1 kHz).
 */
export function playbackRate(o: { note: number; root: number; semis?: number; cents?: number; srcRate: number; outRate: number; track?: boolean }): number {
  const keys = o.track === false ? 0 : o.note - o.root;
  return (o.srcRate / o.outRate) * semitoneRatio(keys + (o.semis ?? 0) + (o.cents ?? 0) / 100);
}

// ---- mip levels ----------------------------------------------------------------------------------------------

/** Windowed-sinc low-pass taps (Blackman), cutoff in cycles per sample (0..0.5). */
export function lowpassTaps(cutoff: number, taps = 63): Float32Array {
  const h = new Float32Array(taps), m = (taps - 1) / 2;
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const x = i - m;
    const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    h[i] = sinc * w; sum += h[i]!;
  }
  for (let i = 0; i < taps; i++) h[i]! /= sum;
  return h;
}

const HALF = lowpassTaps(0.225);

/** Low-pass to just under the new Nyquist, then keep every second frame. */
export function decimate2(x: Float32Array, taps: Float32Array = HALF): Float32Array {
  const out = new Float32Array(Math.ceil(x.length / 2)), m = (taps.length - 1) >> 1, n = x.length;
  for (let o = 0; o < out.length; o++) {
    const c = o * 2;
    let acc = 0;
    for (let k = 0; k < taps.length; k++) {
      const i = c + k - m;
      if (i >= 0 && i < n) acc += x[i]! * taps[k]!;
    }
    out[o] = acc;
  }
  return out;
}

/** Level 0 is the sample; each next level is half the rate. Four levels cover +24 st even for a 96 kHz file. */
export function buildMips(x: Float32Array, levels = 4): Float32Array[] {
  const out = [x];
  for (let l = 1; l < levels && out[l - 1]!.length > 64; l++) out.push(decimate2(out[l - 1]!));
  return out;
}

// ---- zones -----------------------------------------------------------------------------------------------------

/** One sound across a key range and a velocity range (0..1). Two zones on the same keys make a velocity pair. */
export interface Zone {
  /** The sound's id: a vt id, or an stg id when staged items are included. */
  sound: string;
  lo: number;
  hi: number;
  root: number;
  velLo: number;
  velHi: number;
}

/** The zone a key and velocity play: the first that holds both (velocities are 0..1). */
export function findZone(zones: readonly Zone[], note: number, velocity: number): Zone | null {
  return zones.find((z) => note >= z.lo && note <= z.hi && velocity >= z.velLo && velocity <= z.velHi) ?? null;
}

/** Spreads sounds across the keyboard by their roots: each zone reaches halfway to its neighbours' roots. */
export function autoMap(sounds: readonly { sound: string; root: number }[]): Zone[] {
  const s = [...sounds].sort((a, b) => a.root - b.root);
  return s.map((x, i) => ({
    sound: x.sound, root: x.root, velLo: 0, velHi: 1,
    lo: i === 0 ? 0 : Math.floor((s[i - 1]!.root + x.root) / 2) + 1,
    hi: i === s.length - 1 ? 127 : Math.floor((x.root + s[i + 1]!.root) / 2),
  }));
}

/** A soft and a hard sound on the same keys, split at `split` (0..1): soft below, hard from there up. */
export function velocityPair(base: Omit<Zone, 'sound' | 'velLo' | 'velHi'>, soft: string, hard: string, split = 0.6): Zone[] {
  const s = Math.min(0.99, Math.max(0.01, split));
  return [{ ...base, sound: soft, velLo: 0, velHi: s - 1e-6 }, { ...base, sound: hard, velLo: s, velHi: 1 }];
}

// ---- notes -----------------------------------------------------------------------------------------------------

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** 'C3', 'F#2', 'Bb4', 'c#-1' to a MIDI note (C3 = 48, A4 = 69); null if it isn't one. */
export function noteFromName(s: string): number | null {
  const m = /^\s*([a-g])([#b♯♭]?)(-?\d+)\s*$/i.exec(s);
  if (!m) return null;
  const pc = PC[m[1]!.toLowerCase()]! + (m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0);
  const n = (Number(m[3]) + 1) * 12 + pc;
  return n >= 0 && n <= 127 ? n : null;
}

/** A key such as 'F#m', 'Am', 'C', 'Ebmin' or 'G major' to its tonic in `octave` (3: C3 = 48); null if it isn't one. */
export function tonicFromKey(s: string, octave = 3): number | null {
  const m = /^\s*([a-g])([#b♯♭]?)\s*(m|min|minor|maj|major|M)?\s*$/i.exec(s);
  if (!m) return null;
  const pc = PC[m[1]!.toLowerCase()]! + (m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0);
  return (octave + 1) * 12 + pc;
}

export const noteName = (n: number): string => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;

// ---- root detection -------------------------------------------------------------------------------------------

/** Mono mix of up to two channels. */
export function mono(chans: readonly Float32Array[]): Float32Array {
  if (chans.length === 1) return chans[0]!;
  const n = chans[0]!.length, out = new Float32Array(n);
  for (const c of chans) for (let i = 0; i < n; i++) out[i]! += c[i]! / chans.length;
  return out;
}

/**
 * A simple YIN pitch estimate on the loudest steady stretch after the attack. Returns the MIDI note (fractional) and
 * a clarity 0..1 (1 - the dip of the cumulative-mean difference); null when nothing pitched is found.
 */
export function detectPitch(x: Float32Array, rate: number, lowHz = 30, highHz = 2000): { note: number; hz: number; clarity: number } | null {
  const W = Math.min(4096, 1 << Math.floor(Math.log2(Math.max(256, Math.floor(rate * 0.09)))));
  const maxLag = Math.min(Math.floor(rate / lowHz), W - 1), minLag = Math.max(2, Math.floor(rate / highHz));
  if (x.length < W + maxLag + 1) return null;
  // The loudest window after the first 40 ms (skip the attack), stepping by half a window.
  const skip = Math.min(Math.floor(rate * 0.04), x.length - W - maxLag - 1);
  let best = skip, bestE = -1;
  for (let s = skip; s + W + maxLag < x.length; s += W >> 1) {
    let e = 0;
    for (let i = 0; i < W; i += 4) e += x[s + i]! * x[s + i]!;
    if (e > bestE) { bestE = e; best = s; }
  }
  if (bestE <= 1e-9) return null;
  const d = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < W; i++) { const v = x[best + i]! - x[best + i + lag]!; sum += v * v; }
    d[lag] = sum;
  }
  // Cumulative mean normalised difference; the first dip under the threshold (else the deepest).
  const cm = new Float32Array(maxLag + 1); cm[0] = 1;
  let run = 0;
  for (let lag = 1; lag <= maxLag; lag++) { run += d[lag]!; cm[lag] = run > 0 ? (d[lag]! * lag) / run : 1; }
  let tau = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (cm[lag]! < 0.15) { while (lag + 1 <= maxLag && cm[lag + 1]! < cm[lag]!) lag++; tau = lag; break; }
  }
  if (tau < 0) { let m = Infinity; for (let lag = minLag; lag <= maxLag; lag++) if (cm[lag]! < m) { m = cm[lag]!; tau = lag; } }
  const clarity = 1 - Math.min(1, cm[tau]!);
  if (clarity < 0.5) return null;
  // Parabolic interpolation around the dip.
  const a = cm[tau - 1] ?? cm[tau]!, b = cm[tau]!, c = cm[tau + 1] ?? cm[tau]!;
  const den = a - 2 * b + c;
  const t = tau + (den !== 0 ? (0.5 * (a - c)) / den : 0);
  const hz = rate / t;
  return { hz, note: 69 + 12 * Math.log2(hz / 440), clarity };
}

/**
 * The root a sound plays at: the catalog's note (e.g. 'C2') when it names one, else a detected pitch when it is
 * clear, else the catalog key's tonic in octave 3, else C3. `from` says which, so the page can show it; a root set by
 * hand overrides all of these.
 */
export function chooseRoot(catalogKey: string, detected: { note: number; clarity: number } | null): { root: number; from: 'catalog' | 'detected' | 'key' | 'default' } {
  const named = noteFromName(catalogKey);
  if (named !== null) return { root: named, from: 'catalog' };
  if (detected && detected.clarity >= 0.8) return { root: Math.round(detected.note), from: 'detected' };
  const tonic = tonicFromKey(catalogKey);
  if (tonic !== null) return { root: tonic, from: 'key' };
  return { root: 48, from: 'default' };
}

// ---- slices ----------------------------------------------------------------------------------------------------

/**
 * Transient positions (frames) in a loop, always starting at 0. A high-passed energy envelope in dB (frames of
 * `win`, hop `hop`); an onset is a rise above the local average by more than a threshold that falls as `sensitivity`
 * (0..1) rises, at least `minGap` seconds after the last. Each onset is moved back to where the rise begins.
 */
export function detectSlices(x: Float32Array, rate: number, sensitivity = 0.5, minGap = 0.06): number[] {
  const hop = 256, win = 512;
  const frames = Math.max(0, Math.floor((x.length - win) / hop) + 1);
  if (frames < 3) return [0];
  const db = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const s = f * hop;
    for (let i = 1; i < win; i++) { const v = x[s + i]! - x[s + i - 1]!; e += v * v; }
    db[f] = 10 * Math.log10(e / win + 1e-12);
  }
  const rise = new Float32Array(frames);
  for (let f = 1; f < frames; f++) rise[f] = Math.max(0, db[f]! - db[f - 1]!);
  const thresh = 3 + (1 - Math.min(1, Math.max(0, sensitivity))) * 15; // dB: 18 at 0, 3 at 1
  const gap = Math.max(1, Math.round((minGap * rate) / hop));
  const floorDb = Math.max(...db) - 60;
  const out = [0];
  let last = -gap;
  for (let f = 1; f < frames - 1; f++) {
    if (rise[f]! < thresh || rise[f]! < rise[f - 1]! || rise[f]! < rise[f + 1]! || db[f]! < floorDb) continue;
    if (f - last < gap) continue;
    // Back to the first frame of this rise.
    let g = f;
    while (g > 1 && rise[g - 1]! > 0.5) g--;
    // Then to the sample: the first one in that stretch above a third of its peak, less a few frames of lead-in.
    const a = Math.max(0, (g - 1) * hop), b = Math.min(x.length, g * hop + win + hop);
    let peak = 0;
    for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(x[i]!));
    let at = a;
    while (at < b - 1 && Math.abs(x[at]!) < peak / 3) at++;
    const pos = Math.max(0, Math.min(x.length - 1, at - 16));
    if (pos - out[out.length - 1]! < minGap * rate * 0.5) { last = f; continue; }
    out.push(pos);
    last = f;
  }
  return out;
}

/** Slice i of a loop as [start, end) frames. */
export function sliceBounds(points: readonly number[], i: number, length: number): [number, number] | null {
  if (i < 0 || i >= points.length) return null;
  return [points[i]!, i + 1 < points.length ? points[i + 1]! : length];
}
