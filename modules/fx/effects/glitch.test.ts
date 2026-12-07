import { describe, expect, it } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { SR, cpuPercent, effectContract, finite, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';
import { corr, zeroCrossHz } from './crushmeasure';
import { GLITCH, GlitchDsp } from './glitch';

effectContract(GLITCH);

function dsp(values: Record<string, number>, bpm = 120): GlitchDsp {
  const d = new GlitchDsp(SR);
  d.setTempo(bpm);
  for (const p of GLITCH.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  d.reset(); // picks up the tempo for the first slice
  return d;
}
const onlyRepeat = { chance: 1, repeat: 1, rateDrop: 0, bitDrop: 0, stutter: 0 };

describe('glitch', () => {
  it('is deterministic for a seed, and another seed gives another pattern', () => {
    const x = noise(SR * 2, 0.5, 6);
    const v = { chance: 0.8, seed: 42 };
    const a = run(dsp(v), x).l, b = run(dsp(v), x).l, c = run(dsp({ ...v, seed: 43 }), x).l;
    expect(Array.from(a)).toEqual(Array.from(b));
    let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i]! - c[i]!));
    expect(diff).toBeGreaterThan(0.1);
  });

  it('a repeat plays back the slice just heard, one tempo-synced slice later (1/16 at 120 BPM = 6000 samples)', () => {
    for (const [bpm, len] of [[120, 6000], [90, 8000]] as const) {
      const x = noise(SR * 2, 0.5, 8);
      const y = run(dsp(onlyRepeat, bpm), x).l;
      // The first boundary is at `len`; the repeated slice runs to 2 * len (skip the 3 ms crossfade in).
      const out = y.subarray(len + 200, 2 * len), before = x.subarray(200, len), now = x.subarray(len + 200, 2 * len);
      expect(corr(out, before)).toBeGreaterThan(0.99);
      expect(Math.abs(corr(out, now))).toBeLessThan(0.05);
    }
  });

  it('every jump is crossfaded: repeats and stutters on a sine leave no clicks', () => {
    const x = sine(SR * 4, 220, 0.5);
    const y = run(dsp({ ...onlyRepeat, chance: 0.9, stutter: 1, seed: 7 }), x).l;
    // A raw jump between two points of a 0.5 sine is up to 1.0 in one sample; a 3 ms crossfade keeps the second
    // difference within a few thousandths (the sine's own is 0.0004).
    expect(maxSecondDiff(y, 64)).toBeLessThan(0.01);
    expect(rms(y.map((v, i) => v - x[i]!))).toBeGreaterThan(0.1); // and it did glitch
  });

  it('rate and bit drops crunch only inside their slices', () => {
    const x = sine(SR * 2, 330, 0.5);
    const drop = run(dsp({ chance: 1, repeat: 0, rateDrop: 1, bitDrop: 0 }), x).l;
    const bits = run(dsp({ chance: 1, repeat: 0, rateDrop: 0, bitDrop: 1 }), x).l;
    // chance 0 is a clean pass (only the DC blocker); the drops differ from it.
    const none = run(dsp({ chance: 0 }), x).l;
    expect(corr(none.subarray(SR / 2), x.subarray(SR / 2))).toBeGreaterThan(0.999);
    const err = (y: Float32Array): number => rms(y.subarray(SR / 2).map((v, i) => v - none[i + SR / 2]!));
    expect(err(drop)).toBeGreaterThan(0.01);
    expect(err(bits)).toBeGreaterThan(0.01);
  });

  it('tape stop glides to zero click-free, pitch falling, then spins back to live', () => {
    const x = sine(SR * 3, 440, 0.5);
    const d = dsp({ chance: 0, stopTime: 0.4 });
    const stopAt = Math.round((SR * 0.5) / 128), goAt = Math.round((SR * 1.5) / 128);
    const y = run(d, x, x, (b) => { if (b === stopAt) d.setParam('stop', 1); if (b === goAt) d.setParam('stop', 0); }).l;
    expect(maxSecondDiff(y)).toBeLessThan(0.005); // no step anywhere, including the return to live
    // Pitch falls during the stop: the zero-crossing rate in the second half of the glide is well below 440.
    const s0 = stopAt * 128;
    expect(zeroCrossHz(y.subarray(s0 + SR * 0.2, s0 + SR * 0.3))).toBeLessThan(300);
    expect(peak(y.subarray(s0 + SR * 0.45, goAt * 128))).toBeLessThan(1e-3); // stopped is silent
    // Back to live: after the spin-up and its crossfade the output follows the input again.
    const back = goAt * 128 + SR * 0.6;
    expect(corr(y.subarray(back, back + SR / 4), x.subarray(back, back + SR / 4))).toBeGreaterThan(0.999);
  });

  it('busiest settings without the stop: bounded on 10 s of loud noise, and the tail dies', () => {
    const d = make(GLITCH, maxed(GLITCH, { stop: 0, slice: 0, stutter: 1 }));
    const y = run(d, noise(SR * 10, 0.9, 7), noise(SR * 10, 0.9, 8));
    expect(finite(y.l) && finite(y.r)).toBe(true);
    expect(Math.max(peak(y.l), peak(y.r))).toBeLessThan(2);
    const tail = run(d, new Float32Array(SR * 2));
    expect(peak(tail.l.subarray(SR))).toBeLessThan(1e-3);
  });

  it('reset clears the state', () => {
    const v = { chance: 0.9, stutter: 0.7, seed: 5 };
    const x = noise(SR, 0.5, 4);
    const d = dsp(v); run(d, noise(SR, 0.7, 11)); d.reset();
    expect(Array.from(run(d, x).l)).toEqual(Array.from(run(dsp(v), x).l));
  });

  it('prints CPU at defaults and at max', () => {
    const def = cpuPercent(GLITCH), max = cpuPercent(GLITCH, maxed(GLITCH, { stop: 0, slice: 0 }));
    console.log(`glitch CPU: defaults ${def.toFixed(2)}%, busiest (chance 1, 1/32 slices, all drops) ${max.toFixed(2)}% of one core`);
    expect(finite(run(make(GLITCH, maxed(GLITCH)), noise(4096)).l)).toBe(true);
  });
});
