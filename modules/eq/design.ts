// beleb's band model and filter design. Pure TypeScript: the worklet, the UI's curve and the tests all call these same
// functions, so the curve on screen is the filter that runs.
//
// Three ways to turn a band into a filter:
//   zero    the audio-EQ-cookbook biquads (bilinear transform; Robert Bristow-Johnson's public formulas). Zero latency.
//           Like every bilinear EQ, bells and shelves narrow ("cramp") as they near Nyquist.
//   analog  zero latency, with the magnitude matched to the analog prototype: poles by impulse invariance, zeros fitted
//           so |H| equals the analog curve at DC, at the band's frequency and at Nyquist (Martin Vicanek, "Matched
//           Second Order Digital Filters", 2016, a public paper; our own code). No cramping near the top.
//   linear  linear phase: an FIR built from the analog magnitude (linear.ts). Adds latency.
//
// Band gains are in dB, frequencies in Hz. A band's design gain is its static gain plus its dynamic gain right now.

export const MAX_BANDS = 16;

export const BAND_TYPES = ['bell', 'lowShelf', 'highShelf', 'lowCut', 'highCut', 'notch', 'bandPass', 'tilt'] as const;
export type BandType = (typeof BAND_TYPES)[number];
export const BAND_LABELS: Record<BandType, string> = {
  bell: 'Bell', lowShelf: 'Low shelf', highShelf: 'High shelf', lowCut: 'Low cut', highCut: 'High cut',
  notch: 'Notch', bandPass: 'Band pass', tilt: 'Tilt',
};
export const SLOPES = [12, 24, 48] as const;
export type Slope = (typeof SLOPES)[number];
export const PLACEMENTS = ['stereo', 'left', 'right', 'mid', 'side'] as const;
export type Placement = (typeof PLACEMENTS)[number];
export const PLACEMENT_LABELS: Record<Placement, string> = { stereo: 'Stereo', left: 'Left', right: 'Right', mid: 'Mid', side: 'Side' };
export const MODES = ['zero', 'analog', 'linear'] as const;
export type PhaseMode = (typeof MODES)[number];
export const MODE_LABELS: Record<PhaseMode, string> = { zero: 'Zero latency', analog: 'Analog match', linear: 'Linear phase' };

/** Band types whose gain means something (so they can be dynamic). */
export const hasGain = (t: BandType): boolean => t === 'bell' || t === 'lowShelf' || t === 'highShelf' || t === 'tilt';
export const hasSlope = (t: BandType): boolean => t === 'lowCut' || t === 'highCut';
export const hasQ = (t: BandType): boolean => t !== 'tilt';

export interface Dynamics {
  on: boolean;
  /** dBFS where the band starts to move. */
  threshold: number;
  /** 1..100 (100 is a brick wall). */
  ratio: number;
  /** The most the band moves, in dB: negative cuts as the band gets loud, positive lifts. */
  range: number;
  /** ms */
  attack: number;
  /** ms */
  release: number;
  /** 'self': the band's own filtered input. 'external': the key input, filtered by the same band. */
  source: 'self' | 'external';
}

export interface Band {
  /** Slot 0..15. */
  id: number;
  on: boolean;
  type: BandType;
  freq: number;
  gain: number;
  q: number;
  slope: Slope;
  place: Placement;
  dyn: Dynamics;
}

export interface BelebState {
  version: 1;
  bands: Band[];
  mode: PhaseMode;
  /** Pink-noise loudness match for the static curve. */
  autoGain: boolean;
  /** Output gain, dB. */
  outDb: number;
}

export const DEFAULT_DYN: Dynamics = { on: false, threshold: -30, ratio: 4, range: -6, attack: 10, release: 120, source: 'self' };

export function defaultQ(t: BandType): number { return t === 'bell' || t === 'notch' || t === 'bandPass' ? 1 : 0.7071; }

export function makeBand(id: number, type: BandType = 'bell', freq = 1000, gain = 0): Band {
  return { id, on: true, type, freq, gain, q: defaultQ(type), slope: 24, place: 'stereo', dyn: { ...DEFAULT_DYN } };
}

export const EMPTY_STATE: BelebState = { version: 1, bands: [], mode: 'zero', autoGain: false, outDb: 0 };

export const LIMITS = {
  freq: [10, 30000] as const, gain: [-30, 30] as const, q: [0.025, 40] as const,
  threshold: [-80, 0] as const, ratio: [1, 100] as const, range: [-30, 30] as const,
  attack: [0.1, 500] as const, release: [5, 5000] as const, outDb: [-36, 36] as const,
};
const clamp = (v: unknown, [lo, hi]: readonly [number, number], d: number): number => {
  const x = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, x));
};
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);

