import { describe, expect, it } from 'bun:test';
import { collisions, logSpectrum } from './analysis';
import { logFreqs } from './design';
import { dnbLoop, pinkNoise } from './sources';

describe('analysis', () => {
  it('log spectrum: a flat bin set stays flat, and the tilt adds dB per octave', () => {
    const bins = new Float32Array(2048).fill(-40);
    const f = logFreqs(64);
    const out = logSpectrum(bins, 48000, f, new Float32Array(64));
    for (const v of out) expect(v).toBeCloseTo(-40, 4);
    const t = logSpectrum(bins, 48000, f, new Float32Array(64), 3);
    expect(t[63]! - t[0]!).toBeCloseTo(3 * Math.log2(f[63]! / f[0]!), 3);
  });
  it('collision: finds where the other track sits on this one, merges, and ignores thin or quiet overlaps', () => {
    const f = logFreqs(120);
    const self = Array.from(f, () => -30);
    const other = Array.from(f, (hz) => (hz > 50 && hz < 120 ? -25 : hz > 3000 && hz < 3100 ? -20 : -80));
    const c = collisions(f, self, other);
    expect(c).toHaveLength(1);
    expect(c[0]!.lo).toBeGreaterThan(48);
    expect(c[0]!.hi).toBeLessThan(125);
    expect(c[0]!.by).toBeCloseTo(5, 0);
    expect(collisions(f, Array.from(f, () => -90), other)).toHaveLength(0); // this track silent: nothing to mask
  });
  it('demo sources are finite, bounded and loop-length', () => {
    const p = pinkNoise(48000, 1);
    expect(p[0]!.every((v) => Number.isFinite(v) && Math.abs(v) < 1)).toBe(true);
    const { mix, kick } = dnbLoop(48000);
    expect(mix[0]!.length).toBe(Math.round(48000 * (60 / 174) * 8));
    expect(mix[0]!.every((v) => Number.isFinite(v) && Math.abs(v) < 1.5)).toBe(true);
    expect(kick[0]!.some((v) => Math.abs(v) > 0.5)).toBe(true);
  });
});
