// Algorithmic reverb: a feedback delay network (FDN). Eight delay lines of mutually prime lengths, scaled by Size,
// feed each other through an 8x8 Hadamard matrix (orthogonal, so the loop itself neither gains nor loses energy).
// Each line has its own gain, worked out from its length so the whole tail falls 60 dB in the Decay time (RT60), and
// its own one-pole low-pass (Damping), so highs die sooner, as in a real room. Input goes through a pre-delay and a
// chain of four allpass diffusers per side; three lines are slowly modulated so the tail never rings metallic.
// Shimmer: a pitch shifter (two crossfaded taps) inside the loop replaces part of the signal with a copy shifted
// +12, +7, +19 or -12 semitones, so every pass climbs (or falls). Freeze: input muted, loop gain 1, damping off,
// so the tail holds. A soft clipper on each line keeps any setting bounded. Output is fully wet.
import { type EffectDef, type EffectDsp, DelayLine, OnePole, type ParamSpec, Smoother, flush, smoothers, snapAll } from '../core';
import { Glide, softClip } from './glide';

export const SHIMMER_PITCHES = ['+12', '+7', '+19', '-12'] as const;
const SHIMMER_SEMIS = [12, 7, 19, -12] as const;

export const REVERB_PARAMS: readonly ParamSpec[] = [
  { id: 'predelay', label: 'Pre-delay', group: 'Reverb', min: 0, max: 250, step: 0.1, default: 20, unit: 'ms' },
  { id: 'size', label: 'Size', group: 'Reverb', min: 0.3, max: 2, step: 0.01, default: 1 },
  { id: 'decay', label: 'Decay', group: 'Reverb', min: 0.2, max: 20, step: 0.01, default: 2.5, unit: 's', curve: 'log' },
  { id: 'damp', label: 'Damping', group: 'Reverb', min: 0, max: 1, step: 0.01, default: 0.4 },
  { id: 'diffusion', label: 'Diffusion', group: 'Reverb', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'mod', label: 'Modulation', group: 'Reverb', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'width', label: 'Width', group: 'Reverb', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'shimmer', label: 'Shimmer', group: 'Shimmer', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'pitch', label: 'Shimmer pitch', group: 'Shimmer', min: 0, max: 3, step: 1, default: 0, options: SHIMMER_PITCHES },
  { id: 'freeze', label: 'Freeze', group: 'Reverb', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
];

/**
 * FDN line lengths in samples at 48 kHz and Size 1 (about 22 to 58 ms), all prime so pairwise coprime (checked in the
 * tests), each about 1.12 to 1.22 times the last so echoes never line up. The local model (qwen3:8b) drafted a first
 * table; it was not coprime (three lengths shared a factor of 3, two a factor of 29) and bunched into 20 to 34 ms at
 * near-even steps, so it was replaced with these primes. At other sizes and sample rates the lengths are scaled and
 * no longer integers; the modulation and the read interpolation keep that from ringing.
 */
export const FDN_LENGTHS = [1051, 1277, 1453, 1669, 1867, 2083, 2399, 2797] as const;
/** Input diffuser allpass lengths in samples at 48 kHz (primes, 2.2 to 8.1 ms), left and right. */
const DIFF_L = [107, 139, 277, 379] as const;
const DIFF_R = [113, 151, 263, 389] as const;
/** Lines whose read point is modulated, their LFO rates (Hz) and the depth in samples at 48 kHz and mod 1. */
const MOD_LINES = [1, 4, 6] as const;
const MOD_HZ = [0.31, 0.47, 0.73] as const;
const MOD_DEPTH = 12;
/** Pitch shifter window (samples at 48 kHz): long enough to keep pads smooth, short enough not to smear. */
const SHIFT_WIN = 2048;
/** Output signs: two orthogonal patterns over the lines, so left and right are decorrelated. */
const OUT_L = [1, -1, 1, -1, 1, -1, 1, -1] as const;
const OUT_R = [1, 1, -1, -1, 1, 1, -1, -1] as const;
const INV_SQRT8 = 1 / Math.sqrt(8);
const TAU = 2 * Math.PI;

const dampHz = (d: number): number => 16000 * (1200 / 16000) ** d;

/** Schroeder allpass with its own short line: smears the input into a dense cloud before the network. */
class Allpass {
  private line: DelayLine;
  constructor(private readonly len: number) { this.line = new DelayLine(len + 2); }
  run(x: number, g: number): number {
    const d = this.line.tap(this.len);
    const v = x + g * d;
    this.line.write(flush(v));
    return d - g * v;
  }
  clear(): void { this.line.clear(); }
}

/** Two-tap pitch shifter: read points sweep through a window at (1 - ratio) samples per sample, sin² crossfaded. */
class Shifter {
  private line: DelayLine; private phase = 0; private readonly win: number;
  constructor(sr: number) { this.win = Math.round(SHIFT_WIN * sr / 48000); this.line = new DelayLine(this.win + 8); }
  run(x: number, ratio: number): number {
    const w = this.win;
    this.phase += (1 - ratio) / w;
    this.phase -= Math.floor(this.phase);
    const p2 = this.phase + 0.5 - (this.phase >= 0.5 ? 1 : 0);
    const a = Math.sin(Math.PI * this.phase), b = Math.sin(Math.PI * p2);
    const y = a * a * this.line.readCubic(2 + this.phase * w) + b * b * this.line.readCubic(2 + p2 * w);
    this.line.write(x);
    return y;
  }
  clear(): void { this.line.clear(); this.phase = 0; }
}

class ReverbDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private readonly sr: number; private readonly k: number;
  private preL: DelayLine; private preR: DelayLine;
  private diffL: Allpass[]; private diffR: Allpass[];
  private lines: DelayLine[]; private lps: OnePole[];
  private gains = new Float64Array(8);
  private o = new Float64Array(8); private v = new Float64Array(8);
  private modPh = new Float64Array(3);
  private shifter: Shifter;
  private size: Glide; private pre: Glide;
  private lastSize = -1; private lastDecay = -1; private lastFreeze = -1;

  constructor(sr: number) {
    this.sr = sr; this.k = sr / 48000;
    this.s = smoothers(sr, REVERB_PARAMS);
    this.s.freeze!.setTime(sr, 80);
    this.s.decay!.setTime(sr, 80);
    const preMax = Math.ceil(0.26 * sr) + 8;
    this.preL = new DelayLine(preMax); this.preR = new DelayLine(preMax);
    this.diffL = DIFF_L.map((n) => new Allpass(Math.round(n * this.k)));
    this.diffR = DIFF_R.map((n) => new Allpass(Math.round(n * this.k)));
    this.lines = FDN_LENGTHS.map((n) => new DelayLine(Math.ceil(n * 2 * this.k + MOD_DEPTH * 2 * this.k) + 8));
    this.lps = FDN_LENGTHS.map(() => new OnePole(sr, dampHz(0.4)));
    this.shifter = new Shifter(sr);
    this.size = new Glide(sr, 1, 400);
    this.pre = new Glide(sr, 20, 200);
    this.modPh.set([0, 0.33, 0.66]);
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'size') this.size.set(v);
    if (id === 'predelay') this.pre.set(v);
  }

  /** Per-line gain for the RT60: each pass through a line of L samples must lose 60 dB * L / (RT60 * sr). */
  private regain(size: number, decay: number, freeze: number): void {
    if (Math.abs(size - this.lastSize) < 1e-6 && Math.abs(decay - this.lastDecay) < 1e-6 && freeze === this.lastFreeze) return;
    this.lastSize = size; this.lastDecay = decay; this.lastFreeze = freeze;
    for (let i = 0; i < 8; i++) {
      const g = 10 ** ((-3 * FDN_LENGTHS[i]! * size * this.k) / (decay * this.sr));
      this.gains[i] = g + (1 - g) * freeze;
    }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s, k = this.k, msToS = this.sr / 1000;
    const decayS = s.decay!, dampS = s.damp!, diffS = s.diffusion!, modS = s.mod!, widthS = s.width!, shimS = s.shimmer!, frzS = s.freeze!;
    const ratio = 2 ** (SHIMMER_SEMIS[Math.round(s.pitch!.goal)]! / 12);
    const lines = this.lines, lps = this.lps, o = this.o, v = this.v, gains = this.gains;
    const modInc = MOD_HZ.map((h) => h / this.sr);
    const outScale = 0.6 * INV_SQRT8;
    for (let i = 0; i < n; i++) {
      const size = this.size.next(), fz = frzS.next(), decay = decayS.next();
      this.regain(size, decay, fz);
      const damp = dampS.next();
      if (!dampS.settled || i === 0) { const hz = dampHz(damp); for (const lp of lps) lp.setHz(hz); }
      const dm = Math.min(1, damp * 5) * (1 - fz);
      const g = 0.75 * diffS.next(), md = modS.next() * MOD_DEPTH * k, width = widthS.next(), sh = shimS.next();

      // Pre-delay, then diffusion. The input fades out under freeze.
      const pd = Math.max(1, this.pre.next() * msToS);
      const xin = 1 - fz;
      let a = l[i]! * xin, b = r[i]! * xin;
      const pa = pd < 2 ? a : this.preL.read(pd), pb = pd < 2 ? b : this.preR.read(pd);
      this.preL.write(a); this.preR.write(b);
      a = pa; b = pb;
      for (let d = 0; d < 4; d++) { a = this.diffL[d]!.run(a, g); b = this.diffR[d]!.run(b, g); }

      // Read every line (three modulated with Hermite reads), damp, and apply its decay gain.
      for (let j = 0; j < 8; j++) o[j] = lines[j]!.read(FDN_LENGTHS[j]! * size * k);
      for (let m = 0; m < 3; m++) {
        const j = MOD_LINES[m]!;
        o[j] = lines[j]!.readCubic(FDN_LENGTHS[j]! * size * k + md * (1 + Math.sin(TAU * this.modPh[m]!)));
        this.modPh[m] = (this.modPh[m]! + modInc[m]!) % 1;
      }
      for (let j = 0; j < 8; j++) { const x = o[j]!; v[j] = gains[j]! * (x + dm * (lps[j]!.lp(x) - x)); }

      // 8x8 Hadamard (fast transform), scaled to be orthogonal.
      for (let h = 1; h < 8; h <<= 1) {
        for (let j = 0; j < 8; j += h << 1) {
          for (let q = j; q < j + h; q++) { const x = v[q]!, y = v[q + h]!; v[q] = x + y; v[q + h] = x - y; }
        }
      }
      let mid = 0;
      for (let j = 0; j < 8; j++) { v[j] = v[j]! * INV_SQRT8; mid += v[j]!; }
      mid *= INV_SQRT8;
      // Shimmer: swap part of the all-lines component for its pitch-shifted copy (energy stays about the same).
      const shifted = this.shifter.run(mid, ratio);
      const swap = sh * (shifted - mid) * INV_SQRT8;

      for (let j = 0; j < 8; j++) {
        const inj = (j & 1 ? b : a) * 0.5;
        lines[j]!.write(flush(softClip(v[j]! + swap + inj)));
      }

      let yl = 0, yr = 0;
      for (let j = 0; j < 8; j++) { yl += OUT_L[j]! * o[j]!; yr += OUT_R[j]! * o[j]!; }
      yl *= outScale; yr *= outScale;
      const m2 = 0.5 * (yl + yr), sd = 0.5 * (yl - yr) * width;
      l[i] = m2 + sd; r[i] = m2 - sd;
    }
  }

  snap(): void {
    snapAll(this.s); this.size.snap(); this.pre.snap();
    for (const lp of this.lps) lp.setHz(dampHz(this.s.damp!.value));
    this.lastSize = -1;
  }

  reset(): void {
    this.preL.clear(); this.preR.clear();
    for (const d of [...this.diffL, ...this.diffR]) d.clear();
    for (const line of this.lines) line.clear();
    for (const lp of this.lps) lp.clear();
    this.shifter.clear(); this.modPh.set([0, 0.33, 0.66]);
  }
}

export const REVERB: EffectDef = {
  type: 'reverb', name: 'Reverb', line: 'FDN reverb: size, RT60 decay, damping, modulation, shimmer and freeze.',
  params: REVERB_PARAMS, tail: 20, create: (sr) => new ReverbDsp(sr),
};