/** Read a band from JSON; anything malformed falls back field by field. */
export function parseBand(raw: unknown, id: number): Band {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const type = pick(r.type, BAND_TYPES, 'bell');
  const d = (r.dyn && typeof r.dyn === 'object' ? r.dyn : {}) as Record<string, unknown>;
  return {
    id, on: r.on !== false, type,
    freq: clamp(r.freq, LIMITS.freq, 1000), gain: clamp(r.gain, LIMITS.gain, 0), q: clamp(r.q, LIMITS.q, defaultQ(type)),
    slope: (SLOPES as readonly number[]).includes(r.slope as number) ? (r.slope as Slope) : 24,
    place: pick(r.place, PLACEMENTS, 'stereo'),
    dyn: {
      on: d.on === true, threshold: clamp(d.threshold, LIMITS.threshold, DEFAULT_DYN.threshold), ratio: clamp(d.ratio, LIMITS.ratio, DEFAULT_DYN.ratio),
      range: clamp(d.range, LIMITS.range, DEFAULT_DYN.range), attack: clamp(d.attack, LIMITS.attack, DEFAULT_DYN.attack),
      release: clamp(d.release, LIMITS.release, DEFAULT_DYN.release), source: d.source === 'external' ? 'external' : 'self',
    },
  };
}

/** Read a whole state from JSON (or text). Never throws; at most 16 bands, ids unique. */
export function parseState(input: unknown): BelebState {
  let raw: unknown = input;
  if (typeof input === 'string') { try { raw = JSON.parse(input); } catch { raw = null; } }
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const used = new Set<number>();
  const bands: Band[] = [];
  for (const b of Array.isArray(r.bands) ? r.bands : []) {
    if (bands.length >= MAX_BANDS) break;
    let id = Number((b as { id?: unknown })?.id);
    if (!Number.isInteger(id) || id < 0 || id >= MAX_BANDS || used.has(id)) { id = 0; while (used.has(id)) id++; }
    used.add(id);
    bands.push(parseBand(b, id));
  }
  return { version: 1, bands, mode: pick(r.mode, MODES, 'zero'), autoGain: r.autoGain === true, outDb: clamp(r.outDb, LIMITS.outDb, 0) };
}

// ---------------------------------------------------------------- sections

/** One second-order (or first-order) analog section, normalised to the band frequency (x = f / f0). */
export type SectionKind = 'lp' | 'hp' | 'bp' | 'notch' | 'peak' | 'lowShelf' | 'highShelf' | 'tilt';
export interface Section { kind: SectionKind; q: number; /** Linear amplitude A = 10^(dB/40) for peak and shelves, 10^(dB/20) for tilt. */ a: number }

/** Butterworth section Qs for a cut of `order` (2, 4 or 8), the most resonant one scaled by q / 0.7071. */
export function cutQs(order: number, q: number): number[] {
  if (order === 2) return [q];
  const qs: number[] = [];
  for (let k = 1; k <= order / 2; k++) qs.push(1 / (2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * order))));
  qs[0] = qs[0]! * (q / Math.SQRT1_2);
  return qs;
}

/** The analog sections a band is made of, for a design gain in dB. */
export function sections(type: BandType, gainDb: number, q: number, slope: Slope): Section[] {
  switch (type) {
    case 'bell': return [{ kind: 'peak', q, a: 10 ** (gainDb / 40) }];
    case 'lowShelf': return [{ kind: 'lowShelf', q, a: 10 ** (gainDb / 40) }];
    case 'highShelf': return [{ kind: 'highShelf', q, a: 10 ** (gainDb / 40) }];
    case 'lowCut': return cutQs(slope / 6, q).map((x) => ({ kind: 'hp' as const, q: x, a: 1 }));
    case 'highCut': return cutQs(slope / 6, q).map((x) => ({ kind: 'lp' as const, q: x, a: 1 }));
    case 'notch': return [{ kind: 'notch', q, a: 1 }];
    case 'bandPass': return [{ kind: 'bp', q, a: 1 }];
    case 'tilt': return [{ kind: 'tilt', q: 0.5, a: 10 ** (gainDb / 20) }];
  }
}

