import { describe, expect, test } from 'bun:test';
import { parseHex } from './color/color';
import {
  EMOTIONS,
  bandLevels,
  blendLook,
  blendSignal,
  easeInOut,
  emotionById,
  emotionToJson,
  levelAt,
  nextPulseGap,
} from './emotions';
import type { SignalProfile } from './types';

const idle = EMOTIONS[0];
const thinking = EMOTIONS[1];

function profile(overrides: Partial<SignalProfile> = {}): SignalProfile {
  return {
    energy: 0.5,
    pulseRate: 1,
    pulseIrregularity: 0,
    pulseStrength: 0.5,
    pulseDecay: 0.95,
    bands: { bass: 0.5, low: 0.5, mid: 0.5, high: 0.5 },
    shimmer: 0.2,
    flicker: 0.1,
    ...overrides,
  };
}

describe('blendSignal', () => {
  test('returns each endpoint exactly', () => {
    expect(blendSignal(idle.signal, thinking.signal, 0)).toEqual(idle.signal);
    expect(blendSignal(idle.signal, thinking.signal, 1)).toEqual(thinking.signal);
  });

  test('interpolates every number, bands included, at the midpoint', () => {
    const a = idle.signal;
    const b = thinking.signal;
    const mid = blendSignal(a, b, 0.5);
    expect(mid.energy).toBeCloseTo((a.energy + b.energy) / 2, 6);
    expect(mid.pulseRate).toBeCloseTo((a.pulseRate + b.pulseRate) / 2, 6);
    expect(mid.pulseIrregularity).toBeCloseTo((a.pulseIrregularity + b.pulseIrregularity) / 2, 6);
    expect(mid.pulseStrength).toBeCloseTo((a.pulseStrength + b.pulseStrength) / 2, 6);
    expect(mid.pulseDecay).toBeCloseTo((a.pulseDecay + b.pulseDecay) / 2, 6);
    expect(mid.shimmer).toBeCloseTo((a.shimmer + b.shimmer) / 2, 6);
    expect(mid.flicker).toBeCloseTo((a.flicker + b.flicker) / 2, 6);
    expect(mid.bands.bass).toBeCloseTo((a.bands.bass + b.bands.bass) / 2, 6);
    expect(mid.bands.low).toBeCloseTo((a.bands.low + b.bands.low) / 2, 6);
    expect(mid.bands.mid).toBeCloseTo((a.bands.mid + b.bands.mid) / 2, 6);
    expect(mid.bands.high).toBeCloseTo((a.bands.high + b.bands.high) / 2, 6);
  });

  test('clamps k outside 0..1', () => {
    expect(blendSignal(idle.signal, thinking.signal, -2)).toEqual(idle.signal);
    expect(blendSignal(idle.signal, thinking.signal, 3)).toEqual(thinking.signal);
  });
});

describe('blendLook', () => {
  test('blends palette channels and keeps lowercase hex', () => {
    const a = idle.look;
    const b = thinking.look;
    const mid = blendLook(a, b, 0.5);
    for (let i = 0; i < 3; i += 1) {
      const ca = parseHex(a.palette[i]);
      const cb = parseHex(b.palette[i]);
      const actual = parseHex(mid.palette[i]);
      expect(actual.r).toBeCloseTo((ca.r + cb.r) / 2, 2);
      expect(actual.g).toBeCloseTo((ca.g + cb.g) / 2, 2);
      expect(actual.b).toBeCloseTo((ca.b + cb.b) / 2, 2);
      expect(mid.palette[i]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  test('interpolates look numbers', () => {
    const a = idle.look;
    const b = thinking.look;
    const mid = blendLook(a, b, 0.5);
    expect(mid.swirl).toBeCloseTo((a.swirl + b.swirl) / 2, 6);
    expect(mid.glow).toBeCloseTo((a.glow + b.glow) / 2, 6);
    expect(mid.torus).toBeCloseTo((a.torus + b.torus) / 2, 6);
  });

  test('returns the endpoints with lowercase palettes', () => {
    expect(blendLook(idle.look, thinking.look, 0)).toEqual(idle.look);
    expect(blendLook(idle.look, thinking.look, 1)).toEqual(thinking.look);
  });
});

describe('easeInOut', () => {
  test('is a clamped smoothstep', () => {
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(2)).toBe(1);
  });
});

describe('nextPulseGap', () => {
  test('is perfectly regular when irregularity is 0', () => {
    const steady = profile({ pulseRate: 0.5, pulseIrregularity: 0 });
    const expected = 1 / 0.5;
    expect(nextPulseGap(steady, 0)).toBeCloseTo(expected, 6);
    expect(nextPulseGap(steady, 0.5)).toBeCloseTo(expected, 6);
    expect(nextPulseGap(steady, 1)).toBeCloseTo(expected, 6);
  });

  test('varies with the random draw when irregularity is high', () => {
    const loose = profile({ pulseRate: 0.5, pulseIrregularity: 0.8 });
    const early = nextPulseGap(loose, 0);
    const late = nextPulseGap(loose, 1);
    expect(early).not.toBe(late);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
  });
});

describe('levelAt', () => {
  test('stays within 0..1', () => {
    for (const emotion of EMOTIONS) {
      for (let t = 0; t < 20; t += 0.37) {
        const level = levelAt(emotion.signal, t);
        expect(Number.isFinite(level)).toBe(true);
        expect(level).toBeGreaterThanOrEqual(0);
        expect(level).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('bandLevels', () => {
  test('stays within 0..1 for every emotion', () => {
    for (const emotion of EMOTIONS) {
      for (const energy of [0, 0.25, 0.5, 0.8, 1]) {
        for (let t = 0; t < 12; t += 0.43) {
          const bands = bandLevels(emotion.signal, energy, t);
          for (const value of [bands.bass, bands.low, bands.mid, bands.high]) {
            expect(Number.isFinite(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });
});

describe('EMOTIONS', () => {
  test('has unique ids and keys', () => {
    const ids = EMOTIONS.map((emotion) => emotion.id);
    const keys = EMOTIONS.map((emotion) => emotion.key);
    expect(new Set(ids).size).toBe(EMOTIONS.length);
    expect(new Set(keys).size).toBe(EMOTIONS.length);
  });

  test('every then target exists', () => {
    for (const emotion of EMOTIONS) {
      if (!emotion.then) continue;
      expect(emotionById(emotion.then.id)).toBeDefined();
    }
  });

  test('only thinking uses the torus', () => {
    for (const emotion of EMOTIONS) {
      expect(emotion.look.torus).toBe(emotion.id === 'thinking' ? 1 : 0);
    }
  });

  test('error stays soft with saturation <= 1.25', () => {
    const error = emotionById('error');
    expect(error).toBeDefined();
    expect(error!.look.saturation).toBeLessThanOrEqual(1.25);
  });

  test('every palette is a valid lowercase #rrggbb triple', () => {
    for (const emotion of EMOTIONS) {
      expect(emotion.look.palette).toHaveLength(3);
      for (const hex of emotion.look.palette) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  test('emotionById finds known ids and misses unknown ones', () => {
    expect(emotionById('idle')).toBe(idle);
    expect(emotionById('nope')).toBeUndefined();
  });
});

describe('emotionToJson', () => {
  test('round-trips an emotion as pretty JSON', () => {
    const json = emotionToJson(thinking);
    expect(json).toContain('\n  "id": "thinking"');
    expect(JSON.parse(json)).toEqual(thinking);
  });
});
