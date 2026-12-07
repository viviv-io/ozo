import { describe, expect, it } from 'bun:test';
import { MULTITAP } from './multitap';
import { effectContract, impulse, make, noise, maxed, maxSecondDiff, peak, run, SR, sine } from '../testkit';
import { dominantHz, reportCpu } from './spatial-testutil';

effectContract(MULTITAP);

const ONLY_TAP1 = { 't2.level': 0, 't3.level': 0, 't4.level': 0, feedback: 0, 't1.cutoff': 20000 };

describe('Multitap specifics', () => {
  it('each tap arrives at its time with its pan', () => {
    for (const [ms, pan] of [[100, -1], [37.5, 0.5], [250, 0]] as const) {
      const d = make(MULTITAP, { ...ONLY_TAP1, 't1.time': ms, 't1.pan': pan, 't1.level': 1 });
      const out = run(d, impulse(SR));
      const sum = out.l.map((v, i) => Math.abs(v) + Math.abs(out.r[i]!));
      const at = sum.indexOf(Math.max(...sum));
      expect(Math.abs(at - Math.round((ms / 1000) * SR))).toBeLessThanOrEqual(1);
      const eL = Math.abs(out.l[at]!), eR = Math.abs(out.r[at]!);
      if (pan === -1) expect(eR).toBeLessThan(1e-6);
      else expect(eL / eR).toBeCloseTo(Math.sqrt((1 - pan) / (1 + pan)), 3);
    }
  });

  it('sync times follow the tempo', () => {
    const d = make(MULTITAP, { ...ONLY_TAP1, sync: 1, 't1.div': 8, 't1.level': 1 }); // 1/4
    d.setTempo!(100); d.snap!();
    const out = run(d, impulse(SR));
    const at = out.l.indexOf(Math.max(...out.l));
    expect(Math.abs(at - 0.6 * SR)).toBeLessThanOrEqual(1);
  });

  it('a pitched tap shifts a sine by the right ratio (within 2%)', () => {
    for (const st of [7, -5, 12]) {
      const d = make(MULTITAP, { ...ONLY_TAP1, 't1.time': 50, 't1.level': 1, 't1.pitch': st, 't1.pan': 0 });
      const out = run(d, sine(SR, 440));
      const want = 440 * 2 ** (st / 12);
      const hz = dominantHz(out.l.subarray(SR / 4, SR * 3 / 4), want * 0.85, want * 1.15);
      expect(Math.abs(hz / want - 1)).toBeLessThan(0.02);
    }
  });

  it('feedback repeats decay and stay finite', () => {
    const d = make(MULTITAP, { ...ONLY_TAP1, 't1.time': 50, 't1.level': 1, feedback: 0.8, 't1.pan': 0 });
    const out = run(d, impulse(SR * 4));
    const first = peak(out.l.subarray(0, SR / 4)), late = peak(out.l.subarray(3 * SR));
    expect(late).toBeLessThan(first * 0.05);
  });

  // The contract's all-max case is a high-pass at 20 kHz (nearly silent), so check the loudest real case here.
  it('worst case (every tap at max, low-pass, same time, same pan) stays bounded and dies within the tail', () => {
    const d = make(MULTITAP, maxed(MULTITAP, { filter: 0, sync: 0, 't1.pitch': 0, 't2.pitch': 0, 't3.pitch': 0, 't4.pitch': 0 }));
    const out = run(d, noise(SR * 10, 0.9, 7), noise(SR * 10, 0.9, 8));
    expect(Math.max(peak(out.l), peak(out.r))).toBeLessThan(8);
    const tail = run(d, new Float32Array(SR * (MULTITAP.tail + 4)));
    expect(peak(tail.r.subarray(tail.r.length - SR / 2))).toBeLessThan(0.05);
  }, 60000);

  it('sweeping a tap level and cutoff is zipper-free', () => {
    const d = make(MULTITAP, { ...ONLY_TAP1, 't1.time': 10, 't1.level': 1, 't1.pan': 0 });
    const out = run(d, sine(SR, 220, 0.5), undefined, (b) => {
      if (b % 40 === 0) { d.setParam('t1.level', (b / 40) % 2 ? 0.2 : 1); d.setParam('t1.cutoff', (b / 40) % 2 ? 300 : 20000); }
    });
    expect(maxSecondDiff(out.l, SR / 10)).toBeLessThan(0.005 + 0.5 * (2 * Math.PI * 220 / SR) ** 2);
  });

  it('cpu', () => {
    expect(reportCpu('Multitap', MULTITAP, maxed(MULTITAP, { filter: 0, 't1.cutoff': 8000, 't2.cutoff': 8000, 't3.cutoff': 8000, 't4.cutoff': 8000 }))).toBeLessThan(25);
  });
});
