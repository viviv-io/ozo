import { describe, expect, it } from 'bun:test';
import { SPACE, woodworth } from './space';
import { effectContract, impulse, make, maxed, maxSecondDiff, noise, rms, run, SR, sine } from '../testkit';
import { highRms, xcorrLag, reportCpu } from './spatial-testutil';

effectContract(SPACE);

describe('Space specifics', () => {
  it('Woodworth ITD at 90 degrees is about 0.66 ms', () => {
    const ms = woodworth(Math.PI / 2) * 1000;
    expect(ms).toBeGreaterThan(0.6); expect(ms).toBeLessThan(0.7);
  });

  it('ITD has the right sign and size at +-90 degrees', () => {
    for (const az of [90, -90]) {
      const d = make(SPACE, { azimuth: az, room: 0, distance: 1 });
      const out = run(d, noise(SR / 4, 0.5, 11));
      // lag of R relative to L: source on the right -> right ear first -> L lags R -> R leads (negative lag of L vs R)
      const lag = xcorrLag(out.r, out.l, 60); // positive: L arrives later than R
      const ms = (lag / SR) * 1000;
      if (az > 0) { expect(ms).toBeGreaterThan(0.55); expect(ms).toBeLessThan(0.75); }
      else { expect(ms).toBeLessThan(-0.55); expect(ms).toBeGreaterThan(-0.75); }
    }
  });

  it('centre ahead is balanced, no ITD', () => {
    const d = make(SPACE, { azimuth: 0, room: 0, distance: 1 });
    const out = run(d, noise(SR / 4, 0.5, 12));
    expect(xcorrLag(out.r, out.l, 60)).toBe(0);
    expect(Math.abs(rms(out.l) / rms(out.r) - 1)).toBeLessThan(0.01);
  });

  it('ILD darkens the far ear', () => {
    const d = make(SPACE, { azimuth: 90, room: 0, distance: 1 });
    const out = run(d, noise(SR / 2, 0.5, 13));
    const bright = (x: Float32Array) => highRms(x, 4000) / rms(x);
    expect(bright(out.l)).toBeLessThan(bright(out.r) * 0.8); // left is the far ear: duller overall
    expect(highRms(out.l, 4000)).toBeLessThan(highRms(out.r, 4000) * 0.25); // and its highs are >12 dB down
    expect(rms(out.l)).toBeLessThan(rms(out.r));
  });

  it('distance makes it quieter and darker', () => {
    const near = run(make(SPACE, { distance: 1, room: 0 }), noise(SR / 2, 0.5, 14));
    const far = run(make(SPACE, { distance: 15, room: 0 }), noise(SR / 2, 0.5, 14));
    expect(rms(far.l)).toBeLessThan(rms(near.l) * 0.25);
    expect(highRms(far.l, 6000) / rms(far.l)).toBeLessThan(highRms(near.l, 6000) / rms(near.l));
  });

  it('room adds a floor bounce at the right delay', () => {
    const d = make(SPACE, { distance: 1, room: 1 });
    const out = run(d, impulse(SR / 10));
    const want = Math.round(((Math.sqrt(1 + 9) - 1) / 343) * SR) + 1; // floor bounce, + the 1-sample read
    let at = 0, m = 0;
    for (let i = want - 30; i < want + 30; i++) if (Math.abs(out.l[i]!) > m) { m = Math.abs(out.l[i]!); at = i; }
    expect(Math.abs(at - want)).toBeLessThanOrEqual(8);
  });

  it('sweeping azimuth all the way round is click-free', () => {
    const d = make(SPACE, { room: 0, distance: 1 });
    const azs = [0, 90, 179, -179, -90, 0, 120, -60];
    const out = run(d, sine(SR * 2, 330, 0.5), sine(SR * 2, 330, 0.5), (b) => { if (b % 90 === 0) d.setParam('azimuth', azs[(b / 90) % azs.length]!); });
    // A 330 Hz sine at 0.5 has a second difference of 0.5 * w^2 ~ 0.0009; allow 1% of the amplitude on top.
    expect(maxSecondDiff(out.l, 512)).toBeLessThan(0.005 + 0.002);
    expect(maxSecondDiff(out.r, 512)).toBeLessThan(0.005 + 0.002);
  });

  it('sweeping elevation and distance is click-free', () => {
    const d = make(SPACE, { azimuth: 30, room: 0.5 });
    const out = run(d, sine(SR * 2, 330, 0.5), sine(SR * 2, 330, 0.5), (b) => {
      if (b % 60 === 0) { d.setParam('elevation', (b / 60) % 2 ? 80 : -40); d.setParam('distance', (b / 60) % 2 ? 12 : 0.6); }
    });
    expect(maxSecondDiff(out.l, 512)).toBeLessThan(0.007);
  });

  it('cpu', () => {
    expect(reportCpu('Space', SPACE, maxed(SPACE))).toBeLessThan(25);
  });
});
