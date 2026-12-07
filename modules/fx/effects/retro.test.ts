import { describe, expect, it } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { SR, effectContract, finite, maxSecondDiff, mean, noise, peak, rms, run, sine } from '../testkit';
import { CLEAN, PROFILES, RETRO, RETRO_MODES, RETRO_PRESETS, RetroDsp, lofiProfile, retroProfile } from './retro';

effectContract(RETRO);

function dsp(values: Record<string, number>): RetroDsp {
  const d = new RetroDsp(SR);
  for (const p of RETRO.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
/** Level of a sine through the effect (the last half second, after the glide). */
const gainAt = (values: Record<string, number>, hz: number): number => {
  const y = run(dsp({ noise: 0, ...values }), sine(SR, hz, 0.1)).l.subarray(SR / 2);
  return rms(y) / (0.1 / Math.SQRT2);
};
const db = (g: number) => 20 * Math.log10(g);

describe('yesey retro', () => {
  it('Amount 0 is clean in every mode (within 0.5 dB at 1 kHz, no noise)', () => {
    for (let m = 0; m < RETRO_MODES.length; m++) {
      expect(Math.abs(db(gainAt({ mode: m, amount: 0 }, 1000)))).toBeLessThan(0.5);
      expect(retroProfile(m, 0)).toEqual({ ...CLEAN });
    }
  });

  it('Radio and Announcer cut the lows and the highs (AM band and telephone)', () => {
    for (const m of [0, 2]) {
      const mid = gainAt({ mode: m, amount: 1 }, 1000);
      expect(db(gainAt({ mode: m, amount: 1 }, 80) / mid)).toBeLessThan(-12);
      expect(db(gainAt({ mode: m, amount: 1 }, 10000) / mid)).toBeLessThan(-18);
    }
  });

  it('Gramophone is band limited, Vinyl keeps the band', () => {
    expect(db(gainAt({ mode: 1, amount: 1, wobble: 0 }, 12000) / gainAt({ mode: 1, amount: 1, wobble: 0 }, 1000))).toBeLessThan(-15);
    expect(Math.abs(db(gainAt({ mode: 4, amount: 1, wobble: 0 }, 5000) / gainAt({ mode: 4, amount: 1, wobble: 0 }, 1000)))).toBeLessThan(2);
  });

  it('Lofi walks clean, vinyl, tape, old band as the knob turns', () => {
    expect(lofiProfile(0)).toEqual({ ...CLEAN });
    expect(lofiProfile(1 / 3).crackle).toBeCloseTo(PROFILES.Vinyl.crackle, 5);
    expect(lofiProfile(2 / 3).hiss).toBeCloseTo(PROFILES.Tape.hiss, 5);
    // the top closes steadily as the knob turns
    let last = Infinity;
    for (let a = 0; a <= 1.0001; a += 0.05) { const lp = lofiProfile(a).lp; expect(lp).toBeLessThanOrEqual(last + 1e-6); last = lp; }
    expect(lofiProfile(1).lp).toBeLessThan(4500);
  });

  it('the noise bed follows the music and dies after it stops', () => {
    const d = dsp({ mode: 1, amount: 1 });
    const silent = run(d, new Float32Array(SR)).l;
    expect(peak(silent)).toBeLessThan(1e-4);
    const playing = run(d, sine(SR, 440, 0.3)).l;
    const after = run(d, new Float32Array(SR * 6)).l;
    expect(finite(playing)).toBe(true);
    expect(peak(after.subarray(after.length - SR / 2))).toBeLessThan(0.01);
  });

  it('crackle is there on Vinyl and repeatable for a seed', () => {
    const a = run(dsp({ mode: 4, amount: 1, seed: 3 }), sine(SR, 220, 0.2)).l;
    const b = run(dsp({ mode: 4, amount: 1, seed: 3 }), sine(SR, 220, 0.2)).l;
    const c = run(dsp({ mode: 4, amount: 1, seed: 4 }), sine(SR, 220, 0.2)).l;
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    const clean = run(dsp({ mode: 4, amount: 1, noise: 0 }), sine(SR, 220, 0.2)).l;
    let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i]! - clean[i]!));
    expect(diff).toBeGreaterThan(0.005);
  });

  it('wow bends the pitch on Gramophone and not at Wobble 0', () => {
    const zc = (y: Float32Array) => { const out: number[] = []; for (let i = 1; i < y.length; i++) if (y[i - 1]! < 0 && y[i]! >= 0) out.push(i); return out; };
    const spread = (y: Float32Array) => { const z = zc(y); const p = z.slice(1).map((v, i) => v - z[i]!); return Math.max(...p) - Math.min(...p); };
    const wob = run(dsp({ mode: 1, amount: 1, noise: 0, wobble: 2 }), sine(SR * 2, 1000, 0.2)).l.subarray(SR / 2);
    const still = run(dsp({ mode: 1, amount: 1, noise: 0, wobble: 0 }), sine(SR * 2, 1000, 0.2)).l.subarray(SR / 2);
    expect(spread(wob)).toBeGreaterThan(spread(still));
  });

  it('changing mode or amount mid-sine glides (no clicks)', () => {
    const x = sine(SR, 300, 0.3);
    const held = maxSecondDiff(run(dsp({ mode: 3, amount: 0.5, noise: 0, wobble: 0 }), x).l, SR / 4);
    const d = dsp({ mode: 3, amount: 0.5, noise: 0, wobble: 0 });
    const moved = run(d, x, x.slice(), (b) => { if (b === 150) { d.setParam('mode', 0); d.setParam('amount', 1); } }).l;
    expect(maxSecondDiff(moved, SR / 4)).toBeLessThan(held * 4 + 0.01);
  });

  it('every preset is in range and stays bounded on loud noise', () => {
    for (const p of RETRO_PRESETS) {
      for (const [k, v] of Object.entries(p.values)) { const s = RETRO.params.find((q) => q.id === k)!; expect(v).toBeGreaterThanOrEqual(s.min); expect(v).toBeLessThanOrEqual(s.max); }
      const y = run(dsp(p.values as Record<string, number>), noise(SR, 0.9, 2)).l;
      expect(finite(y)).toBe(true);
      expect(peak(y)).toBeLessThan(4);
      expect(Math.abs(mean(y))).toBeLessThan(0.02);
    }
  });
});
