import { describe, expect, it } from 'bun:test';
import { COMPRESSOR, LIMITER, gainReduction } from './dynamics';
import { SR, cpuPercent, effectContract, make, maxSecondDiff, maxed, noise, peak, rms, run, sine } from '../testkit';

effectContract(COMPRESSOR);
effectContract(LIMITER);

const dbOf = (g: number) => 20 * Math.log10(g);

describe('compressor', () => {
  it('static curve: textbook points', () => {
    // Threshold -20, 4:1, hard knee.
    expect(gainReduction(-30, -20, 4, 0)).toBe(0);
    expect(gainReduction(-20, -20, 4, 0)).toBe(0);
    expect(gainReduction(-10, -20, 4, 0)).toBeCloseTo(7.5, 9);
    expect(gainReduction(0, -20, 4, 0)).toBeCloseTo(15, 9);
    // 6 dB soft knee: at the threshold, half the knee's reach: (1 - 1/4) * 3^2 / 12 = 0.5625 dB.
    expect(gainReduction(-20, -20, 4, 6)).toBeCloseTo(0.5625, 9);
    expect(gainReduction(-23, -20, 4, 6)).toBeCloseTo(0, 9);
    expect(gainReduction(-17, -20, 4, 6)).toBeCloseTo(2.25, 9); // meets the 4:1 line: 3 * 0.75
  });

  it('a steady sine gets the static-curve gain reduction (within 1 dB)', () => {
    for (const [levelDb, knee] of [[-30, 0], [-10, 0], [0, 0], [-6, 12], [-20, 6]] as const) {
      const amp = 10 ** (levelDb / 20);
      const x = sine(SR, 1000, amp);
      const o = run(make(COMPRESSOR, { threshold: -20, ratio: 4, knee, attack: 0.1, release: 1000, scHp: 20 }), x).l;
      const measured = -dbOf(rms(o.subarray(SR / 2)) / rms(x.subarray(SR / 2)));
      const expected = gainReduction(levelDb, -20, 4, knee);
      expect(Math.abs(measured - expected)).toBeLessThan(1);
    }
  });

  it('auto makeup and mix', () => {
    const x = sine(SR, 1000, 1);
    const base = { threshold: -20, ratio: 4, knee: 0, attack: 0.1, release: 1000 };
    const plain = rms(run(make(COMPRESSOR, base), x).l.subarray(SR / 2));
    const auto = rms(run(make(COMPRESSOR, { ...base, autoMakeup: 1 }), x).l.subarray(SR / 2));
    expect(dbOf(auto / plain)).toBeCloseTo(7.5, 1); // half of 15 dB
    const dry = rms(run(make(COMPRESSOR, { ...base, mix: 0 }), x).l.subarray(SR / 2));
    expect(dbOf(dry / rms(x.subarray(SR / 2)))).toBeCloseTo(0, 3);
  });

  it('stereo link: a loud left side ducks the right when linked, not when unlinked', () => {
    const l = sine(SR, 1000, 1), r = sine(SR, 1000, 0.05);
    const rOut = (link: number) => rms(run(make(COMPRESSOR, { threshold: -20, ratio: 8, link }), l, r).r.subarray(SR / 2));
    expect(dbOf(rOut(1) / rOut(0))).toBeLessThan(-10);
  });

  it('sidechain high-pass keeps the lows from triggering it', () => {
    const x = sine(SR, 50, 0.5);
    const gr = (scHp: number) => -dbOf(rms(run(make(COMPRESSOR, { threshold: -30, ratio: 8, scHp }), x).l.subarray(SR / 2)) / rms(x.subarray(SR / 2)));
    expect(gr(20)).toBeGreaterThan(10);
    expect(gr(500)).toBeLessThan(gr(20) - 10);
  });

  it('a threshold step mid-sine does not zipper', () => {
    const x = sine(SR, 200, 0.5);
    const base = { threshold: -6, ratio: 4, attack: 0.1 };
    const held = (thr: number) => maxSecondDiff(run(make(COMPRESSOR, { ...base, threshold: thr }), x).l.subarray(SR / 4));
    const ref = Math.max(held(-6), held(-30));
    const d = make(COMPRESSOR, base);
    const o = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam('threshold', -30); });
    expect(maxSecondDiff(o.l.subarray(SR / 4)) - ref).toBeLessThan(0.01 * 0.5);
  });

  it('prints CPU', () => {
    console.log(`compressor CPU default: ${cpuPercent(COMPRESSOR).toFixed(2)}%, max: ${cpuPercent(COMPRESSOR, maxed(COMPRESSOR)).toFixed(2)}%`);
  });
});

