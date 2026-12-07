import { describe, expect, test } from 'bun:test';
import type { ArtSample } from '../color/art';
import { blendPreset, nextPresetIndex, presetBlendProgress, smoothstep } from './blend';
import { meldPreset } from './meld';
import { PRESETS, type Preset } from './presets';

const art: ArtSample = {
  palette: [
    { r: 0.1, g: 0.2, b: 0.3 },
    { r: 0.5, g: 0.4, b: 0.2 },
    { r: 0.9, g: 0.8, b: 0.7 },
  ],
  stats: { brightness: 0.62, contrast: 0.7, busyness: 0.8, warmth: 0.3 },
};

function first(): Preset {
  return PRESETS[0];
}

describe('blendPreset', () => {
  test('returns the endpoints exactly', () => {
    const a = PRESETS[0];
    const b = PRESETS[1];
    expect(blendPreset(a, b, 0).palette).toEqual(a.palette);
    expect(blendPreset(a, b, 0).swirl).toBe(a.swirl);
    expect(blendPreset(a, b, 1).palette).toEqual(b.palette);
    expect(blendPreset(a, b, 1).decay).toBe(b.decay);
  });

  test('interpolates numbers and colours at the midpoint', () => {
    const a = PRESETS[0];
    const b = PRESETS[1];
    const mid = blendPreset(a, b, 0.5);
    expect(mid.swirl).toBeCloseTo((a.swirl + b.swirl) / 2, 6);
    expect(mid.speed).toBeCloseTo((a.speed + b.speed) / 2, 6);
    expect(mid.palette[0].r).toBeCloseTo((a.palette[0].r + b.palette[0].r) / 2, 6);
    expect(mid.palette[2].b).toBeCloseTo((a.palette[2].b + b.palette[2].b) / 2, 6);
  });

  test('clamps t outside 0..1', () => {
    const a = PRESETS[0];
    const b = PRESETS[1];
    expect(blendPreset(a, b, -3).swirl).toBe(a.swirl);
    expect(blendPreset(a, b, 4).swirl).toBe(b.swirl);
  });

  test('never produces NaN for any pair', () => {
    for (const a of PRESETS) {
      for (const b of PRESETS) {
        const mid = blendPreset(a, b, 0.37);
        for (const value of Object.values(mid)) {
          if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
        }
      }
    }
  });
});

describe('blend schedule', () => {
  test('holds, then eases to 1', () => {
    expect(presetBlendProgress(0)).toBe(0);
    expect(presetBlendProgress(10)).toBe(0);
    expect(presetBlendProgress(17)).toBe(0);
    expect(presetBlendProgress(20)).toBeGreaterThan(0);
    expect(presetBlendProgress(20)).toBeLessThan(1);
    expect(presetBlendProgress(23)).toBe(1);
    expect(presetBlendProgress(500)).toBe(1);
  });

  test('is monotonic across the blend', () => {
    let previous = -1;
    for (let t = 17; t <= 23; t += 0.25) {
      const value = presetBlendProgress(t);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  test('smoothstep clamps', () => {
    expect(smoothstep(-1)).toBe(0);
    expect(smoothstep(0.5)).toBeCloseTo(0.5, 6);
    expect(smoothstep(2)).toBe(1);
  });

  test('advances with wraparound', () => {
    expect(nextPresetIndex(0, 4)).toBe(1);
    expect(nextPresetIndex(3, 4)).toBe(0);
    expect(nextPresetIndex(0, 0)).toBe(0);
  });
});

describe('meldPreset', () => {
  test('amount 0 leaves the preset untouched', () => {
    expect(meldPreset(first(), art, 0)).toBe(first());
  });

  test('amount 1 uses the art palette', () => {
    const melded = meldPreset(first(), art, 1);
    expect(melded.palette).toEqual(art.palette);
  });

  test('stats push the warp without blowing up', () => {
    const melded = meldPreset(first(), art, 1);
    expect(melded.swirl).toBeGreaterThan(first().swirl);
    expect(melded.waveAmp).toBeGreaterThan(first().waveAmp);
    expect(melded.zoom).toBeGreaterThan(first().zoom);
    for (const value of Object.values(melded)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
  });

  test('half meld sits between the palettes', () => {
    const melded = meldPreset(first(), art, 0.5);
    const presetRed = first().palette[0].r;
    const artRed = art.palette[0].r;
    expect(melded.palette[0].r).toBeCloseTo((presetRed + artRed) / 2, 6);
  });
});
