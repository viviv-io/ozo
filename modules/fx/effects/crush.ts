// CRUSH: a bit and sample-rate crusher. Bit depth is continuous (fractional bits slide the step size smoothly), with
// optional dither (TPDF, or TPDF inside a first-order noise-shaping loop). The rate reducer is a sample-and-hold on
// its own clock, so it aliases on purpose; an optional 4-pole pre-filter tames that, and jitter wobbles the clock.
// The quantisation error can be mixed back in (more crunch) or listened to on its own. DC blocked on the way out.
//
// Smoothing: the step size (2 / 2^bits) and the hold period (sr / rate) glide linearly, which keeps the error's
// loudness changing evenly instead of in one jump; the pre-filter and listen switches crossfade.
import { DcBlock, type EffectDef, type EffectDsp, type ParamSpec, Smoother, smoothers, snapAll } from '../core';
import { BUTTER4_Q, Rng, Svf, quantise, stepFor } from './crushkit';

export const CRUSH_DITHER = ['None', 'TPDF', 'Shaped'] as const;
export const CRUSH_LISTEN = ['Crushed', 'Error only'] as const;

export const CRUSH_PARAMS: readonly ParamSpec[] = [
  { id: 'bits', label: 'Bits', group: 'Crush', min: 1, max: 24, step: 0.01, default: 8 },
  { id: 'dither', label: 'Dither', group: 'Crush', min: 0, max: 2, step: 1, default: 0, options: CRUSH_DITHER },
  { id: 'rate', label: 'Rate', group: 'Rate', min: 200, max: 48000, step: 1, default: 16000, unit: 'Hz', curve: 'log' },
  { id: 'antiAlias', label: 'Anti-alias', group: 'Rate', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'jitter', label: 'Jitter', group: 'Rate', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'error', label: 'Error', group: 'Output', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'listen', label: 'Listen', group: 'Output', min: 0, max: 1, step: 1, default: 0, options: CRUSH_LISTEN },
];

/** Retune the pre-filter every this many samples (tan() per sample is wasteful). */
const RETUNE = 16;

export class CrushDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  /** Step size and hold period: smoothed in the units that sound even (see the header). */
  private step: Smoother; private period: Smoother;
  private aa: Smoother; private lsn: Smoother;
  private dither = 0;
  private readonly rng = new Rng(0x5eed);
  private phase = 1e9; private jit = 1;
  private readonly held = [0, 0];
  private readonly ef = [0, 0];
  private readonly f1: Svf[]; private readonly f2: Svf[];
  private readonly dc: DcBlock[];
  private count = 0;

  /** `ms` is the smoothing time; tests build an unsmoothed twin with 0. */
  constructor(private readonly sr: number, ms = 20) {
    this.s = smoothers(sr, CRUSH_PARAMS, ms);
    this.step = new Smoother(sr, stepFor(8), ms);
    this.period = new Smoother(sr, sr / 16000, ms);
    this.aa = new Smoother(sr, 0, ms); this.lsn = new Smoother(sr, 0, ms);
    this.f1 = [new Svf(sr, 7200, BUTTER4_Q[0]), new Svf(sr, 7200, BUTTER4_Q[0])];
    this.f2 = [new Svf(sr, 7200, BUTTER4_Q[1]), new Svf(sr, 7200, BUTTER4_Q[1])];
    this.dc = [new DcBlock(sr), new DcBlock(sr)];
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'bits') this.step.set(stepFor(v));
    else if (id === 'rate') this.period.set(this.sr / v);
    else if (id === 'antiAlias') this.aa.set(v >= 0.5 ? 1 : 0);
    else if (id === 'listen') this.lsn.set(v >= 0.5 ? 1 : 0);
    else if (id === 'dither') this.dither = Math.round(v);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const sj = this.s.jitter!, se = this.s.error!;
    for (let i = 0; i < n; i++) {
      const step = this.step.next(), per = this.period.next(), aa = this.aa.next(), lsn = this.lsn.next();
      const jitter = sj.next(), err = se.next();
      if (aa > 0 && this.count-- <= 0) {
        this.count = RETUNE - 1;
        const hz = 0.45 * (this.sr / Math.max(per, 1));
        for (let c = 0; c < 2; c++) { this.f1[c]!.setHz(hz); this.f2[c]!.setHz(hz); }
      }
      // The hold clock: one tick per `per` samples, each tick's length wobbled by the jitter.
      // Counted in samples against the period, so a whole-number period (48000 / 8000 = 6) is exact.
      this.phase += this.jit;
      const tick = this.phase >= per;
      if (tick) {
        this.phase = this.phase - per >= per ? 0 : this.phase - per;
        this.jit = 1 + jitter * 0.9 * (this.rng.next() * 2 - 1);
      }
      const d1 = this.dither ? this.rng.tri() * step : 0;
      const d2 = this.dither ? this.rng.tri() * step : 0;
      for (let c = 0; c < 2; c++) {
        const buf = c === 0 ? l : r;
        const x = buf[i]!;
        let xf = x;
        if (aa > 0) { const y = this.f2[c]!.lp(this.f1[c]!.lp(x)); xf = x + (y - x) * aa; }
        if (tick) this.held[c] = xf;
        const h = this.held[c]!;
        let y: number;
        if (this.dither === 2) {
          // First-order error feedback: the error is high-passed (1 - z^-1), pushed up where ears care less.
          const v = h - this.ef[c]!;
          y = quantise(v + (c === 0 ? d1 : d2), step);
          const e = y - v;
          this.ef[c] = e > 2 * step ? 2 * step : e < -2 * step ? -2 * step : e;
        } else {
          y = quantise(h + (c === 0 ? d1 : d2), step);
        }
        const e = y - x;
        const out = (y + err * e) * (1 - lsn) + e * lsn;
        buf[i] = this.dc[c]!.run(out);
      }
    }
  }

  snap(): void {
    snapAll(this.s);
    for (const x of [this.step, this.period, this.aa, this.lsn]) x.setNow(x.goal);
  }

  reset(): void {
    this.phase = 1e9; this.jit = 1; this.count = 0;
    this.held[0] = this.held[1] = 0; this.ef[0] = this.ef[1] = 0;
    for (const f of [...this.f1, ...this.f2]) f.clear();
    for (const d of this.dc) d.clear();
    this.rng.seed(0x5eed);
  }
}

export const CRUSH: EffectDef = {
  type: 'crush', name: 'Crush', line: 'Bit depth with fractional bits and dither, sample-rate hold with jitter, and the error to listen to.',
  params: CRUSH_PARAMS, tail: 0, create: (sr) => new CrushDsp(sr),
};
