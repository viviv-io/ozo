// EQ: three bands (low shelf, a peaking mid with frequency and Q, high shelf; ±18 dB each), a first-order tilt that
// lifts one end and cuts the other by the same dB around 1 kHz, and an output gain. The bands are biquads using the
// well-known audio-EQ-cookbook design equations (shelf slope 1). Frequencies, gains and Q are smoothed per sample;
// coefficients are recomputed from the smoothed values every 16 samples while anything moves, so sweeps don't zipper
// and a settled EQ costs only the filtering.
import { type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush } from '../core';
import { Tilt, softClip } from './drive';

export const EQ_PARAMS: readonly ParamSpec[] = [
  { id: 'lowFreq', label: 'Low freq', group: 'Low', min: 20, max: 1000, step: 1, default: 100, unit: 'Hz', curve: 'log' },
  { id: 'lowGain', label: 'Low gain', group: 'Low', min: -18, max: 18, step: 0.1, default: 0, unit: 'dB' },
  { id: 'midFreq', label: 'Mid freq', group: 'Mid', min: 100, max: 10000, step: 1, default: 1000, unit: 'Hz', curve: 'log' },
  { id: 'midGain', label: 'Mid gain', group: 'Mid', min: -18, max: 18, step: 0.1, default: 0, unit: 'dB' },
  { id: 'midQ', label: 'Mid Q', group: 'Mid', min: 0.1, max: 10, step: 0.01, default: 0.7, curve: 'log' },
  { id: 'highFreq', label: 'High freq', group: 'High', min: 1000, max: 20000, step: 1, default: 8000, unit: 'Hz', curve: 'log' },
  { id: 'highGain', label: 'High gain', group: 'High', min: -18, max: 18, step: 0.1, default: 0, unit: 'dB' },
  { id: 'tilt', label: 'Tilt', group: 'Tone', min: -6, max: 6, step: 0.1, default: 0, unit: 'dB' },
  { id: 'output', label: 'Output', group: 'Tone', min: -18, max: 12, step: 0.1, default: 0, unit: 'dB' },
];

export type BandKind = 'lowShelf' | 'peak' | 'highShelf';

