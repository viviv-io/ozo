import { test, expect } from 'bun:test';
import type { MoodParams } from './types';
import { MODES, midiToHz, scaleNote } from './scales';
import {
  applyTint,
  blendParams,
  crossfadeProgress,
  smoothstep,
  timeOfDayTint,
} from './blend';
import { MOODS, moodById, moodToJson } from './moods';
import { GENRES } from './genres';
import { parseBassLine, parseLane } from './lanes';

const A: MoodParams = {
  ...GENRES[0].params,
  tempo: 60,
  density: 0.25,
  pad: 0.75,
  pluck: 0.125,
  noise: 0,
  drums: 0,
  cutoff: 1000,
  resonance: 1,
  space: 0.5,
  swing: 0,
  brightness: 0.25,
};

const B: MoodParams = {
  ...GENRES[1].params,
  tempo: 100,
  density: 0.75,
  pad: 0.25,
  pluck: 0.5,
  noise: 0.5,
  drums: 0.5,
  cutoff: 2000,
  resonance: 2,
  space: 0.75,
  swing: 0.25,
  brightness: 0.75,
};

test('mood ids and keys are unique', () => {
  expect(MOODS.length).toBe(7);
  expect(new Set(MOODS.map((mood) => mood.id)).size).toBe(MOODS.length);
  expect(new Set(MOODS.map((mood) => mood.key)).size).toBe(MOODS.length);
  for (const mood of MOODS) {
    expect(mood.key).toMatch(/^[1-9]$/);
  }
});

test('every mood and genre param is inside its documented range', () => {
  for (const mood of [...MOODS, ...GENRES]) {
    const p = mood.params;
    expect(p.tempo).toBeGreaterThanOrEqual(40);
    expect(p.tempo).toBeLessThanOrEqual(180);
    const ranges: [keyof MoodParams, number, number][] = [
      ['drums', 0, 1], ['bass', 0, 1], ['bassCutoff', 80, 2000], ['bassQ', 0.5, 14], ['bassEnv', 0, 3000],
      ['bassDecay', 0.08, 2], ['bassSaw', 0, 1], ['bassReese', 0, 1], ['glide', 0, 0.2], ['stab', 0, 1],
      ['fm', 0, 1], ['crackle', 0, 1], ['delay', 2, 4], ['feedback', 0, 0.6], ['chordBars', 1, 16],
    ];
    for (const [k, lo, hi] of ranges) {
      expect(p[k]).toBeGreaterThanOrEqual(lo);
      expect(p[k]).toBeLessThanOrEqual(hi);
    }
    expect(mood.energy).toBeGreaterThanOrEqual(0);
    expect(mood.energy).toBeLessThanOrEqual(1);
    expect(mood.warmth).toBeGreaterThanOrEqual(0);
    expect(mood.warmth).toBeLessThanOrEqual(1);
    for (const pattern of Object.values(mood.lanes)) expect(() => parseLane(pattern!)).not.toThrow();
    expect(() => parseBassLine(mood.bassLine)).not.toThrow();
    // Focus rules: gentle master resonance; only acid gets a screaming bass filter.
    expect(p.resonance).toBeLessThanOrEqual(mood.id === 'moody' ? 3 : 1.5);
    if (mood.id !== 'acid') expect(p.bassQ).toBeLessThanOrEqual(3);
    expect(p.density).toBeGreaterThanOrEqual(0);
    expect(p.density).toBeLessThanOrEqual(1);
    expect(p.pad).toBeGreaterThanOrEqual(0);
    expect(p.pad).toBeLessThanOrEqual(1);
    expect(p.pluck).toBeGreaterThanOrEqual(0);
    expect(p.pluck).toBeLessThanOrEqual(1);
    expect(p.noise).toBeGreaterThanOrEqual(0);
    expect(p.noise).toBeLessThanOrEqual(1);
    expect(p.cutoff).toBeGreaterThanOrEqual(200);
    expect(p.cutoff).toBeLessThanOrEqual(8000);
    expect(p.resonance).toBeGreaterThanOrEqual(0.1);
    expect(p.resonance).toBeLessThanOrEqual(12);
    expect(p.space).toBeGreaterThanOrEqual(0);
    expect(p.space).toBeLessThanOrEqual(1);
    expect(p.swing).toBeGreaterThanOrEqual(0);
    expect(p.swing).toBeLessThanOrEqual(0.5);
    expect(p.brightness).toBeGreaterThanOrEqual(0);
    expect(p.brightness).toBeLessThanOrEqual(1);
    expect(mood.crossfade).toBeGreaterThanOrEqual(3);
    expect(mood.crossfade).toBeLessThanOrEqual(mood.kind === 'genre' ? 60 : 8);
  }
});