/** |H|^2 of an analog section at x = f / f0. */
export function analogPower(s: Section, x: number): number {
  const x2 = x * x, q2 = s.q * s.q, A = s.a, d = (1 - x2) * (1 - x2);
  switch (s.kind) {
    case 'lp': return 1 / (d + x2 / q2);
    case 'hp': return (x2 * x2) / (d + x2 / q2);
    case 'bp': return (x2 / q2) / (d + x2 / q2);
    case 'notch': return d / (d + x2 / q2);
    case 'peak': return (d + (A * A * x2) / q2) / (d + x2 / (A * A * q2));
    case 'lowShelf': return (A * A * ((A - x2) ** 2 + (A * x2) / q2)) / ((1 - A * x2) ** 2 + (A * x2) / q2);
    case 'highShelf': return (A * A * ((1 - A * x2) ** 2 + (A * x2) / q2)) / ((A - x2) ** 2 + (A * x2) / q2);
    case 'tilt': return (A * x2 + 1) / (x2 + A);
  }
}

/** The band's analog magnitude (linear amplitude) at `hz`. The linear-phase path builds its FIR from this. */
export function analogMagnitude(type: BandType, freq: number, gainDb: number, q: number, slope: Slope, hz: number): number {
  const x = hz / freq;
  let p = 1;
  for (const s of sections(type, gainDb, q, slope)) p *= analogPower(s, x);
  return Math.sqrt(p);
}

// ---------------------------------------------------------------- digital design

/**
 * Biquad coefficients for one section, written as [b0, b1, b2, a1, a2] (a0 = 1) at `out[o..o+4]`.
 * `w0` is the band frequency in radians per sample.
 */
export function designSection(s: Section, w0: number, mode: 'zero' | 'analog', out: Float64Array, o: number): void {
  if (s.kind === 'tilt') return tiltCoefs(s.a, w0, out, o);
  if (mode === 'analog') { if (matched(s, w0, out, o)) return; }
  cookbook(s, w0, out, o);
}

/** Robert Bristow-Johnson's audio-EQ-cookbook formulas (bilinear transform, prewarped at w0). */
function cookbook(s: Section, w0: number, out: Float64Array, o: number): void {
  const w = Math.min(w0, Math.PI * 0.9995);
  const cs = Math.cos(w), sn = Math.sin(w), A = s.a, al = sn / (2 * s.q);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (s.kind) {
    case 'lp': b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'hp': b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'bp': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'notch': b0 = 1; b1 = -2 * cs; b2 = 1; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
    case 'lowShelf': case 'highShelf': {
      const k = 2 * Math.sqrt(A) * al, ap = A + 1, am = A - 1;
      if (s.kind === 'lowShelf') {
        b0 = A * (ap - am * cs + k); b1 = 2 * A * (am - ap * cs); b2 = A * (ap - am * cs - k);
        a0 = ap + am * cs + k; a1 = -2 * (am + ap * cs); a2 = ap + am * cs - k;
      } else {
        b0 = A * (ap + am * cs + k); b1 = -2 * A * (am + ap * cs); b2 = A * (ap + am * cs - k);
        a0 = ap - am * cs + k; a1 = 2 * (am - ap * cs); a2 = ap - am * cs - k;
      }
      break;
    }
    default: break;
  }
  out[o] = b0 / a0; out[o + 1] = b1 / a0; out[o + 2] = b2 / a0; out[o + 3] = a1 / a0; out[o + 4] = a2 / a0;
}

/** First-order tilt (bilinear, prewarped at w0): -g/2 dB at DC, +g/2 dB at the top, 0 dB at w0. a = 10^(g/20). */
function tiltCoefs(a: number, w0: number, out: Float64Array, o: number): void {
  const K = Math.tan(Math.min(w0, Math.PI * 0.999) / 2), r = Math.sqrt(a);
  const a0 = 1 + r * K;
  out[o] = (r + K) / a0; out[o + 1] = (K - r) / a0; out[o + 2] = 0; out[o + 3] = (r * K - 1) / a0; out[o + 4] = 0;
}

/**
 * Magnitude-matched design (Vicanek 2016). Poles from the analog poles by impulse invariance; the numerator's
 * |B|^2 = B0 phi0 + B1 phi1 + B2 phi2 is solved so |H| equals the analog |H| at DC, Nyquist and a third frequency
 * (the band's own, or 0.8 pi for bands near the top), then factored back into b0, b1, b2. Returns false when the fit
 * can't be factored (the caller falls back to the cookbook).
 */
