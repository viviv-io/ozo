import { describe, expect, it } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { dbToGain } from '../core';
import { SR, cpuPercent, effectContract, finite, make, maxSecondDiff, maxed, mean, noise, peak, run, sine } from '../testkit';
import { HALFBAND, HALFBAND_TAPS } from './crushkit';
import { tone } from './crushmeasure';
import { FOLD, FoldDsp, foldCurve, sineFold, triFold } from './fold';

effectContract(FOLD);

function dsp(values: Record<string, number>, ms = 20): FoldDsp {
  const d = new FoldDsp(SR, ms);
  for (const p of FOLD.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}

describe('fold maths', () => {
  it('the folds stay within ±1 for any input, every shape and stage count', () => {
    for (const shape of [0, 0.5, 1]) for (const stages of [1, 1.5, 2, 3.25, 4]) for (const g of [1, 4, 31.6]) {
      for (let x = -3; x <= 3; x += 0.001) expect(Math.abs(foldCurve(x, g, stages, shape))).toBeLessThanOrEqual(1 + 1e-12);
    }
    expect(triFold(0.5)).toBeCloseTo(0.5, 12);
    expect(triFold(1.5)).toBeCloseTo(0.5, 12); // mirrored at 1
    expect(triFold(-2.5)).toBeCloseTo(0.5, 12);
    expect(sineFold(1)).toBeCloseTo(1, 12);
  });

  it('the effect output stays bounded at max drive and stages on loud noise', () => {
    const y = run(make(FOLD, { drive: 30, stages: 4, shape: 1 }), noise(SR, 1, 3));
    expect(peak(y.l)).toBeLessThan(1.3); // the halfband's ringing is the only overshoot
  });

  it('is symmetric with bias 0 (odd: -x gives -y) and has no even harmonics; bias brings them in', () => {
    for (const shape of [0, 1]) {
      const v = { drive: 12, stages: 2.3, shape };
      const x = sine(SR / 2, 220, 0.6), nx = x.map((s) => -s);
      const a = run(dsp(v), x).l, b = run(dsp(v), nx).l;
      for (let i = 0; i < a.length; i++) expect(a[i]! + b[i]!).toBeCloseTo(0, 5);
      const tail = a.subarray(SR / 8);
      expect(tone(tail, 440)).toBeLessThan(1e-3);
      const biased = run(dsp({ ...v, bias: 0.3 }), x).l.subarray(SR / 8);
      expect(tone(biased, 440)).toBeGreaterThan(0.02);
      expect(Math.abs(mean(biased))).toBeLessThan(0.01); // DC blocked
    }
    for (let x = -2; x <= 2; x += 0.01) expect(foldCurve(-x, 3, 2.5, 0.3)).toBeCloseTo(-foldCurve(x, 3, 2.5, 0.3), 12);
  });

  it('the halfband is symmetric, unity at DC, and 2x oversampling cuts the aliases a plain fold makes', () => {
    for (let i = 0; i < HALFBAND_TAPS; i++) expect(HALFBAND[i]).toBeCloseTo(HALFBAND[HALFBAND_TAPS - 1 - i]!, 15);
    expect(HALFBAND.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const db = (f: number): number => {
      let re = 0, im = 0;
      HALFBAND.forEach((h, k) => { re += h * Math.cos(2 * Math.PI * f * k); im -= h * Math.sin(2 * Math.PI * f * k); });
      return 20 * Math.log10(Math.hypot(re, im));
    };
    for (let f = 0; f <= 0.18; f += 0.01) expect(Math.abs(db(f))).toBeLessThan(0.1);
    expect(db(0.25)).toBeCloseTo(-6.02, 1);
    for (let f = 0.35; f <= 0.5; f += 0.005) expect(db(f)).toBeLessThan(-75);
    // A 5 kHz sine folded hard: its 45 kHz harmonic folds back to 3 kHz at 48 kHz unless oversampled.
    const x = sine(SR / 2, 5000, 0.5), g = dbToGain(12);
    const naive = x.map((s) => foldCurve(s, g, 1, 1));
    const os = run(dsp({ drive: 12, shape: 1 }), x).l;
    const alias = (y: Float32Array): number => tone(y.subarray(SR / 8), 3000);
    console.log(`fold alias at 3 kHz: plain ${alias(naive).toExponential(2)}, 2x ${alias(os).toExponential(2)}`);
    expect(alias(os)).toBeLessThan(alias(naive) * 0.3);
    expect(tone(os.subarray(SR / 8), 5000)).toBeGreaterThan(0.1); // the fundamental survives
  });

  it('drive and stage changes glide: no zipper, unlike an unsmoothed twin', () => {
    const x = sine(SR / 2, 110, 0.5);
    const z = (ms: number, id: string, from: number, to: number): number => {
      const d = dsp({ drive: 0, stages: 1, [id]: from }, ms);
      return maxSecondDiff(run(d, x, x, (b) => { if (b === 60) d.setParam(id, to); }).l, 40 * 128);
    };
    expect(z(20, 'drive', 0, 18)).toBeLessThan(z(0, 'drive', 0, 18) * 0.3);
    const d = (ms: number): number => {
      const f = dsp({ drive: 4, stages: 1 }, ms);
      return maxSecondDiff(run(f, x, x, (b) => { if (b === 60) f.setParam('stages', 3); }).l, 40 * 128);
    };
    expect(d(20)).toBeLessThan(d(0) * 0.5);
  });

  it('reset clears the state', () => {
    const v = { drive: 14, stages: 2.6, bias: 0.4, shape: 1 };
    const x = noise(8192, 0.5, 4);
    const f = dsp(v); run(f, noise(8192, 0.7, 11)); f.reset();
    expect(Array.from(run(f, x).l)).toEqual(Array.from(run(dsp(v), x).l));
  });

  it('prints CPU at defaults and at max', () => {
    const def = cpuPercent(FOLD), max = cpuPercent(FOLD, maxed(FOLD));
    console.log(`fold CPU: defaults ${def.toFixed(2)}%, max ${max.toFixed(2)}% of one core`);
    expect(finite(run(make(FOLD, maxed(FOLD)), noise(4096)).l)).toBe(true);
  });
});