describe('limiter', () => {
  /** Bursts of loud sine (several frequencies) with silence between, plus clicks: the hard cases for lookahead. */
  function bursts(n: number): Float32Array {
    const out = new Float32Array(n);
    const freqs = [40, 220, 1000, 5000, 15000];
    for (let i = 0; i < n; i++) {
      const seg = Math.floor(i / 2400), f = freqs[seg % freqs.length]!;
      const on = seg % 3 !== 2;
      out[i] = on ? Math.sin((2 * Math.PI * f * i) / SR) * (1 + (seg % 4)) : 0;
    }
    for (let i = 1000; i < n; i += 7919) out[i] = (i & 1 ? 4 : -4); // isolated spikes
    return out;
  }

  it('output peak never passes the ceiling, with every setting', () => {
    const sources = [noise(SR * 2, 3, 11), bursts(SR * 2)];
    let worst = -Infinity, clamps = 0;
    for (const ceiling of [-12, -6, -0.3, 0]) {
      for (const release of [1, 30, 1000]) {
        for (const lookahead of [1.5, 3, 5]) {
          for (const input of [0, 24]) {
            for (const src of sources) {
              const d = make(LIMITER, { ceiling, release, lookahead, input });
              const o = run(d, src, src.map((v) => -v * 0.7));
              clamps += (d as unknown as { clamped: number }).clamped;
              const over = Math.max(peak(o.l), peak(o.r)) - 10 ** (ceiling / 20);
              worst = Math.max(worst, over);
              expect(over).toBeLessThanOrEqual(1e-6);
            }
          }
        }
      }
    }
    console.log(`limiter: worst peak over ceiling ${worst.toExponential(2)}, safety clamp acted on ${clamps} samples`);
    expect(clamps).toBe(0); // the gain path alone holds the ceiling
  }, 60000);

  it('is transparent below the ceiling and holds a loud sine just under it', () => {
    // A quiet sine passes untouched apart from the lookahead delay.
    const x = sine(SR, 1000, 0.5);
    const o = run(make(LIMITER), x).l;
    const lat = Math.round((3 * SR) / 1000) - 1;
    let err = 0;
    for (let i = lat + 10; i < x.length; i++) err = Math.max(err, Math.abs(o[i]! - x[i - lat]!));
    expect(err).toBeLessThan(1e-6);
    // Loud sine: the level settles just under the ceiling, without heavy distortion of the shape.
    const loud = run(make(LIMITER, { ceiling: -6, release: 200 }), sine(SR, 100, 2)).l;
    expect(peak(loud.subarray(SR / 2))).toBeGreaterThan(10 ** (-6.5 / 20));
  });

  it('a ceiling step mid-sine does not zipper', () => {
    const x = sine(SR, 200, 0.9);
    const held = (c: number) => maxSecondDiff(run(make(LIMITER, { ceiling: c, release: 300 }), x).l.subarray(SR / 4));
    const ref = Math.max(held(0), held(-12));
    const d = make(LIMITER, { ceiling: 0, release: 300 });
    const o = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam('ceiling', -12); });
    expect(maxSecondDiff(o.l.subarray(SR / 4)) - ref).toBeLessThan(0.01 * 0.9);
  });

  it('prints CPU', () => {
    console.log(`limiter CPU default: ${cpuPercent(LIMITER).toFixed(2)}%, max: ${cpuPercent(LIMITER, maxed(LIMITER)).toFixed(2)}%`);
  });
});
