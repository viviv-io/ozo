// FOLD: a wavefolder. Drive pushes the signal past ±1 and the fold sends it back (a sine fold, smooth and
// bell-like, or a triangle fold, sharper and buzzier). Stages fold the result again; the stage count is continuous
// (2.5 stages blends 2 and 3), so it can be turned without steps. Bias shifts the signal before folding, which breaks
// the symmetry and brings in even harmonics; the DC it makes is blocked. Runs at 2x with its own halfband filters
// (crushkit.ts), since folding makes harmonics far above the input.
import { DcBlock, type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, smoothers, snapAll } from '../core';
import { Halfband2x } from './crushkit';

export const FOLD_SHAPES = ['Sine', 'Triangle'] as const;

export const FOLD_PARAMS: readonly ParamSpec[] = [
  { id: 'drive', label: 'Drive', group: 'Fold', min: 0, max: 30, step: 0.1, default: 6, unit: 'dB' },
  { id: 'shape', label: 'Shape', group: 'Fold', min: 0, max: 1, step: 1, default: 0, options: FOLD_SHAPES },
  { id: 'stages', label: 'Stages', group: 'Fold', min: 1, max: 4, step: 0.01, default: 1 },
  { id: 'bias', label: 'Symmetry', group: 'Fold', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 6, step: 0.1, default: 0, unit: 'dB' },
];

const HALF_PI = Math.PI / 2;
/** Sine fold: identity-like near 0, folds smoothly past ±1. Odd, bounded to ±1. */
export const sineFold = (x: number): number => Math.sin(HALF_PI * x);
/** Triangle fold: exactly x inside ±1, mirrors at ±1 (period 4). Odd, bounded to ±1. */
export function triFold(x: number): number {
  let m = (x + 1) % 4;
  if (m < 0) m += 4;
  return 1 - Math.abs(m - 2);
}

/**
 * The static folding curve: `stages` folds (fractional blends the neighbours), each pre-gained by `g`, sine and
 * triangle blended by `shape` (0..1). Exported for the bound and symmetry tests.
 */
export function foldCurve(x: number, g: number, stages: number, shape: number): number {
  const whole = Math.floor(stages), frac = stages - whole;
  let y = x, below = x;
  const last = frac > 0 ? whole + 1 : whole;
  for (let k = 0; k < last; k++) {
    const v = y * g;
    y = shape <= 0 ? sineFold(v) : shape >= 1 ? triFold(v) : sineFold(v) + (triFold(v) - sineFold(v)) * shape;
    if (k === whole - 1) below = y;
  }
  return frac > 0 ? below + (y - below) * frac : y;
}

export class FoldDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private drive: Smoother; private out: Smoother; private shape: Smoother;
  private readonly os = [new Halfband2x(), new Halfband2x()];
  private readonly dc: DcBlock[];
  private readonly tmp = new Float64Array(2);

  constructor(sr: number, ms = 20) {
    this.s = smoothers(sr, FOLD_PARAMS, ms);
    this.drive = new Smoother(sr, dbToGain(6), ms);
    this.out = new Smoother(sr, 1, ms);
    this.shape = new Smoother(sr, 0, ms);
    this.dc = [new DcBlock(sr), new DcBlock(sr)];
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'drive') this.drive.set(dbToGain(v));
    else if (id === 'output') this.out.set(dbToGain(v));
    else if (id === 'shape') this.shape.set(v >= 0.5 ? 1 : 0);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const sStages = this.s.stages!, sBias = this.s.bias!;
    const t = this.tmp;
    for (let i = 0; i < n; i++) {
      const g = this.drive.next(), o = this.out.next(), sh = this.shape.next();
      const st = sStages.next(), b = sBias.next();
      for (let c = 0; c < 2; c++) {
        const buf = c === 0 ? l : r, hb = this.os[c]!;
        hb.upsample(buf[i]!, t);
        const a = foldCurve(t[0]! + b, g, st, sh);
        const z = foldCurve(t[1]! + b, g, st, sh);
        buf[i] = this.dc[c]!.run(hb.downsample(a, z)) * o;
      }
    }
  }

  snap(): void {
    snapAll(this.s);
    for (const x of [this.drive, this.out, this.shape]) x.setNow(x.goal);
  }

  reset(): void {
    for (const h of this.os) h.clear();
    for (const d of this.dc) d.clear();
  }
}

export const FOLD: EffectDef = {
  type: 'fold', name: 'Fold', line: 'Sine or triangle wavefolder, several stages, symmetry and drive, at 2x.',
  params: FOLD_PARAMS, tail: 0, create: (sr) => new FoldDsp(sr),
};
