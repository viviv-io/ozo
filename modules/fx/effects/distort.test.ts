import { describe, expect, it, setDefaultTimeout } from 'bun:test';

// These run many seconds of oversampled audio; the machine is often loaded by other agents, so allow time.
setDefaultTimeout(120_000);
import { fit } from '../../synths/engine/types';
import { BLOCK, SR, cpuPercent, effectContract, finite, make, maxSecondDiff, mean, noise, peak, run, sine } from '../testkit';
import { tone } from './crushmeasure';
import { cpuTimePercent } from './distortmeasure';
import { CEIL, DISTORT, DISTORT_CHARACTERS, DISTORT_PRESETS, DistortDsp, type DistortOptions, diodeCurve, safetyLimit } from './distort';

effectContract(DISTORT);

function dsp(values: Record<string, number>, opts: DistortOptions = {}): DistortDsp {
  const d = new DistortDsp(SR, opts);
  for (const p of DISTORT.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
/** Harmonic amplitudes h1..h6 of a steady part of the output (whole cycles of 220 Hz). */
function harmonics(y: Float32Array, f0 = 220): number[] {
  const seg = y.subarray(SR / 4, SR / 4 + SR / 2);
  return [1, 2, 3, 4, 5, 6].map((k) => tone(seg, f0 * k));
}

describe('distort', () => {
  it('the safety limiter is identity below its knee and never passes -0.1 dBFS', () => {
    expect(safetyLimit(0.5)).toBe(0.5);
    for (let x = -50; x <= 50; x += 0.003) expect(Math.abs(safetyLimit(x))).toBeLessThanOrEqual(CEIL + 1e-12);
  });

  it('with auto gain on, every character at max drive stays under 0 dBFS on loud noise and full-scale sines', () => {
    const peaks: string[] = [];
    for (let character = 0; character < DISTORT_CHARACTERS.length; character++) {
      for (const extra of [{} as Record<string, number>, { bias: 1, tone: 1, output: 12, octave: 1 }, { bias: -1, tone: -1, output: 12, oversample: 1 }]) {
        const v = { character, drive: 48, ...extra };
        let m = 0;
        for (const x of [noise(SR, 1, 5), sine(SR, 60, 1), sine(SR, 1000, 1), sine(SR, 9000, 1)]) {
          const y = run(dsp(v), x, x.slice());
          expect(finite(y.l)).toBe(true);
          m = Math.max(m, peak(y.l), peak(y.r));
        }
        expect(m).toBeLessThan(1);
        if (Object.keys(extra).length === 0) peaks.push(`${DISTORT_CHARACTERS[character]} ${(20 * Math.log10(m)).toFixed(2)} dBFS`);
      }
    }
    console.log(`distort peaks at drive 48 dB, loud noise and full-scale sines: ${peaks.join(', ')}`);
  });

  it('leaves no DC in any character, even with full bias and octave', () => {
    for (let character = 0; character < DISTORT_CHARACTERS.length; character++) {
      const y = run(dsp({ character, drive: 24, bias: 1, octave: 1 }), sine(SR * 2, 110, 0.5)).l;
      expect(finite(y)).toBe(true);
      expect(Math.abs(mean(y.subarray(SR)))).toBeLessThan(0.005);
    }
  });

  it('each character makes its expected harmonic signature', () => {
    const x = sine(SR, 220, 0.5);
    const rel = (h: number[]): string => { const m = Math.max(...h); return h.map((a) => Math.max(-120, 20 * Math.log10(a / m + 1e-12)).toFixed(1)).join('/'); };
    const lines: string[] = [];
    // Tube and tape: even and odd.
    for (const character of [0, 4]) {
      const h = harmonics(run(dsp({ character, drive: 12 }), x).l);
      lines.push(`${DISTORT_CHARACTERS[character]} ${rel(h)}`);
      expect(h[1]! / h[0]!).toBeGreaterThan(0.01);
      expect(h[2]! / h[0]!).toBeGreaterThan(0.01);
    }
    // Diode and op-amp with bias 0: symmetric, odd only. Bias brings evens in.
    for (const character of [1, 2]) {
      const h = harmonics(run(dsp({ character, drive: 12 }), x).l);
      lines.push(`${DISTORT_CHARACTERS[character]} ${rel(h)}`);
      expect(h[2]! / h[0]!).toBeGreaterThan(0.03);
      expect(h[1]! / h[0]!).toBeLessThan(1e-4);
      expect(h[3]! / h[0]!).toBeLessThan(1e-4);
      const hb = harmonics(run(dsp({ character, drive: 12, bias: 0.4 }), x).l);
      expect(hb[1]! / hb[0]!).toBeGreaterThan(0.02);
    }
    // Fuzz: the octave blend brings a strong 2nd harmonic.
    const f0 = harmonics(run(dsp({ character: 3, drive: 24, octave: 0 }), x).l);
    const f1 = harmonics(run(dsp({ character: 3, drive: 24, octave: 1 }), x).l);
    lines.push(`Fuzz ${rel(f0)}, octave 1 ${rel(f1)}`);
    expect(f1[1]! / f1[0]!).toBeGreaterThan(1);
    expect(f1[1]! / f1[0]!).toBeGreaterThan(5 * (f0[1]! / f0[0]!));
    // Rectifier full-wave: the output repeats at twice the frequency, so the fundamental is gone.
    const r = harmonics(run(dsp({ character: 5, drive: 6, octave: 1 }), x).l);
    lines.push(`Rectifier full ${rel(r)}`);
    expect(r[0]! / r[1]!).toBeLessThan(0.01);
    console.log(`distort harmonics (h1..h6, dB re the strongest): ${lines.join('; ')}`);
  });

  it('the diode curve is odd', () => {
    for (let x = -4; x <= 4; x += 0.01) expect(diodeCurve(-x)).toBeCloseTo(-diodeCurve(x), 12);
  });

  it('oversampling cuts the aliases of a 5 kHz sine at high drive', () => {
    // Odd harmonics of 5 kHz fold back at 48 kHz onto 3, 7, 13 and 17 kHz (45k -> 3k, 55k -> 7k, 35k -> 13k, 65k -> 17k).
    // 23 kHz (from 25k) is left out: it sits in the halfband's transition band, so oversampling can't remove it.
    const x = sine(SR, 5000, 0.5);
    const aliasPower = (y: Float32Array): number => {
      const seg = y.subarray(SR / 4);
      return [3000, 7000, 13000, 17000].reduce((s, f) => s + tone(seg, f) ** 2, 0);
    };
    for (const drive of [18, 30]) {
      const out: string[] = []; let worst = Infinity, opamp = Infinity;
      for (let character = 0; character < DISTORT_CHARACTERS.length; character++) {
        const v = { character, drive, autoGain: 0 };
        const p1 = aliasPower(run(dsp(v, { forceOs: 1 }), x).l);
        const p2 = aliasPower(run(dsp(v, { forceOs: 2 }), x).l);
        const p4 = aliasPower(run(dsp(v, { forceOs: 4 }), x).l);
        const db2 = 10 * Math.log10(p1 / p2), db4 = 10 * Math.log10(p1 / p4);
        out.push(`${DISTORT_CHARACTERS[character]} 2x ${db2.toFixed(1)}, 4x ${db4.toFixed(1)}`);
        if (character !== 2) worst = Math.min(worst, db2, db4); else opamp = Math.min(db2, db4);
      }
      console.log(`distort alias reduction in dB vs none (5 kHz sine, drive ${drive} dB): ${out.join('; ')}`);
      // The op-amp's hard rails and slew corners keep strong harmonics far above 96 kHz, which fold back at any rate
      // used here; its gain from oversampling is the smallest.
      expect(worst).toBeGreaterThan(drive === 18 ? 25 : 10);
      expect(opamp).toBeGreaterThan(drive === 18 ? 12 : 6);
    }
  });

  it('drive changes glide: no zipper beyond the distortion itself, unlike an unsmoothed twin', () => {
    const x = sine(SR / 2, 110, 0.5);
    const z = (ms: number, character: number): { during: number; steady: number } => {
      const d = dsp({ character, drive: 0, autoGain: 0, output: -6 }, { ms });
      const y = run(d, x, x, (b) => { if (b === 60) d.setParam('drive', 24); }).l;
      const during = maxSecondDiff(y.subarray(60 * BLOCK - 2, 60 * BLOCK + 2400));
      const steady = Math.max(maxSecondDiff(y.subarray(40 * BLOCK, 60 * BLOCK)), maxSecondDiff(y.subarray(150 * BLOCK)));
      return { during, steady };
    };
    for (const character of [0, 1, 4]) {
      const s = z(20, character), u = z(0, character);
      expect(s.during).toBeLessThanOrEqual(s.steady + 0.01 * 0.5);
      expect(s.during).toBeLessThan(u.during);
    }
  });

  it('a character switch ducks instead of clicking', () => {
    const x = sine(SR / 2, 110, 0.5);
    const d = dsp({ drive: 6 });
    const y = run(d, x, x, (b) => { if (b === 60) d.setParam('character', 2); }).l;
    expect(finite(y)).toBe(true);
    expect(peak(y)).toBeLessThan(1);
  });

  it('reset clears the state', () => {
    const v = { character: 0, drive: 20, bias: 0.3 };
    const x = noise(8192, 0.5, 4);
    const f = dsp(v); run(f, noise(8192, 0.9, 11)); f.reset();
    expect(Array.from(run(f, x).l)).toEqual(Array.from(run(dsp(v), x).l));
  });

  it('has 5-8 presets, each in range with a reason', () => {
    expect(DISTORT_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(DISTORT_PRESETS.length).toBeLessThanOrEqual(8);
    expect(new Set(DISTORT_PRESETS.map((p) => p.name)).size).toBe(DISTORT_PRESETS.length);
    for (const p of DISTORT_PRESETS) {
      expect(p.why.length).toBeGreaterThan(10);
      for (const [id, v] of Object.entries(p.values)) {
        const spec = DISTORT.params.find((s) => s.id === id);
        expect(spec).toBeDefined();
        expect(fit(spec!, v)).toBe(v);
      }
      const y = run(make(DISTORT, p.values), noise(SR / 2, 0.9, 2));
      expect(peak(y.l)).toBeLessThan(1);
    }
  });

  it('prints CPU per character at defaults and at max drive (4x)', () => {
    const rows: string[] = [];
    for (let character = 0; character < DISTORT_CHARACTERS.length; character++) {
      const def = { character }, max = { character, drive: 48, oversample: 1, gate: -40, octave: 1 };
      rows.push(`${DISTORT_CHARACTERS[character]} ${cpuTimePercent(DISTORT, def).toFixed(2)}% / ${cpuTimePercent(DISTORT, max).toFixed(2)}%`);
    }
    console.log(`distort CPU (process time, % of one core, default 2x / max 4x): ${rows.join(', ')}; wall-clock default ${cpuPercent(DISTORT).toFixed(2)}%`);
  });
});
