// Stereo width utility: mid/side balance, a bass-mono crossover (keeps the low end centred) and a pan.
// Also the smallest effect, so it is the template for the others: a ParamSpec list, an EffectDef, a DSP class.
import { type EffectDef, type EffectDsp, OnePole, type ParamSpec, smoothers, snapAll } from '../core';

export const WIDTH_PARAMS: readonly ParamSpec[] = [
  { id: 'width', label: 'Width', group: 'Width', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'monoBelow', label: 'Mono below', group: 'Width', min: 20, max: 500, step: 1, default: 20, unit: 'Hz', curve: 'log' },
  { id: 'pan', label: 'Pan', group: 'Width', min: -1, max: 1, step: 0.01, default: 0 },
];

class WidthDsp implements EffectDsp {
  private s;
  private lowL: OnePole; private lowR: OnePole;
  constructor(sr: number) {
    this.s = smoothers(sr, WIDTH_PARAMS);
    this.lowL = new OnePole(sr, 20); this.lowR = new OnePole(sr, 20);
  }
  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'monoBelow') { this.lowL.setHz(v); this.lowR.setHz(v); }
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    const sw = this.s.width!, sp = this.s.pan!;
    const bassMono = this.s.monoBelow!.goal > 21;
    for (let i = 0; i < n; i++) {
      let a = l[i]!, b = r[i]!;
      if (bassMono) {
        // Split each side at the crossover; the lows are summed to mono, the highs keep their width.
        const la = this.lowL.lp(a), lb = this.lowR.lp(b);
        const lowMid = 0.5 * (la + lb);
        a = a - la + lowMid; b = b - lb + lowMid;
      }
      const w = sw.next();
      const mid = 0.5 * (a + b), side = 0.5 * (a - b) * w;
      a = mid + side; b = mid - side;
      // Equal-power balance: centre is unity on both sides.
      const p = sp.next();
      const gl = p > 0 ? Math.cos(p * Math.PI / 2) : 1, gr = p < 0 ? Math.cos(-p * Math.PI / 2) : 1;
      l[i] = a * gl; r[i] = b * gr;
    }
  }
  snap(): void { snapAll(this.s); }
  reset(): void { this.lowL.clear(); this.lowR.clear(); }
}

export const WIDTH: EffectDef = {
  type: 'width', name: 'Width', line: 'Stereo width, mono bass below a crossover, and pan.',
  params: WIDTH_PARAMS, tail: 0, create: (sr) => new WidthDsp(sr),
};
