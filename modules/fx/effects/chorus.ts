// Chorus and ensemble: copies of the signal read from short delay lines whose lengths wander on LFOs.
// Modes: Chorus (one voice per side, two in all), Ensemble (three voices per side on phase-spread LFOs plus a faster
// shimmer LFO, the classic string-machine sound), Dimension (one gentle voice per side in opposite phase, with the
// sides cross-mixed for width). Mode changes crossfade voice gains and glide depths, so switching never clicks.
// Output is fully wet (the delayed voices only); the rack's mix blends in the dry signal.
import { type EffectDef, type EffectDsp, DelayLine, type ParamSpec, Smoother, flush, smoothers, snapAll } from '../core';
import { Glide, softClip } from './glide';

export const CHORUS_MODES = ['Chorus', 'Ensemble', 'Dimension'] as const;

export const CHORUS_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Chorus', min: 0, max: 2, step: 1, default: 0, options: CHORUS_MODES },
  { id: 'rate', label: 'Rate', group: 'Chorus', min: 0.05, max: 8, step: 0.01, default: 0.8, unit: 'Hz', curve: 'log' },
  { id: 'depth', label: 'Depth', group: 'Chorus', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'delay', label: 'Delay', group: 'Chorus', min: 2, max: 30, step: 0.1, default: 8, unit: 'ms', curve: 'log' },
  { id: 'spread', label: 'Spread', group: 'Chorus', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'feedback', label: 'Feedback', group: 'Chorus', min: -0.7, max: 0.7, step: 0.01, default: 0 },
];

/** Most the LFO moves the delay, in ms, at depth 1. */
const MAX_DEPTH_MS = 5;
const TAU = 2 * Math.PI;

/** Per-mode targets: voice gains, depth scale, shimmer LFO amount, side cross-mix, right-side LFO offset rule. */
const MODE = [
  { gains: [1, 0, 0], depthScale: 1, vib: 0, dim: 0 },
  { gains: [0.62, 0.62, 0.62], depthScale: 0.6, vib: 1, dim: 0 },
  { gains: [1, 0, 0], depthScale: 0.35, vib: 0, dim: 1 },
] as const;

class ChorusDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private lineL: DelayLine; private lineR: DelayLine;
  private phase = 0; private vibPhase = 0;
  private gains: Smoother[];
  private vib: Smoother; private dim: Smoother;
  private delayMs: Glide; private depthMs: Glide; private offR: Glide;
  private readonly msToS: number;
  private readonly invSr: number;

  constructor(sr: number) {
    this.s = smoothers(sr, CHORUS_PARAMS);
    const max = Math.ceil(((30 + MAX_DEPTH_MS + 1) / 1000) * sr) + 8;
    this.lineL = new DelayLine(max); this.lineR = new DelayLine(max);
    this.gains = [0, 1, 2].map((k) => new Smoother(sr, MODE[0].gains[k]!, 40));
    this.vib = new Smoother(sr, 0, 40); this.dim = new Smoother(sr, 0, 40);
    this.delayMs = new Glide(sr, 8, 300);
    this.depthMs = new Glide(sr, 0.5 * MAX_DEPTH_MS, 300);
    this.offR = new Glide(sr, 0.35, 300);
    this.msToS = sr / 1000; this.invSr = 1 / sr;
    this.retarget();
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    this.retarget();
  }

  /** Mode, depth, delay and spread drive glides (they move read points); rate and feedback are read per sample. */
  private retarget(): void {
    const m = MODE[Math.round(this.s.mode!.goal)] ?? MODE[0];
    for (let k = 0; k < 3; k++) this.gains[k]!.set(m.gains[k]!);
    this.vib.set(m.vib); this.dim.set(m.dim);
    this.delayMs.set(this.s.delay!.goal);
    this.depthMs.set(this.s.depth!.goal * MAX_DEPTH_MS * m.depthScale);
    this.offR.set(m.dim ? 0.5 : this.s.spread!.goal * 0.5);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const rate = this.s.rate!, fb = this.s.feedback!, spread = this.s.spread!;
    const [g0, g1, g2] = this.gains as [Smoother, Smoother, Smoother];
    const msToS = this.msToS;
    for (let i = 0; i < n; i++) {
      const hz = rate.next();
      const f = fb.next(); spread.next();
      const base = this.delayMs.next(), depth = this.depthMs.next(), off = this.offR.next();
      const vibAmt = this.vib.next() * depth * 0.15, dim = this.dim.next();
      const a0 = g0.next(), a1 = g1.next(), a2 = g2.next();
      const vib = vibAmt * Math.sin(TAU * this.vibPhase);
      const p = this.phase;

      // Voice k on a side reads at base + depth * (0.5 + 0.5 sin(phase + k/3 + side offset)) + shimmer.
      let wl = 0, wr = 0, v0l = 0, v0r = 0;
      for (let k = 0; k < 3; k++) {
        const gk = k === 0 ? a0 : k === 1 ? a1 : a2;
        if (k > 0 && gk < 1e-6) continue;
        const pk = p + k / 3;
        const dl = (base + depth * (0.5 + 0.5 * Math.sin(TAU * pk)) + vib) * msToS;
        const dr = (base + depth * (0.5 + 0.5 * Math.sin(TAU * (pk + off))) - vib) * msToS;
        const vl = this.lineL.readCubic(dl), vr = this.lineR.readCubic(dr);
        if (k === 0) { v0l = vl; v0r = vr; }
        wl += gk * vl; wr += gk * vr;
      }
      // Feedback from the first voice, soft-clipped (bounded at any setting).
      this.lineL.write(flush(l[i]! + f * softClip(v0l)));
      this.lineR.write(flush(r[i]! + f * softClip(v0r)));
      // Dimension: each side takes a little of the other in opposite polarity, for width without a wobble.
      const xl = wl + dim * 0.4 * (wl - wr), xr = wr + dim * 0.4 * (wr - wl);
      l[i] = xl; r[i] = xr;

      this.phase += hz * this.invSr; if (this.phase >= 1) this.phase -= 1;
      this.vibPhase += Math.min(20, hz * 7.1) * this.invSr; if (this.vibPhase >= 1) this.vibPhase -= 1;
    }
  }

  snap(): void {
    snapAll(this.s); this.retarget();
    for (const g of this.gains) g.setNow(g.goal);
    this.vib.setNow(this.vib.goal); this.dim.setNow(this.dim.goal);
    this.delayMs.snap(); this.depthMs.snap(); this.offR.snap();
  }

  reset(): void { this.lineL.clear(); this.lineR.clear(); this.phase = 0; this.vibPhase = 0; }
}

export const CHORUS: EffectDef = {
  type: 'chorus', name: 'Chorus', line: 'Chorus, string-machine ensemble and a subtle wide dimension mode.',
  params: CHORUS_PARAMS, tail: 0.5, create: (sr) => new ChorusDsp(sr),
};