function matched(s: Section, w0: number, out: Float64Array, o: number): boolean {
  // Analog pole frequency and Q.
  let wp = w0, qp = s.q;
  if (s.kind === 'peak') qp = s.q * s.a;
  else if (s.kind === 'lowShelf') wp = w0 / Math.sqrt(s.a);
  else if (s.kind === 'highShelf') wp = w0 * Math.sqrt(s.a);
  wp = Math.min(wp, Math.PI * 0.98);
  const z = 1 / (2 * qp);
  const e = Math.exp(-z * wp);
  const a1 = z <= 1 ? -2 * e * Math.cos(Math.sqrt(1 - z * z) * wp) : -2 * e * Math.cosh(Math.sqrt(z * z - 1) * wp);
  const a2 = e * e;
  const A0 = (1 + a1 + a2) ** 2, A1 = (1 - a1 + a2) ** 2, A2 = -4 * a2;
  const den = (w: number) => { const p1 = Math.sin(w / 2) ** 2, p0 = 1 - p1; return A0 * p0 + A1 * p1 + A2 * 4 * p0 * p1; };
  const target = (w: number) => analogPower(s, w / w0);
  const B0 = target(0) * A0;
  const B1 = target(Math.PI) * A1;
  const wm = Math.min(w0, Math.PI * 0.8);
  const p1 = Math.sin(wm / 2) ** 2, p0 = 1 - p1, p2 = 4 * p0 * p1;
  const B2 = (target(wm) * den(wm) - B0 * p0 - B1 * p1) / p2;
  const sb0 = Math.sqrt(Math.max(0, B0)), sb1 = Math.sqrt(Math.max(0, B1));
  const W = 0.5 * (sb0 + sb1);
  const disc = W * W + B2;
  if (!(disc >= 0) || !Number.isFinite(disc)) return false;
  const b0 = 0.5 * (W + Math.sqrt(disc));
  if (!(b0 > 1e-12)) return false;
  const b1 = 0.5 * (sb0 - sb1), b2 = -B2 / (4 * b0);
  if (![b0, b1, b2, a1, a2].every(Number.isFinite)) return false;
  out[o] = b0; out[o + 1] = b1; out[o + 2] = b2; out[o + 3] = a1; out[o + 4] = a2;
  return true;
}

/** Up to four sections per band (a 48 dB/oct cut). */
export const MAX_SECTIONS = 4;

/**
 * A band's digital sections for a design gain: writes 5 coefficients per section into `out` and returns how many.
 * Frequencies at or above Nyquist are held just under it.
 */
export function designBand(b: Pick<Band, 'type' | 'freq' | 'q' | 'slope'>, gainDb: number, sr: number, mode: 'zero' | 'analog', out: Float64Array): number {
  const w0 = (2 * Math.PI * Math.min(b.freq, sr * 0.4999)) / sr;
  const secs = sections(b.type, gainDb, b.q, b.slope);
  for (let i = 0; i < secs.length; i++) designSection(secs[i]!, w0, mode, out, i * 5);
  return secs.length;
}

/** |H(e^jw)| of `count` biquad sections in `c` at `hz`. */
export function digitalMagnitude(c: Float64Array, count: number, hz: number, sr: number): number {
  const w = (2 * Math.PI * hz) / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  let m = 1;
  for (let i = 0; i < count; i++) {
    const o = i * 5;
    const br = c[o]! + c[o + 1]! * c1 + c[o + 2]! * c2, bi = -(c[o + 1]! * s1 + c[o + 2]! * s2);
    const ar = 1 + c[o + 3]! * c1 + c[o + 4]! * c2, ai = -(c[o + 3]! * s1 + c[o + 4]! * s2);
    m *= Math.sqrt((br * br + bi * bi) / (ar * ar + ai * ai));
  }
  return m;
}

/** A band's magnitude at `hz` in the given mode (linear uses the analog curve). */
export function bandMagnitude(b: Pick<Band, 'type' | 'freq' | 'q' | 'slope'>, gainDb: number, hz: number, sr: number, mode: PhaseMode, scratch = new Float64Array(MAX_SECTIONS * 5)): number {
  if (mode === 'linear') return analogMagnitude(b.type, b.freq, gainDb, b.q, b.slope, Math.min(hz, sr / 2));
  const n = designBand(b, gainDb, sr, mode, scratch);
  return digitalMagnitude(scratch, n, hz, sr);
}

// ---------------------------------------------------------------- curves for the UI and auto-gain

