import { describe, expect, it } from 'bun:test';
import { SYNC_LABELS } from '../core';
import { SR, cpuPercent, effectContract, finite, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';
import { PHASER } from './phaser';

effectContract(PHASER);

const PH = 1, FL = 0, TZ = 2;
/** Steady-state level of a sine through a static setting (depth 0, no feedback). */
const level = (hz: number, v: Record<string, number>): number => rms(run(make(PHASER, { depth: 0, feedback: 0, ...v }), sine(SR / 2, hz, 0.5)).l.subarray(SR / 4));

describe('phaser', () => {
  it('4 stages notch at 0.414 and 2.414 times the centre, and the notches move with the centre', () => {
    const open = level(1000, { mode: PH, centre: 1000 });
    expect(open).toBeGreaterThan(0.3);
    expect(level(414.2, { mode: PH, centre: 1000 })).toBeLessThan(open * 0.05);
    expect(level(2414, { mode: PH, centre: 1000 })).toBeLessThan(open * 0.05);
    // Move the centre an octave up: 414 Hz is open again and the notch is at 828 Hz.
    expect(level(414.2, { mode: PH, centre: 2000 })).toBeGreaterThan(0.2);
    expect(level(828.4, { mode: PH, centre: 2000 })).toBeLessThan(open * 0.05);
  });

  it('8 stages put the notches somewhere else', () => {
    expect(level(414.2, { mode: PH, centre: 1000, stages: 2 })).toBeGreaterThan(0.1);
    expect(level(668.2, { mode: PH, centre: 1000, stages: 2 })).toBeLessThan(0.02);
  });

  it('the LFO sweeps the notches over time', () => {
    const out = run(make(PHASER, { mode: PH, centre: 1000, depth: 1, rate: 1, feedback: 0 }), sine(SR * 2, 1000, 0.5)).l;
    const win = SR / 50, env: number[] = [];
    for (let i = SR / 2; i + win <= out.length; i += win) env.push(rms(out.subarray(i, i + win)));
    expect(Math.min(...env)).toBeLessThan(0.2 * Math.max(...env));
  });

  it('flanger notches at odd multiples of half the comb frequency', () => {
    // Centre 1000 Hz = 1 ms delay: notches at 500, 1500 Hz; 1000 Hz passes.
    expect(level(1000, { mode: FL, centre: 1000 })).toBeGreaterThan(0.3);
    expect(level(500, { mode: FL, centre: 1000 })).toBeLessThan(0.02);
    expect(level(1500, { mode: FL, centre: 1000 })).toBeLessThan(0.02);
  });

  it('through-zero passes the signal whole when the sweep sits at the reference', () => {
    expect(level(500, { mode: TZ, centre: 1000 })).toBeGreaterThan(0.33);
  });

  it('synced rate: a 1/4 note at 120 BPM is 2 Hz', () => {
    const d = make(PHASER, { mode: PH, centre: 1000, depth: 1, feedback: 0, sync: SYNC_LABELS.indexOf('1/4') + 1 });
    d.setTempo!(120);
    const out = run(d, sine(SR * 2, 1000, 0.5)).l;
    // Count envelope dips: both notches (0.414 and 2.414 x the swept corner) cross 1000 Hz twice per LFO cycle.
    const win = SR / 200, env: number[] = [];
    for (let i = 0; i + win <= out.length; i += win) env.push(rms(out.subarray(i, i + win)));
    const lo = Math.min(...env), hi = Math.max(...env), thr = lo + 0.2 * (hi - lo);
    let dips = 0; for (let k = 1; k < env.length; k++) if (env[k]! < thr && env[k - 1]! >= thr) dips++;
    expect(dips).toBeGreaterThanOrEqual(15); // 2 s at 2 Hz = 4 cycles, 4 dips each
    expect(dips).toBeLessThanOrEqual(17);
  });

  it('feedback at the limit in either polarity stays bounded and dies away', () => {
    for (const mode of [PH, FL, TZ]) for (const fb of [-0.95, 0.95]) {
      const d = make(PHASER, { mode, feedback: fb, depth: 1, rate: 3, centre: 4000 });
      const out = run(d, noise(SR * 2, 0.9, 4));
      expect(finite(out.l)).toBe(true);
      expect(peak(out.l)).toBeLessThan(4);
      const tail = run(d, new Float32Array(SR * 2));
      expect(peak(tail.l.subarray(SR))).toBeLessThan(0.01);
    }
  });

  it('stepping params mid-sine does not zip', () => {
    const steps: [string, number][] = [['centre', 2000], ['depth', 0.2], ['stages', 3], ['mode', 0], ['mode', 2], ['feedback', -0.8], ['phase', 0], ['rate', 5], ['sync', 9]];
    for (const [id, v] of steps) {
      const d = make(PHASER, { feedback: 0.3 });
      const out = run(d, sine(SR, 220, 0.5), undefined, (b) => { if (b === 150) d.setParam(id, v); });
      for (const ch of [out.l, out.r]) expect(maxSecondDiff(ch, 4096)).toBeLessThan(0.005); // 1% of the 0.5 amplitude
    }
  });

  it('reports CPU', () => {
    const def = cpuPercent(PHASER), max = cpuPercent(PHASER, maxed(PHASER, { mode: PH }));
    console.log(`CPU phaser: ${def.toFixed(2)}% default (4 stages), ${max.toFixed(2)}% max (12 stages)`);
    expect(Number.isFinite(max)).toBe(true); // wall-clock figure: printed for the README, not asserted (noisy on a busy machine)
  });
});
