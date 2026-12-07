// folof's signals: one frame of everything a shader can react to, from the ozo bus (audio analysis), the transport
// (beat and bar phase) and the event bus (notes, parameter locks, the sequencer's motion lane, punch-in moves).
// Any param can be mapped to any signal with an amount, smoothing, a curve and a range (SignalMap).
//
// Comfort and safety rules live here, so every surface gets them:
//   - Nothing flashes more than 3 times a second: hit signals (onset, kick, note) pass a FlashGuard that lets a new
//     rise through only 1/3 s after the last one, with a short attack so no frame jumps from dark to bright.
//   - Every preset has a strength (0..1) that scales all reactions; No flashing halves the hits; Reduce Motion
//     smooths everything more.
// Pure maths only (no Web Audio), so the tests, the offline renderer and the page share it.

export const SIGNALS = [
  { id: 'rms', name: 'Level', line: 'Overall loudness' },
  { id: 'low', name: 'Low end', line: 'Bass and kick band (20 to 250 Hz)' },
  { id: 'mid', name: 'Mids', line: '250 Hz to 4 kHz' },
  { id: 'high', name: 'Highs', line: 'Above 4 kHz: hats, air, shimmer' },
  { id: 'onset', name: 'Onset', line: 'Any new hit (flash-guarded)' },
  { id: 'kick', name: 'Kick', line: 'A low-end hit (flash-guarded)' },
  { id: 'beat', name: 'Beat phase', line: '0 to 1 through each beat, from the transport' },
  { id: 'bar', name: 'Bar phase', line: '0 to 1 through each bar' },
  { id: 'centroid', name: 'Brightness', line: 'Spectral centroid: dark to bright sound' },
  { id: 'note', name: 'Note', line: 'Note-on envelope from the sequencer lanes (flash-guarded)' },
  { id: 'pitch', name: 'Pitch', line: 'The last note\'s pitch' },
  { id: 'vel', name: 'Velocity', line: 'The last note\'s velocity' },
  { id: 'motion', name: 'Motion lane', line: 'The sequencer motion lane\'s intensity' },
  { id: 'punch', name: 'Punch-in', line: 'A stutter or tape move in progress' },
  { id: 'section', name: 'Section', line: 'Which section of the song (steps up at each change)' },
] as const;

export type SignalId = (typeof SIGNALS)[number]['id'];

export interface SignalFrame {
  rms: number; low: number; mid: number; high: number; onset: number; kick: number;
  beat: number; bar: number; centroid: number;
  note: number; pitch: number; vel: number; motion: number; punch: number; section: number;
  /** 32 log bands 0..1. */
  spectrum: Float32Array;
  /** 256 waveform samples, -1..1. */
  wave: Float32Array;
  /** Beats per minute in force (transport, sequence or estimate), or null. */
  bpm: number | null;
  /** Motion-lane scene, colour and shape picks (the last event of each), or null. */
  scene: number | null; colour: number | null; shape: number | null;
  /** Punch-in kind in progress ('stutter', 'tapestop', ...), or null. */
  punchKind: string | null;
  /** Stutter rate in Hz while a stutter runs (visual stutters with it), else 0. */
  stutterHz: number;
}

export const silentFrame = (): SignalFrame => ({
  rms: 0, low: 0, mid: 0, high: 0, onset: 0, kick: 0, beat: 0, bar: 0, centroid: 0,
  note: 0, pitch: 0, vel: 0, motion: 0, punch: 0, section: 0,
  spectrum: new Float32Array(32), wave: new Float32Array(256), bpm: null, scene: null, colour: null, shape: null, punchKind: null, stutterHz: 0,
});

export type Curve = 'linear' | 'ease' | 'exp' | 'log' | 'step';

export interface SignalMap {
  /** The param this drives (on the node that holds the map). */
  param: string;
  source: SignalId;
  /** How far the signal moves the param, as a fraction of the param's range; negative pushes down. */
  amount: number;
  /** Smoothing time in seconds (0 = none). */
  smooth?: number;
  curve?: Curve;
  /** The part of the signal's 0..1 range that matters: below lo reads 0, above hi reads 1. */
  lo?: number;
  hi?: number;
}

export function shape(v: number, curve: Curve = 'linear'): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  switch (curve) {
    case 'ease': return x * x * (3 - 2 * x);
    case 'exp': return x * x;
    case 'log': return Math.sqrt(x);
    case 'step': return x >= 0.5 ? 1 : 0;
    default: return x;
  }
}

/** The signal value after range and curve, 0..1. */
export function mapValue(m: SignalMap, raw: number): number {
  const lo = m.lo ?? 0, hi = m.hi ?? 1;
  const x = hi > lo ? (raw - lo) / (hi - lo) : raw >= hi ? 1 : 0;
  return shape(x, m.curve);
}

