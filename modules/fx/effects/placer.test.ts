import { describe, expect, it } from 'bun:test';
import { geometry, IMAGES, imageCoord, PLACER, reflections } from './placer';
import { effectContract, impulse, make, maxed, maxSecondDiff, peak, rms, run, SR, sine } from '../testkit';
import { firstAbove, reportCpu } from './spatial-testutil';

effectContract(PLACER);

describe('Placer specifics', () => {
  it('image coordinates mirror across the walls', () => {
    expect(imageCoord(0, 10, 3)).toBe(3);
    expect(imageCoord(-1, 10, 3)).toBe(-3);   // across x = 0
    expect(imageCoord(1, 10, 3)).toBe(17);    // across x = 10
    expect(imageCoord(2, 10, 3)).toBe(23);
    expect(imageCoord(-2, 10, 3)).toBe(-17);
    expect(IMAGES.length).toBe(16);
  });

  it('every reflection arrives after the direct sound, louder ones first-order', () => {
    const g = geometry(3, 0.4, 0.4);
    const direct = 3 / 343;
    for (const r of reflections(g, 0.3)) {
      expect(r.delay).toBeGreaterThan(direct);
      expect(r.gain).toBeLessThan(1 / 3);
    }
  });

  it('reflection times grow with distance', () => {
    const arrivals = (dist: number) => reflections(geometry(dist, 0.4, 0.4), 0.3).map((r) => r.delay);
    const near = arrivals(1), far = arrivals(8);
    // The first reflection, and the floor bounce, come later for a farther source.
    expect(Math.min(...far)).toBeGreaterThan(Math.min(...near));
    expect(far[4]!).toBeGreaterThan(near[4]!);
    // In the audio too: with the direct off, the first reflection lands later.
    const first = (dist: number) => {
      const out = run(make(PLACER, { distance: dist, direct: 0, reflections: 1 }), impulse(SR / 2));
      return firstAbove(out.l.map((v, i) => Math.abs(v) + Math.abs(out.r[i]!)), 1e-3);
    };
    expect(first(8)).toBeGreaterThan(first(1));
  });

  it('the direct sound arrives at distance / c with 1/r level', () => {
    const out = run(make(PLACER, { distance: 4, reflections: 0, absorb: 0 }), impulse(SR / 4));
    const at = firstAbove(out.l, 1e-3);
    expect(Math.abs(at - Math.round((4 / 343) * SR))).toBeLessThanOrEqual(1);
    const energy = out.l.subarray(at - 2, at + 40).reduce((a, v) => a + v, 0); // DC gain of the air filter is 1
    expect(energy).toBeCloseTo(0.25, 2);
  });

  it('side reflections pan to their side', () => {
    const g = geometry(3, 0.6, 0.4);
    const rs = reflections(g, 0.3);
    expect(rs[0]!.pan).toBeLessThan(-0.5); // left wall image
    expect(rs[1]!.pan).toBeGreaterThan(0.5); // right wall image
    // Audio: with width 1, the left-wall tap is louder on the left.
    const out = run(make(PLACER, { distance: 3, room: 0.6, direct: 0, width: 1 }), impulse(SR / 4));
    const t = Math.round(rs[0]!.delay * SR);
    const win = (x: Float32Array) => rms(x.subarray(t - 2, t + 30));
    expect(win(out.l)).toBeGreaterThan(win(out.r));
  });

  it('no late tail: silent after the last reflection', () => {
    const out = run(make(PLACER, maxed(PLACER)), impulse(SR));
    expect(peak(out.l.subarray(Math.round(0.45 * SR)))).toBeLessThan(1e-6);
  });

  it('sweeping distance, room and width is click-free', () => {
    const d = make(PLACER, {});
    const out = run(d, sine(SR * 2, 220, 0.5).map((v, i) => v * Math.min(1, i / 2400)), undefined, (b) => {
      if (b % 60 === 0) { const o = (b / 60) % 2; d.setParam('distance', o ? 12 : 0.8); d.setParam('room', o ? 0.9 : 0.1); d.setParam('width', o ? 0 : 1); }
    });
    const pk = peak(out.l.subarray(SR / 4));
    expect(maxSecondDiff(out.l, SR / 4)).toBeLessThan(pk * 0.02);
  });

  it('cpu', () => {
    expect(reportCpu('Placer', PLACER, maxed(PLACER))).toBeLessThan(25);
  });
});
