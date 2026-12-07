import { describe, expect, it } from 'bun:test';
import { headGain, REVERSE } from './reverse';
import { effectContract, make, maxed, maxSecondDiff, noise, peak, run, SR, sine } from '../testkit';
import { corr, reportCpu } from './spatial-testutil';

effectContract(REVERSE);

describe('Reverse specifics', () => {
  it('fades of neighbouring windows sum to one', () => {
    const len = 4800, f = 480;
    for (let q = 0; q <= f; q += 20) expect(headGain(len - f + q, len, f) + headGain(q, len, f)).toBeCloseTo(1, 9);
  });

  it('plays each window time-reversed', () => {
    const len = Math.round(0.1 * SR), fade = Math.round(0.01 * SR), hop = len - fade;
    const x = noise(SR, 0.5, 21);
    const out = run(make(REVERSE, { length: 100, feedback: 0, blend: 0 }), x);
    for (const k of [2, 3, 7]) {
      const s = k * hop;
      const got = out.l.subarray(s + fade, s + len - fade);
      const want = new Float32Array(got.length).map((_, p) => x[s - 1 - (p + fade)]!);
      const fwd = x.subarray(s - len + fade, s - fade);
      expect(corr(got, want)).toBeGreaterThan(0.999);
      expect(Math.abs(corr(got, fwd))).toBeLessThan(0.2);
    }
  });

  it('forward blend gives a plain echo at the window length', () => {
    const x = noise(SR / 2, 0.5, 22);
    const out = run(make(REVERSE, { length: 50, feedback: 0, blend: 1 }), x);
    const d = Math.round(0.05 * SR);
    expect(corr(out.l.subarray(d, SR / 2), x.subarray(0, SR / 2 - d))).toBeGreaterThan(0.999);
  });

  it('window joins are click-free on a sine', () => {
    // The sine fades in, so its own onset (a slope step at t = 0) isn't replayed by the feedback and mistaken for a click.
    const x = sine(SR, 200, 0.5).map((v, i) => v * Math.min(1, i / 2400));
    const out = run(make(REVERSE, { length: 80, feedback: 0.5 }), x);
    // Reversed 200 Hz is still 200 Hz; joins crossfade over 10 ms. Allow 1% of the amplitude above the sine's own.
    // Feedback raises the level, so compare with the output's own peak.
    const pk = peak(out.l.subarray(SR / 5));
    expect(maxSecondDiff(out.l, SR / 5)).toBeLessThan(pk * (0.01 + (2 * Math.PI * 200 / SR) ** 2));
  });

  it('sweeping length and feedback is click-free', () => {
    const d = make(REVERSE, { length: 150, feedback: 0.3 });
    const out = run(d, sine(SR * 2, 200, 0.5).map((v, i) => v * Math.min(1, i / 2400)), undefined, (b) => {
      if (b % 50 === 0) { d.setParam('length', (b / 50) % 2 ? 60 : 300); d.setParam('feedback', (b / 50) % 2 ? 0.7 : 0.1); }
    });
    expect(maxSecondDiff(out.l, SR / 2)).toBeLessThan(0.008);
  });

  it('feedback decays', () => {
    const d = make(REVERSE, { length: 100, feedback: 0.8 });
    const x = new Float32Array(SR * 5); x.set(noise(SR / 10, 0.5, 23));
    const out = run(d, x);
    expect(peak(out.l.subarray(4 * SR))).toBeLessThan(peak(out.l.subarray(0, SR / 2)) * 0.05);
  });

  it('cpu', () => {
    expect(reportCpu('Reverse', REVERSE, maxed(REVERSE))).toBeLessThan(25);
  });
});
