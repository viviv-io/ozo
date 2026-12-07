import { describe, expect, it } from 'bun:test';
import { CLOUD } from './cloud';
import { effectContract, impulse, make, maxed, maxSecondDiff, peak, run, SR, sine } from '../testkit';
import { firstAbove, reportCpu } from './spatial-testutil';

effectContract(CLOUD);

const busy = (x: Float32Array, thr: number) => x.reduce((c, v) => c + (Math.abs(v) > thr ? 1 : 0), 0);

describe('Cloud specifics', () => {
  it('the first echo comes at the delay time', () => {
    const out = run(make(CLOUD, { time: 200, diffusion: 0, feedback: 0, mod: 0, tone: 20000 }), impulse(SR / 2));
    expect(Math.abs(firstAbove(out.l, 0.05) - 0.2 * SR)).toBeLessThanOrEqual(2);
  });

  it('diffusion smears echoes into a wash, more with each repeat', () => {
    const dry = run(make(CLOUD, { time: 150, diffusion: 0, feedback: 0.6, mod: 0 }), impulse(SR * 2));
    const wet = run(make(CLOUD, { time: 150, diffusion: 1, feedback: 0.6, mod: 0 }), impulse(SR * 2));
    expect(busy(wet.l, 1e-3)).toBeGreaterThan(busy(dry.l, 1e-3) * 3);
    // Later repeats are denser than the first.
    const rep = (x: Float32Array, k: number) => x.subarray(Math.round(k * 0.15 * SR), Math.round((k + 1) * 0.15 * SR));
    const spread = (x: Float32Array) => busy(x, peak(x) * 0.05);
    expect(spread(rep(wet.l, 4))).toBeGreaterThan(spread(rep(wet.l, 1)));
  });

  it('feedback decays and the wash stays bounded', () => {
    const out = run(make(CLOUD, { time: 100, feedback: 0.85, diffusion: 1 }), impulse(SR * 6));
    expect(peak(out.l.subarray(5 * SR))).toBeLessThan(peak(out.l.subarray(0, SR)) * 0.1);
  });

  it('sweeping size, diffusion and tone is click-free', () => {
    const d = make(CLOUD, { time: 30, feedback: 0.3 });
    const out = run(d, sine(SR * 2, 220, 0.5), undefined, (b) => {
      if (b % 60 === 0) { const o = (b / 60) % 2; d.setParam('size', o ? 0.1 : 0.9); d.setParam('diffusion', o ? 0.2 : 1); d.setParam('tone', o ? 800 : 15000); }
    });
    const pk = peak(out.l.subarray(SR / 2));
    expect(maxSecondDiff(out.l, SR / 2)).toBeLessThan(pk * 0.02);
  });

  it('cpu', () => {
    expect(reportCpu('Cloud', CLOUD, maxed(CLOUD))).toBeLessThan(25);
  });
});
