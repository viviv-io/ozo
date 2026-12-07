import { describe, expect, it } from 'bun:test';
import { CHIPS, snapVol } from '../../synths/chip/chips';
import { GLIDE_SECONDS, tri4 } from '../../synths/chip/processor.js';
import { q8, tableFrom } from '../../synths/chip/samples';
import { fit } from '../../synths/engine/types';
import { SR, cpuPercent, effectContract, finite, make, maxed, mean, noise, peak, run, sine } from '../testkit';
import { CHIPCRUSH, ChipCrushDsp, MODE_CHIP, PIPIP_4BIT_TOP, PIPIP_GLIDE_SECONDS, chip4, chipNes, nesPulse } from './chipcrush';
import { levels, maxRmsJump, ramp, tone } from './crushmeasure';

effectContract(CHIPCRUSH);

function dsp(values: Record<string, number>, ms = 20): ChipCrushDsp {
  const d = new ChipCrushDsp(SR, ms);
  for (const p of CHIPCRUSH.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}
/** pipip's 16 four-bit levels, straight from samples.ts. */
const GRID4 = Array.from(tableFrom(Array.from({ length: 16 }, (_, i) => i)));
const nearest = (x: number, grid: readonly number[]): number => grid.reduce((b, g) => (Math.abs(g - x) < Math.abs(b - x) ? g : b), grid[0]!);

describe('chipcrush matches pipip', () => {
  it('mirrored numbers match processor.js and samples.ts', () => {
    expect(PIPIP_GLIDE_SECONDS).toBe(GLIDE_SECONDS);
    expect(PIPIP_4BIT_TOP + 1).toBe(GRID4.length);
    expect(CHIPS.amiga.rate).toBe(22050);
    // pipip's stepped triangle plays only grid levels, and chip4 leaves them untouched.
    for (let k = 0; k < 64; k++) { const v = tri4(k / 64); expect(chip4(v)).toBe(v); }
    for (const g of GRID4) expect(Math.fround(chip4(g))).toBe(g);
  });

  it('4-bit gives exactly 16 levels and is the nearest of pipip\'s levels for the same input', () => {
    const r = ramp(1 << 14);
    expect(levels(Array.from(r, chip4))).toBe(16);
    const x = noise(8192, 1.1, 3);
    const y = run(dsp({ mode: 0 }), x).l;
    for (let i = 0; i < x.length; i++) expect(y[i]).toBe(Math.fround(nearest(Math.max(-1, Math.min(1, x[i]!)), GRID4)));
    expect(levels(y)).toBe(16);
  });

  it('8-bit is pipip\'s q8 sample grid (255 levels)', () => {
    const x = noise(8192, 0.9, 4);
    const y = run(dsp({ mode: 1 }), x).l;
    for (let i = 0; i < x.length; i++) expect(y[i]).toBe(Math.fround(q8(x[i]!)));
    expect(levels(Array.from(ramp(1 << 14), q8))).toBe(255);
  });

  it('NES-ish: 31 steps through a compressive DAC curve, silent at zero, DC blocked', () => {
    const r = ramp(1 << 14);
    expect(levels(Array.from(r, chipNes))).toBe(31);
    expect(chipNes(0)).toBe(0);
    for (let n = 1; n <= 30; n++) expect(nesPulse(n)).toBeGreaterThan(nesPulse(n - 1));
    // The curve squashes the top: the last step is smaller than the first.
    expect(nesPulse(30) - nesPulse(29)).toBeLessThan((nesPulse(1) - nesPulse(0)) * 0.6);
    const y = run(dsp({ mode: 2 }), sine(SR * 2, 220, 0.8)).l;
    expect(Math.abs(mean(y.subarray(SR)))).toBeLessThan(0.005);
  });

  it('Amiga-ish holds at pipip\'s 22050 Hz (15 kHz aliases to 7050 Hz) and its filter rolls off the top', () => {
    const y = (hz: number, led = 0): Float32Array => run(dsp({ mode: 3, led }), sine(SR, hz, 0.5)).l.subarray(SR / 10);
    const a = y(15000);
    expect(tone(a, 7050)).toBeGreaterThan(tone(a, 15000) * 2);
    expect(tone(y(1000), 1000)).toBeGreaterThan(0.4);
    expect(tone(y(9000), 9000)).toBeLessThan(0.5 * 0.5);
    expect(tone(y(6000, 1), 6000)).toBeLessThan(tone(y(6000), 6000) * 0.5);
  });

  it('volume holds to the mode\'s chip steps and glides like pipip\'s levels', () => {
    const x = sine(SR / 2, 200, 0.9);
    const full = peak(run(dsp({ mode: 1 }), x).l), half = peak(run(dsp({ mode: 1, volume: 0.5 }), x).l);
    expect(half / full).toBeCloseTo(snapVol(MODE_CHIP[1]!, 0.5), 2);
    expect(snapVol(MODE_CHIP[0]!, 0.5)).toBeCloseTo(8 / 15, 6); // gb: 16 steps (7.5 rounds up)
    expect(snapVol(MODE_CHIP[3]!, 0.5)).toBeCloseTo(32 / 63, 6); // amiga: 64 steps
  });

  it('mode and clock changes are smoothed, unlike an unsmoothed twin', () => {
    const x = sine(SR / 2, 300, 0.6);
    const err = (y: Float32Array): Float32Array => y.map((v, i) => v - x[i]!);
    const modeJump = (ms: number): number => {
      const d = dsp({ mode: 0 }, ms);
      return maxRmsJump(err(run(d, x, x, (b) => { if (b === 60) d.setParam('mode', 1); }).l).subarray(50 * 128), 64);
    };
    expect(modeJump(20)).toBeLessThan(modeJump(0) * 0.4);
    const s = sine(SR / 2, 600, 0.5);
    const clockJump = (ms: number): number => {
      const d = dsp({ mode: 1, rate: 2000 }, ms);
      return maxRmsJump(run(d, s, s, (b) => { if (b === 60) d.setParam('rate', 20000); }).l.map((v, i) => v - s[i]!).subarray(50 * 128), 64);
    };
    expect(clockJump(20)).toBeLessThan(clockJump(0) * 0.5);
  });

  it('reset clears the state', () => {
    const v = { mode: 3, led: 1, rate: 9000, drive: 6 };
    const x = noise(8192, 0.5, 4);
    const d = dsp(v); run(d, noise(8192, 0.7, 11)); d.reset();
    expect(Array.from(run(d, x).l)).toEqual(Array.from(run(dsp(v), x).l));
  });

  it('prints CPU at defaults and at max', () => {
    const def = cpuPercent(CHIPCRUSH), max = cpuPercent(CHIPCRUSH, maxed(CHIPCRUSH));
    console.log(`chipcrush CPU: defaults ${def.toFixed(2)}%, max ${max.toFixed(2)}% of one core`);
    expect(finite(run(make(CHIPCRUSH, maxed(CHIPCRUSH)), noise(4096)).l)).toBe(true);
  });
});
