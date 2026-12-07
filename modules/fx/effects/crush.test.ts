import { describe, expect, it } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { OnePole } from '../core';
import { SR, cpuPercent, effectContract, finite, make, maxed, noise, rms, run, sine } from '../testkit';
import { CRUSH, CrushDsp } from './crush';
import { quantise, stepFor } from './crushkit';
import { corr, levels, maxRmsJump, ramp, tone, variance, zeroCrossHz } from './crushmeasure';

effectContract(CRUSH);

/** A DSP with values set and snapped, optionally unsmoothed (ms 0) for the zipper comparison. */
function dsp(values: Record<string, number>, ms = 20): CrushDsp {
  const d = new CrushDsp(SR, ms);
  for (const p of CRUSH.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
const clean = { bits: 24, rate: 48000 };

describe('crush maths', () => {
  it('N whole bits give exactly 2^N levels on a ramp', () => {
    for (let n = 1; n <= 16; n++) {
      const r = ramp(2 ** n * 16);
      expect(levels(Array.from(r, (x) => quantise(x, stepFor(n))))).toBe(2 ** n);
    }
  });

  it('the level count grows monotonically with fractional bits, and silence stays silent', () => {
    const r = ramp(1 << 14);
    let prev = 0;
    const seen: number[] = [];
    for (let b = 1; b <= 10.001; b += 0.05) {
      const c = levels(Array.from(r, (x) => quantise(x, stepFor(b))));
      expect(c).toBeGreaterThanOrEqual(prev);
      prev = c; seen.push(c);
    }
    expect(new Set(seen).size).toBeGreaterThan(10 * 2); // fractional bits land between the whole-bit counts
    expect(quantise(0, stepFor(1))).toBe(0);
    expect(quantise(0, stepFor(5.37))).toBe(0);
  });

  it('TPDF dither decorrelates the error from the signal and has the right variance', () => {
    const x = sine(SR, 441, 0.4);
    const bits = 6, step = stepFor(bits);
    const err = (dither: number): Float32Array => run(dsp({ ...clean, bits, dither, listen: 1 }), x).l.subarray(SR / 4);
    const xs = x.subarray(SR / 4);
    const sq = (a: Float32Array): Float32Array => a.map((v) => v * v);
    const none = err(0), tpdf = err(1);
    // TPDF: total error variance = step^2/12 (rounding) + step^2/6 (dither) = step^2/4.
    expect(variance(tpdf) / (step * step / 4)).toBeGreaterThan(0.9);
    expect(variance(tpdf) / (step * step / 4)).toBeLessThan(1.1);
    expect(Math.abs(corr(tpdf, xs))).toBeLessThan(0.02);
    // Noise modulation: without dither the error's power follows the signal; with TPDF it does not.
    expect(Math.abs(corr(sq(tpdf), sq(xs)))).toBeLessThan(0.03);
    expect(Math.abs(corr(sq(none), sq(xs)))).toBeGreaterThan(Math.abs(corr(sq(tpdf), sq(xs))) * 3);
  });

  it('noise shaping moves the error up: less of it in the lows than plain TPDF', () => {
    const x = sine(SR, 441, 0.4);
    const lowRms = (dither: number): number => {
      const e = run(dsp({ ...clean, bits: 6, dither, listen: 1 }), x).l.subarray(SR / 4);
      const lp = new OnePole(SR, 2000);
      return rms(e.map((v) => lp.lp(v)));
    };
    expect(lowRms(2)).toBeLessThan(lowRms(1) * 0.6);
  });

  it('the rate hold aliases on purpose: 7 kHz held at 8 kHz sounds at 1 kHz (and 5 kHz at 3 kHz)', () => {
    const held = (hz: number, aa = 0): Float32Array => run(dsp({ bits: 24, rate: 8000, antiAlias: aa }), sine(SR, hz, 0.5)).l.subarray(SR / 10);
    const a = held(7000);
    expect(zeroCrossHz(a)).toBeGreaterThan(990);
    expect(zeroCrossHz(a)).toBeLessThan(1010);
    expect(tone(a, 1000)).toBeGreaterThan(0.4);
    const b = held(5000);
    expect(tone(b, 3000)).toBeGreaterThan(0.2);
    expect(tone(b, 3000)).toBeGreaterThan(tone(b, 2500) * 20);
    // More pairs (drafted by the local model, checked): 3 kHz at 4 kHz -> 1 kHz, 10 kHz at 11025 Hz -> 1025 Hz
    // (a period of 4.35 samples, so the hold clock is fractional), 1 kHz at 1500 Hz -> 500 Hz.
    for (const [f, rate, alias] of [[3000, 4000, 1000], [10000, 11025, 1025], [1000, 1500, 500]] as const) {
      const y = run(dsp({ bits: 24, rate }), sine(SR, f, 0.5)).l.subarray(SR / 10);
      expect(tone(y, alias)).toBeGreaterThan(0.1);
      expect(tone(y, alias)).toBeGreaterThan(tone(y, alias * 1.3) * 10);
    }
    // The pre-filter takes the alias down by more than 20 dB.
    expect(tone(held(7000, 1), 1000)).toBeLessThan(tone(a, 1000) * 0.1);
  });

  it('jitter wobbles the hold clock (no jitter: every hold is exactly 6 samples at 8 kHz)', () => {
    const raw = (jitter: number): Set<number> => {
      const d = dsp({ bits: 24, rate: 8000, jitter });
      const x = noise(SR / 4, 0.5, 9);
      const y = run(d, x).l;
      const lens = new Set<number>(); let len = 1, first = true;
      for (let i = 1001; i < y.length; i++) {
        // A new hold value shows as a jump far bigger than the DC blocker's slow drift (the first run is partial).
        if (Math.abs(y[i]! - y[i - 1]!) > 1e-3) { if (!first) lens.add(len); first = false; len = 1; } else len++;
      }
      return lens;
    };
    expect([...raw(0)].every((n) => n % 6 === 0)).toBe(true);
    expect(raw(1).size).toBeGreaterThan(3);
  });

  it('bits and rate changes glide: the error level changes evenly, unlike an unsmoothed twin', () => {
    const x = noise(SR, 0.5, 5);
    const stepAt = (ms: number, id: string, from: number, to: number): number => {
      const d = dsp({ ...clean, [id]: from, listen: 1 }, ms);
      const y = run(d, x, x, (b) => { if (b === 100) d.setParam(id, to); }).l;
      return maxRmsJump(y.subarray(90 * 128), 64);
    };
    expect(stepAt(20, 'bits', 3, 12)).toBeLessThan(stepAt(0, 'bits', 3, 12) * 0.4);
    expect(stepAt(20, 'bits', 12, 3)).toBeLessThan(stepAt(0, 'bits', 12, 3) * 0.4);
    const s = sine(SR, 600, 0.5);
    const rateAt = (ms: number): number => {
      const d = dsp({ bits: 24, rate: 2000, listen: 1 }, ms);
      return maxRmsJump(run(d, s, s, (b) => { if (b === 100) d.setParam('rate', 20000); }).l.subarray(90 * 128), 64);
    };
    expect(rateAt(20)).toBeLessThan(rateAt(0) * 0.5);
  });

  it('error only plus Crushed sums back to the input (at error 0)', () => {
    const x = noise(4096, 0.5, 2);
    const y = run(dsp({ bits: 4, rate: 6000 }), x).l, e = run(dsp({ bits: 4, rate: 6000, listen: 1 }), x).l;
    // Both pass the same DC blocker, which is linear, so crushed - error = blocked input.
    const ref = run(dsp({ ...clean }), x).l;
    let worst = 0; for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(y[i]! - e[i]! - ref[i]!));
    expect(worst).toBeLessThan(1e-4);
  });

  it('reset clears the state: the same input after reset gives the same output as a fresh one', () => {
    const v = { bits: 5.5, dither: 2, rate: 3000, antiAlias: 1, jitter: 0.5 };
    const x = noise(8192, 0.5, 4);
    const d = dsp(v); run(d, noise(8192, 0.7, 11)); d.reset();
    const a = run(d, x).l, b = run(dsp(v), x).l;
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('prints CPU at defaults and at max', () => {
    const def = cpuPercent(CRUSH), max = cpuPercent(CRUSH, maxed(CRUSH, { rate: 4000 }));
    console.log(`crush CPU: defaults ${def.toFixed(2)}%, max ${max.toFixed(2)}% of one core`);
    expect(finite(run(make(CRUSH, maxed(CRUSH)), noise(4096)).l)).toBe(true);
  });
});