/** Normalised biquad coefficients [b0, b1, b2, a1, a2] (a0 = 1) for one band. */
export function bandCoefs(kind: BandKind, hz: number, gainDb: number, q: number, sr: number, out: Float64Array): void {
  const w0 = (2 * Math.PI * Math.min(hz, sr * 0.45)) / sr;
  const cs = Math.cos(w0), sn = Math.sin(w0);
  const A = 10 ** (gainDb / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (kind === 'peak') {
    const al = sn / (2 * q);
    b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A;
    a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A;
  } else {
    const al = (sn / 2) * Math.SQRT2; // shelf slope S = 1
    const k = 2 * Math.sqrt(A) * al, ap = A + 1, am = A - 1;
    if (kind === 'lowShelf') {
      b0 = A * (ap - am * cs + k); b1 = 2 * A * (am - ap * cs); b2 = A * (ap - am * cs - k);
      a0 = ap + am * cs + k; a1 = -2 * (am + ap * cs); a2 = ap + am * cs - k;
    } else {
      b0 = A * (ap + am * cs + k); b1 = -2 * A * (am + ap * cs); b2 = A * (ap + am * cs - k);
      a0 = ap - am * cs + k; a1 = 2 * (am - ap * cs); a2 = ap - am * cs - k;
    }
  }
  out[0] = b0 / a0; out[1] = b1 / a0; out[2] = b2 / a0; out[3] = a1 / a0; out[4] = a2 / a0;
}

/** Transposed direct form II, two channels sharing one set of coefficients. */
class Biquad {
  readonly c = new Float64Array([1, 0, 0, 0, 0]);
  private l1 = 0; private l2 = 0; private r1 = 0; private r2 = 0;
  runL(x: number): number { const c = this.c; const y = c[0]! * x + this.l1; this.l1 = c[1]! * x - c[3]! * y + this.l2; this.l2 = flush(c[2]! * x - c[4]! * y); this.l1 = flush(this.l1); return y; }
  runR(x: number): number { const c = this.c; const y = c[0]! * x + this.r1; this.r1 = c[1]! * x - c[3]! * y + this.r2; this.r2 = flush(c[2]! * x - c[4]! * y); this.r1 = flush(this.r1); return y; }
  clear(): void { this.l1 = this.l2 = this.r1 = this.r2 = 0; }
}

const UPDATE = 16;

/**
 * Safety only: linear up to ±3 (+9.5 dBFS), then eases into ±4. With every band at +18 dB a loud input could otherwise
 * leave the EQ at +40 dBFS; anything that reaches this would clip the converter long before.
 */
const guard = (x: number): number => (x > 3 ? 3 + softClip(x - 3) : x < -3 ? -3 + softClip(x + 3) : x);

class EqDsp implements EffectDsp {
  private readonly s: Record<string, Smoother>;
  private readonly low = new Biquad(); private readonly mid = new Biquad(); private readonly high = new Biquad();
  private readonly tl: Tilt; private readonly tr: Tilt;
  private count = 0; private dirty = true;

  constructor(private readonly sr: number) {
    // Frequencies and Q are smoothed as log2 values (a sweep moves evenly in octaves); gains in dB.
    const v = (id: string) => EQ_PARAMS.find((p) => p.id === id)!.default;
    const mk = (x: number) => new Smoother(sr, x);
    this.s = {
      lowFreq: mk(Math.log2(v('lowFreq'))), lowGain: mk(0), midFreq: mk(Math.log2(v('midFreq'))), midGain: mk(0),
      midQ: mk(Math.log2(v('midQ'))), highFreq: mk(Math.log2(v('highFreq'))), highGain: mk(0), tilt: new Smoother(sr, 0, 30), output: mk(1),
    };
    this.tl = new Tilt(sr, 1000); this.tr = new Tilt(sr, 1000);
  }
  setParam(id: string, v: number): void {
    const s = this.s[id];
    if (!s) return;
    if (id.endsWith('Freq') || id === 'midQ') s.set(Math.log2(v));
    else if (id === 'output') s.set(dbToGain(v));
    else s.set(v);
    this.dirty = true;
  }
  private update(): void {
    const s = this.s;
    bandCoefs('lowShelf', 2 ** s.lowFreq!.value, s.lowGain!.value, 0.7071, this.sr, this.low.c);
    bandCoefs('peak', 2 ** s.midFreq!.value, s.midGain!.value, 2 ** s.midQ!.value, this.sr, this.mid.c);
    bandCoefs('highShelf', 2 ** s.highFreq!.value, s.highGain!.value, 0.7071, this.sr, this.high.c);
    this.tl.set(s.tilt!.value); this.tr.set(s.tilt!.value);
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s;
    const sm = [s.lowFreq!, s.lowGain!, s.midFreq!, s.midGain!, s.midQ!, s.highFreq!, s.highGain!, s.tilt!];
    const out = s.output!, tilt = s.tilt!;
    for (let i = 0; i < n; i++) {
      // The tilt's gains act directly on the signal, so they follow the smoothed value every sample (cheap).
      if (!tilt.settled) { this.tl.set(tilt.value); this.tr.set(tilt.value); }
      if (this.dirty) {
        let moving = false;
        for (const x of sm) { x.next(); if (!x.settled) moving = true; }
        if (--this.count <= 0 || !moving) { this.update(); this.count = UPDATE; if (!moving) this.dirty = false; }
      }
      const g = out.next();
      let a = l[i]!, b = r[i]!;
      a = this.high.runL(this.mid.runL(this.low.runL(a))); b = this.high.runR(this.mid.runR(this.low.runR(b)));
      l[i] = guard(this.tl.run(a) * g); r[i] = guard(this.tr.run(b) * g);
    }
  }
  snap(): void { for (const x of Object.values(this.s)) x.setNow(x.goal); this.update(); this.dirty = false; }
  reset(): void { this.low.clear(); this.mid.clear(); this.high.clear(); this.tl.clear(); this.tr.clear(); }
}

export const EQ: EffectDef = {
  type: 'eq', name: 'EQ', line: 'Three-band EQ (low shelf, peaking mid, high shelf) with a tilt around 1 kHz and output gain.',
  params: EQ_PARAMS, tail: 0, create: (sr) => new EqDsp(sr),
};
