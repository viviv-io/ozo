import { describe, expect, it } from 'bun:test';
import { EQ } from './eq';
import { SR, cpuPercent, effectContract, make, maxSecondDiff, maxed, rms, run, sine } from '../testkit';

effectContract(EQ);

/** Gain in dB at `hz`, measured with a sine (rms out / rms in after settling). */
function at(values: Record<string, number>, hz: number): number {
  const x = sine(SR / 2, hz, 0.1);
  const o = run(make(EQ, values), x).l;
  return 20 * Math.log10(rms(o.subarray(SR / 4)) / rms(x.subarray(SR / 4)));
}

describe('eq', () => {
  it('flat at defaults', () => {
    for (const f of [30, 300, 1000, 5000, 15000]) expect(Math.abs(at({}, f))).toBeLessThan(0.05);
  });

  it('bands match their design within 0.5 dB', () => {
    // Peaking: full gain at the centre, nearly nothing far away.
    expect(Math.abs(at({ midGain: 12, midFreq: 1000, midQ: 1 }, 1000) - 12)).toBeLessThan(0.5);
    expect(Math.abs(at({ midGain: -12, midFreq: 1000, midQ: 1 }, 1000) + 12)).toBeLessThan(0.5);
    expect(Math.abs(at({ midGain: 12, midFreq: 1000, midQ: 1 }, 60))).toBeLessThan(0.5);
    // Shelves: half the gain (in dB) at the corner, the full gain well past it, 0 dB well before it.
    expect(Math.abs(at({ lowGain: 12, lowFreq: 200 }, 200) - 6)).toBeLessThan(0.5);
    expect(Math.abs(at({ lowGain: 12, lowFreq: 200 }, 25) - 12)).toBeLessThan(0.5);
    expect(Math.abs(at({ lowGain: 12, lowFreq: 200 }, 4000))).toBeLessThan(0.5);
    expect(Math.abs(at({ highGain: -18, highFreq: 4000 }, 4000) + 9)).toBeLessThan(0.5);
    expect(Math.abs(at({ highGain: -18, highFreq: 4000 }, 20000) + 18)).toBeLessThan(0.5);
    expect(Math.abs(at({ highGain: -18, highFreq: 4000 }, 200))).toBeLessThan(0.5);
    // Output gain.
    expect(Math.abs(at({ output: -6 }, 1000) + 6)).toBeLessThan(0.05);
  });

  it('tilt is 0 dB at 1 kHz, reaches its gain at the ends, and is symmetric', () => {
    expect(Math.abs(at({ tilt: 6 }, 1000))).toBeLessThan(0.1);
    expect(Math.abs(at({ tilt: 6 }, 20) + 6)).toBeLessThan(0.5);
    expect(Math.abs(at({ tilt: 6 }, 18000) - 6)).toBeLessThan(0.7);
    for (const f of [50, 300, 1000, 3000, 12000]) {
      expect(Math.abs(at({ tilt: 4 }, f) + at({ tilt: -4 }, f))).toBeLessThan(0.05); // +t and -t mirror each other
      expect(Math.abs(at({ tilt: 4 }, 1000 * (1000 / f)) + at({ tilt: 4 }, f))).toBeLessThan(0.6); // and around the pivot
    }
  });

  it('gain and frequency steps mid-sine do not zipper', () => {
    const x = sine(SR, 200, 0.5);
    for (const [id, from, to, base] of [
      ['midGain', -18, 18, { midFreq: 200, midQ: 2 }], ['lowGain', 18, -18, { lowFreq: 300 }],
      ['midFreq', 100, 3000, { midGain: 18, midQ: 4 }], ['tilt', -6, 6, {}],
    ] as const) {
      const held = (v: number) => maxSecondDiff(run(make(EQ, { ...base, [id]: v }), x).l.subarray(SR / 4));
      const ref = Math.max(held(from), held(to));
      const d = make(EQ, { ...base, [id]: from });
      const o = run(d, x, x.slice(), (b) => { if (b === 150) d.setParam(id, to); });
      const excess = maxSecondDiff(o.l.subarray(SR / 4)) - ref;
      if (excess >= 0.005) console.log(`eq zipper ${id}: excess ${excess}`);
      expect(excess).toBeLessThan(0.01 * 0.5);
    }
  });

  it('prints CPU', () => {
    console.log(`eq CPU default: ${cpuPercent(EQ).toFixed(2)}%, max: ${cpuPercent(EQ, maxed(EQ)).toFixed(2)}%`);
  });
});
