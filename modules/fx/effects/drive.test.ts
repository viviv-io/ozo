import { describe, expect, it } from 'bun:test';
import { DRIVE } from './drive';
import { SR, cpuPercent, effectContract, make, maxSecondDiff, mean, maxed, rms, run, sine } from '../testkit';

effectContract(DRIVE);

/** Amplitude of one frequency (Goertzel), over the whole buffer. */
function tone(x: Float32Array, hz: number): number {
  const w = (2 * Math.PI * hz) / SR, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const s = x[i]! + c * s1 - s2; s2 = s1; s1 = s; }
  return (2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2))) / x.length;
}
/** Residual after removing the best-fitting scaled copy of the input: how much the shaper changed the waveform. */
function distortion(inp: Float32Array, out: Float32Array): number {
  let xy = 0, xx = 0;
  for (let i = 0; i < inp.length; i++) { xy += inp[i]! * out[i]!; xx += inp[i]! * inp[i]!; }
  const a = xy / xx; const e = new Float32Array(inp.length);
  for (let i = 0; i < inp.length; i++) e[i] = out[i]! - a * inp[i]!;
  return rms(e) / (rms(out) || 1);
}

describe('drive', () => {
  it('bias leaves no DC after the blocker, in every mode', () => {
    for (let mode = 0; mode < 4; mode++) {
      const out = run(make(DRIVE, { mode, bias: 1, drive: 18 }), sine(SR * 2, 110, 0.5));
      expect(Math.abs(mean(out.l.subarray(SR)))).toBeLessThan(0.003);
    }
  });

  it('fold and crush change the spectrum; soft at 0 dB drive barely does', () => {
    const x = sine(SR, 220, 0.5);
    const skip = (o: { l: Float32Array }) => o.l.subarray(SR / 4);
    const xs = x.subarray(SR / 4);
    const soft0 = distortion(xs, skip(run(make(DRIVE, { mode: 0, drive: 0, oversample: 0 }), x)));
    const fold = distortion(xs, skip(run(make(DRIVE, { mode: 2, drive: 18, oversample: 0 }), x)));
    const crush = distortion(xs, skip(run(make(DRIVE, { mode: 3, drive: 0, bits: 3, crushHz: 4000 }), x)));
    console.log(`drive distortion: soft@0dB ${soft0.toFixed(3)}, fold ${fold.toFixed(3)}, crush ${crush.toFixed(3)}`);
    expect(soft0).toBeLessThan(0.05);
    expect(fold).toBeGreaterThan(0.2);
    expect(crush).toBeGreaterThan(0.1);
  });

  it('oversampling cuts aliasing of a high sine', () => {
    // A 5 kHz sine through a hard soft-clip: its 7th harmonic (35 kHz) aliases to 13 kHz and the 9th (45 kHz) to
    // 3 kHz at 48 kHz. Oversampled, both are made above the base Nyquist and filtered out before decimation.
    const x = sine(SR, 5000, 0.8);
    const alias = (os: number) => {
      const o = run(make(DRIVE, { mode: 0, drive: 24, oversample: os, autoGain: 0 }), x).l.subarray(SR / 4);
      return tone(o, 13000) + tone(o, 3000);
    };
    const off = alias(0), x2 = alias(1), x4 = alias(2);
    console.log(`alias energy at 3k+13k: off ${off.toExponential(2)}, 2x ${x2.toExponential(2)}, 4x ${x4.toExponential(2)}`);
    expect(x2).toBeLessThan(off / 10);
    expect(x4).toBeLessThan(off / 10);
  });

  /** Max second difference of a run where `change` happens at block 150, minus the larger of the two held runs. */
  function zipperExcess(base: Record<string, number>, id: string, to: number, x: Float32Array): number {
    const held = (v: Record<string, number>) => maxSecondDiff(run(make(DRIVE, v), x).l.subarray(SR / 4));
    const ref = Math.max(held(base), held({ ...base, [id]: to }));
    const d = make(DRIVE, base);
    const out = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam(id, to); });
    return maxSecondDiff(out.l.subarray(SR / 4)) - ref;
  }

  it('a drive step mid-sine does not zipper', () => {
    const x = sine(SR, 200, 0.3);
    expect(zipperExcess({ drive: 0, oversample: 0, autoGain: 0 }, 'drive', 24, x)).toBeLessThan(0.01 * 0.3);
    expect(zipperExcess({ drive: 6 }, 'tone', 1, x)).toBeLessThan(0.01 * 0.3);
    expect(zipperExcess({ drive: 6 }, 'bias', 1, x)).toBeLessThan(0.01 * 0.3);
  });

  it('a mode or oversampling switch is click-free (ducked)', () => {
    const x = sine(SR, 200, 0.3);
    expect(zipperExcess({ drive: 6, oversample: 1 }, 'mode', 2, x)).toBeLessThan(0.01 * 0.3);
    expect(zipperExcess({ drive: 6, oversample: 1 }, 'oversample', 2, x)).toBeLessThan(0.01 * 0.3);
  });

  it('prints CPU', () => {
    for (const [name, v] of [['default', {}], ['max', maxed(DRIVE)], ['tape 4x', { mode: 1, oversample: 2 }]] as const) {
      console.log(`drive CPU ${name}: ${cpuPercent(DRIVE, v).toFixed(2)}%`);
    }
  });
});
