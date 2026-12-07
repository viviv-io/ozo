import { describe, expect, it } from 'bun:test';
import { SR, cpuPercent, effectContract, impulse, make, maxSecondDiff, maxed, noise, rms, run, sine } from '../testkit';
import { CHORUS } from './chorus';

effectContract(CHORUS);

const argmax = (x: Float32Array): number => { let m = 0, k = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > m) { m = Math.abs(x[i]!); k = i; } return k; };
const corr = (a: Float32Array, b: Float32Array): number => {
  let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
  return ab / Math.sqrt(aa * bb || 1);
};

describe('chorus', () => {
  it('with no depth, the voice arrives exactly at the delay time', () => {
    const out = run(make(CHORUS, { depth: 0, delay: 10 }), impulse(4096));
    expect(argmax(out.l)).toBe(480);
    expect(argmax(out.r)).toBe(480);
  });

  it('spread decorrelates the sides; zero spread keeps them equal', () => {
    const x = noise(SR, 0.5, 3);
    const wide = run(make(CHORUS, { spread: 1, depth: 1 }), x, x.slice());
    const narrow = run(make(CHORUS, { spread: 0, depth: 1 }), x, x.slice());
    expect(corr(narrow.l, narrow.r)).toBeGreaterThan(0.999);
    expect(corr(wide.l, wide.r)).toBeLessThan(0.95);
  });

  it('ensemble and dimension sound different from chorus at similar level', () => {
    const x = noise(SR, 0.5, 5);
    const c = run(make(CHORUS, { mode: 0 }), x).l;
    const e = run(make(CHORUS, { mode: 1 }), x).l;
    const d = run(make(CHORUS, { mode: 2 }), x).l;
    expect(corr(c, e)).toBeLessThan(0.95);
    expect(corr(c, d)).toBeLessThan(0.99);
    for (const y of [e, d]) { const ratio = rms(y) / rms(c); expect(ratio).toBeGreaterThan(0.6); expect(ratio).toBeLessThan(1.6); }
  });

  it('stepping depth, delay, mode and feedback mid-sine does not zip', () => {
    const n = SR;
    const steps: [string, number][] = [['depth', 1], ['delay', 20], ['mode', 1], ['mode', 2], ['feedback', 0.6], ['spread', 0]];
    const ref = maxSecondDiff(run(make(CHORUS), sine(n, 220, 0.5)).l, 4096);
    for (const [id, v] of steps) {
      const d = make(CHORUS);
      const out = run(d, sine(n, 220, 0.5), undefined, (b) => { if (b === 100) d.setParam(id, v); });
      const m = maxSecondDiff(out.l, 4096);
      expect(m).toBeLessThan(0.005); // 1% of the 0.5 amplitude
      expect(m).toBeLessThan(ref * 4 + 1e-3);
    }
  });

  it('reports CPU', () => {
    const def = cpuPercent(CHORUS), max = cpuPercent(CHORUS, maxed(CHORUS, { mode: 1 }));
    console.log(`CPU chorus: ${def.toFixed(2)}% default, ${max.toFixed(2)}% max (ensemble)`);
    expect(Number.isFinite(max)).toBe(true); // wall-clock figure: printed for the README, not asserted (noisy on a busy machine)
  });
});
