import { describe, expect, it } from 'bun:test';
import { ROOM } from './room';
import { effectContract, impulse, make, maxed, maxSecondDiff, noise, peak, run, SR, sine } from '../testkit';
import { corr, firstAbove, reportCpu, rt60 } from './spatial-testutil';

effectContract(ROOM);

describe('Room specifics', () => {
  for (const [mode, name] of [[0, 'Plate'], [1, 'Room']] as const) {
    it(`${name}: measured RT60 roughly matches decay`, () => {
      for (const decay of [0.6, 2.5]) {
        const out = run(make(ROOM, { mode, decay, damping: 0, size: 0.6, predelay: 0 }), impulse(Math.round(SR * (decay * 2.5 + 0.5))));
        const ir = out.l.map((v, i) => v + out.r[i]!);
        const t = rt60(ir);
        expect(t).toBeGreaterThan(decay * 0.7);
        expect(t).toBeLessThan(decay * 1.35);
      }
    });

    it(`${name}: stays bounded with every param at max for loud noise`, () => {
      const d = make(ROOM, maxed(ROOM, { mode, damping: 0 }));
      const out = run(d, noise(SR * 4, 0.9, 31), noise(SR * 4, 0.9, 32));
      expect(Math.max(peak(out.l), peak(out.r))).toBeLessThan(8);
    });

    it(`${name}: stereo output is decorrelated`, () => {
      const out = run(make(ROOM, { mode }), noise(SR, 0.5, 33));
      expect(Math.abs(corr(out.l.subarray(SR / 4), out.r.subarray(SR / 4)))).toBeLessThan(0.5);
    });
  }

  it('pre-delay moves the onset by exactly its time', () => {
    for (const mode of [0, 1]) {
      const onset = (pre: number) => firstAbove(run(make(ROOM, { predelay: pre, mode }), impulse(SR / 2)).l, 1e-4);
      const a = onset(0), b = onset(80);
      expect(a).toBeLessThan(0.03 * SR); // the first reflections come within 30 ms
      expect(Math.abs(b - a - 0.08 * SR)).toBeLessThanOrEqual(2);
    }
  });

  it('sweeping size, decay, damping and mode is click-free', () => {
    const d = make(ROOM, { decay: 1 });
    const out = run(d, sine(SR * 3, 220, 0.5).map((v, i) => v * Math.min(1, i / 2400)), undefined, (b) => {
      if (b % 75 === 0) { const o = (b / 75) % 2; d.setParam('size', o ? 0.1 : 0.9); d.setParam('damping', o ? 0.9 : 0.1); d.setParam('decay', o ? 4 : 0.5); }
      if (b % 150 === 0) d.setParam('mode', (b / 150) % 2);
    });
    const pk = peak(out.l.subarray(SR / 2));
    expect(maxSecondDiff(out.l, SR / 2)).toBeLessThan(pk * 0.03);
  });

  it('cpu', () => {
    for (const mode of [0, 1]) {
      expect(reportCpu(`Room (${mode ? 'Room' : 'Plate'})`, ROOM, maxed(ROOM, { mode }), { mode })).toBeLessThan(25);
    }
  });
});