/** `count` log-spaced frequencies from lo to hi. */
export function logFreqs(count: number, lo = 20, hi = 20000): Float64Array {
  const f = new Float64Array(count);
  for (let i = 0; i < count; i++) f[i] = lo * (hi / lo) ** (i / (count - 1));
  return f;
}

/** Which channels a placement touches: [left, right, mid, side] power weights for a rough per-channel sum. */
const CH: Record<Placement, readonly [number, number]> = { stereo: [1, 1], left: [1, 0], right: [0, 1], mid: [1, 1], side: [1, 1] };

/**
 * The whole EQ's curve in dB at `freqs` for each of left/right (and the stereo average), with per-band design gains
 * (`extra[id]` adds a dynamic gain). Mid and side bands count at half power on both sides (mid and side each carry
 * about half a typical mix), which is what the curve and auto-gain show.
 */
export function totalCurve(state: BelebState, freqs: ArrayLike<number>, sr: number, extra?: ArrayLike<number>): { l: Float64Array; r: Float64Array; avg: Float64Array } {
  const n = freqs.length;
  const pl = new Float64Array(n).fill(1), pr = new Float64Array(n).fill(1);
  const scratch = new Float64Array(MAX_SECTIONS * 5);
  for (const b of state.bands) {
    if (!b.on) continue;
    const g = b.gain + (extra?.[b.id] ?? 0);
    const [wl, wr] = CH[b.place];
    const half = b.place === 'mid' || b.place === 'side';
    for (let i = 0; i < n; i++) {
      const m = bandMagnitude(b, g, freqs[i]!, sr, state.mode, scratch);
      let p = m * m;
      if (half) p = 0.5 + 0.5 * p;
      if (wl) pl[i] = pl[i]! * p;
      if (wr) pr[i] = pr[i]! * p;
    }
  }
  const l = new Float64Array(n), r = new Float64Array(n), avg = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = 10 * Math.log10(Math.max(1e-30, pl[i]!)); r[i] = 10 * Math.log10(Math.max(1e-30, pr[i]!));
    avg[i] = 10 * Math.log10(Math.max(1e-30, (pl[i]! + pr[i]!) / 2));
  }
  return { l, r, avg };
}

const AG_FREQS = logFreqs(96, 20, 20000);

/**
 * Auto-gain: the output trim (dB) that keeps pink noise at the same loudness through the static curve. Pink noise has
 * equal power per octave, so the power gain is the mean of |H|^2 over log-spaced frequencies, with a gentle weight
 * that counts 200 Hz to 6 kHz fully and fades below 60 Hz and above 14 kHz (a rough stand-in for how loud we hear).
 * Clamped to +-24 dB.
 */
export function autoGainDb(state: BelebState, sr: number): number {
  const { avg } = totalCurve(state, AG_FREQS, sr);
  let num = 0, den = 0;
  for (let i = 0; i < AG_FREQS.length; i++) {
    const f = AG_FREQS[i]!;
    const w = f < 60 ? 0.25 : f < 200 ? 0.6 : f <= 6000 ? 1 : f <= 14000 ? 0.6 : 0.25;
    num += w * 10 ** (avg[i]! / 10); den += w;
  }
  const db = -10 * Math.log10(num / den);
  return Math.max(-24, Math.min(24, Number.isFinite(db) ? db : 0));
}

// ---------------------------------------------------------------- dynamics

/**
 * The gain computer: how far a band moves (dB) for a detected level (dBFS). Above the threshold the band moves by
 * (level - threshold) x (1 - 1/ratio), in the direction of `range`, never further than |range|. A 6 dB soft knee.
 */
export function dynamicGain(levelDb: number, d: Pick<Dynamics, 'threshold' | 'ratio' | 'range'>): number {
  const over = levelDb - d.threshold, knee = 6;
  let x: number;
  if (over <= -knee / 2) x = 0;
  else if (over >= knee / 2) x = over;
  else x = (over + knee / 2) ** 2 / (2 * knee);
  const amount = Math.min(Math.abs(d.range), x * (1 - 1 / Math.max(1, d.ratio)));
  if (amount === 0) return 0;
  return d.range < 0 ? -amount : amount;
}

/** Which detector filter a band type listens through. */
export function detectorSection(t: BandType, q: number): Section {
  if (t === 'lowShelf') return { kind: 'lp', q: 0.7071, a: 1 };
  if (t === 'highShelf') return { kind: 'hp', q: 0.7071, a: 1 };
  if (t === 'tilt') return { kind: 'bp', q: 0.3, a: 1 };
  return { kind: 'bp', q: Math.max(0.3, q), a: 1 };
}