/** One-pole smoothing toward the target over `tau` seconds. */
export function smoothTo(prev: number, target: number, dt: number, tau: number): number {
  if (!(tau > 0)) return target;
  return prev + (target - prev) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

/** Where a mapped param lands: base plus amount × strength × signal × range, clamped to the param's range. */
export function applyMap(base: number, min: number, max: number, amount: number, signal01: number, strength: number): number {
  const v = base + amount * strength * signal01 * (max - min);
  return v < min ? min : v > max ? max : v;
}

/** Holds hit signals to at most 3 rises a second, each with a short attack. */
export class FlashGuard {
  private lastRise = -Infinity;
  private env = 0;
  private target = 0;
  constructor(readonly minGap = 1 / 3, readonly attack = 0.05, readonly release = 0.18) {}
  /** Feed the raw hit (0..1) at time t (s); returns the guarded envelope. */
  step(raw: number, t: number, dt: number): number {
    if (raw > this.env + 0.2 && raw > 0.25 && t - this.lastRise >= this.minGap) { this.target = Math.min(1, raw); this.lastRise = t; }
    if (this.target > this.env) {
      this.env = Math.min(this.target, this.env + (dt / this.attack) * this.target);
      if (this.env >= this.target) this.target = 0;
    } else this.env *= Math.exp(-dt / this.release);
    return this.env;
  }
  /** Rises let through so far in the window (for the tests). */
  get last(): number { return this.lastRise; }
}

// ---- analysis maths (from an AnalyserNode's byte or float data) ------------------------------------------------------

/** 32 log-spaced bands from linear FFT magnitudes in dB (getFloatFrequencyData), 0..1 over -90..-20 dB. */
export function logBands(db: Float32Array, sampleRate: number, out: Float32Array = new Float32Array(32), fMin = 30, fMax = 16000): Float32Array {
  const n = db.length, hzPer = sampleRate / 2 / n, count = out.length;
  for (let b = 0; b < count; b++) {
    const f0 = fMin * Math.pow(fMax / fMin, b / count), f1 = fMin * Math.pow(fMax / fMin, (b + 1) / count);
    const i0 = Math.max(0, Math.floor(f0 / hzPer)), i1 = Math.min(n - 1, Math.max(i0, Math.ceil(f1 / hzPer)));
    let s = 0, c = 0;
    for (let i = i0; i <= i1; i++) { const v = db[i]!; if (Number.isFinite(v)) { s += v; c++; } }
    const avg = c ? s / c : -120;
    out[b] = Math.min(1, Math.max(0, (avg + 90) / 70));
  }
  return out;
}

/** Band energy (0..1) between two frequencies from the 32 bands. */
export function bandEnergy(bands: Float32Array, fLo: number, fHi: number, fMin = 30, fMax = 16000): number {
  const count = bands.length; let s = 0, c = 0;
  for (let b = 0; b < count; b++) {
    const fc = fMin * Math.pow(fMax / fMin, (b + 0.5) / count);
    if (fc >= fLo && fc < fHi) { s += bands[b]!; c++; }
  }
  return c ? s / c : 0;
}

/** Spectral centroid of the 32 bands, as 0..1 across the band index. */
export function centroid(bands: Float32Array): number {
  let s = 0, w = 0;
  for (let b = 0; b < bands.length; b++) { const v = bands[b]! * bands[b]!; s += v * b; w += v; }
  return w > 1e-6 ? s / w / (bands.length - 1) : 0;
}

/** RMS of a waveform block. */
export function rmsOf(wave: Float32Array): number {
  let s = 0; for (let i = 0; i < wave.length; i++) s += wave[i]! * wave[i]!;
  return Math.sqrt(s / Math.max(1, wave.length));
}

/** Spectral flux (rises only) between two band frames, 0..1-ish. */
export function flux(prev: Float32Array, cur: Float32Array, from = 0, to = cur.length): number {
  let s = 0; for (let i = from; i < to; i++) { const d = cur[i]! - prev[i]!; if (d > 0) s += d; }
  return s / Math.max(1, to - from);
}

/** Downsample a long waveform to `out.length` points (peak-preserving pick). */
export function downsample(src: Float32Array, out: Float32Array): Float32Array {
  const step = src.length / out.length;
  for (let i = 0; i < out.length; i++) out[i] = src[Math.floor(i * step)] ?? 0;
  return out;
}

/** Beat and bar phase at time t from a tempo and an anchor (the time of a downbeat). */
export function beatPhase(t: number, bpm: number, anchor = 0, beatsPerBar = 4): { beat: number; bar: number } {
  const beats = ((t - anchor) * bpm) / 60;
  const b = beats - Math.floor(beats), bar = beats / beatsPerBar;
  return { beat: b, bar: bar - Math.floor(bar) };
}