test('every mode exists in MODES and is a valid one-octave scale', () => {
  for (const mood of [...MOODS, ...GENRES]) {
    const intervals = MODES[mood.mode];
    expect(intervals).toBeDefined();
    expect(intervals[0]).toBe(0);
    for (let i = 0; i < intervals.length; i++) {
      expect(intervals[i]).toBeGreaterThanOrEqual(0);
      expect(intervals[i]).toBeLessThanOrEqual(11);
      if (i > 0) expect(intervals[i]).toBeGreaterThan(intervals[i - 1]);
    }
  }
});

test('moodById and moodToJson', () => {
  expect(moodById('focus')?.name).toBe('Focus');
  expect(moodById('nope')).toBeUndefined();
  const json = moodToJson(MOODS[0]);
  expect(json).toBe(JSON.stringify(MOODS[0], null, 2));
  expect(json).toContain('\n  "id"');
});

test('scaleNote wraps by octaves in both directions', () => {
  expect(scaleNote('major', 60, 0)).toBe(60);
  expect(scaleNote('major', 60, 7)).toBe(72);
  expect(scaleNote('major', 60, 14)).toBe(84);
  expect(scaleNote('major', 60, 21)).toBe(96);
  expect(scaleNote('major', 60, -1)).toBe(59);
  expect(scaleNote('major', 60, -7)).toBe(48);
  expect(scaleNote('pentatonic', 60, 0)).toBe(60);
  expect(scaleNote('pentatonic', 60, 5)).toBe(72);
  expect(scaleNote('pentatonic', 60, -1)).toBe(57);
});

test('midiToHz uses A4 = 69 = 440', () => {
  expect(midiToHz(69)).toBeCloseTo(440, 10);
  expect(midiToHz(57)).toBeCloseTo(220, 10);
});

test('blendParams matches the ends and stays between in the middle', () => {
  expect(blendParams(A, B, 0)).toEqual(A);
  expect(blendParams(A, B, 1)).toEqual(B);
  expect(blendParams(A, B, -1)).toEqual(A);
  expect(blendParams(A, B, 2)).toEqual(B);

  expect(smoothstep(0.5)).toBe(0.5);
  const mid = blendParams(A, B, 0.5);
  for (const key of Object.keys(A) as (keyof MoodParams)[]) {
    const value = mid[key];
    expect(value).toBeGreaterThanOrEqual(Math.min(A[key], B[key]));
    expect(value).toBeLessThanOrEqual(Math.max(A[key], B[key]));
  }
});

test('crossfadeProgress covers the edges and the middle', () => {
  expect(crossfadeProgress(10, 5, 5)).toBe(0);
  expect(crossfadeProgress(10, 10, 5)).toBe(0);
  expect(crossfadeProgress(10, 12.5, 5)).toBeCloseTo(0.5, 10);
  expect(crossfadeProgress(10, 20, 5)).toBe(1);
  expect(crossfadeProgress(10, 10, 0)).toBe(1);
  expect(crossfadeProgress(10, 10, -3)).toBe(1);
});

test('timeOfDayTint is continuous and neutral at midday', () => {
  const before = timeOfDayTint(8.99);
  const at = timeOfDayTint(9);
  expect(before.tempoScale).toBeCloseTo(at.tempoScale, 10);
  expect(before.cutoffScale).toBeCloseTo(at.cutoffScale, 10);
  expect(before.warmth).toBeCloseTo(at.warmth, 10);

  expect(timeOfDayTint(12)).toEqual({ tempoScale: 1, cutoffScale: 1, warmth: 0 });
  expect(timeOfDayTint(24)).toEqual(timeOfDayTint(0));
  expect(timeOfDayTint(6).tempoScale).toBeCloseTo(0.9, 10);
  expect(timeOfDayTint(20).warmth).toBeCloseTo(1, 10);
  expect(timeOfDayTint(2).tempoScale).toBeCloseTo(0.85, 10);
});

test('applyTint scales tempo and cutoff only', () => {
  const tinted = applyTint(A, { tempoScale: 0.9, cutoffScale: 0.8, warmth: 1 });
  expect(tinted.tempo).toBeCloseTo(A.tempo * 0.9, 10);
  expect(tinted.cutoff).toBeCloseTo(A.cutoff * 0.8, 10);
  expect(tinted.density).toBe(A.density);

  const neutral = applyTint(A, timeOfDayTint(12));
  expect(neutral).toEqual(A);
});
