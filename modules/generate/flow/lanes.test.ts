import { test, expect } from 'bun:test';
import type { ModeName } from './types';
import {
  CYCLE_TICKS,
  LANES,
  blendHits,
  expandLane,
  fires,
  makeRanks,
  mulberry32,
  parseBassLine,
  parseLane,
} from './lanes';
import { MODES, fieldDegrees, scaleNote, stepMode } from './scales';

const flat = (prob: number, vel: number) => Array.from({ length: CYCLE_TICKS }, () => ({ prob, vel }));
const nonZero = (hits: { prob: number }[]) => hits.flatMap((hit, i) => (hit.prob > 0 ? [i] : []));

test('parseLane reads every character', () => {
  const pattern = 'X.x.o.5.........'; // 7 + 9 = 16
  expect(pattern.length).toBe(16);
  const hits = parseLane(pattern);
  expect(hits.length).toBe(16);
  expect(hits[0]).toEqual({ prob: 1, vel: 1 });
  expect(hits[1]).toEqual({ prob: 0, vel: 0 });
  expect(hits[2]).toEqual({ prob: 1, vel: 0.7 });
  expect(hits[4]).toEqual({ prob: 1, vel: 0.3 });
  expect(hits[6]).toEqual({ prob: 0.5, vel: 0.5 });
  expect(hits[7]).toEqual({ prob: 0, vel: 0 });
});

test('parseLane rejects bad lengths and unknown characters', () => {
  expect(() => parseLane('x'.repeat(15))).toThrow();
  expect(() => parseLane('q' + '.'.repeat(15))).toThrow();
});

test('expandLane places steps at the right ticks', () => {
  const lane = parseLane('X..x............');
  expect(nonZero(expandLane(lane, 1))).toEqual([0, 3, 16, 19, 32, 35, 48, 51]);
  expect(nonZero(expandLane(lane, 0))).toEqual([0, 6, 32, 38]);
  expect(nonZero(expandLane(lane, -1))).toEqual([0, 12]);
});

test('expandLane fills 64/32/16 ticks for an all-hit lane', () => {
  const lane = parseLane('x'.repeat(16));
  expect(nonZero(expandLane(lane, 1)).length).toBe(64);
  expect(nonZero(expandLane(lane, 0)).length).toBe(32);
  expect(nonZero(expandLane(lane, -1)).length).toBe(16);
  // fresh objects each call
  const a = expandLane(lane, 0);
  const b = expandLane(lane, 0);
  expect(a[0]).not.toBe(b[0]);
});

test('makeRanks is deterministic, in range, and differs per lane', () => {
  const a = makeRanks(3);
  const b = makeRanks(3);
  for (const lane of LANES) {
    expect(a[lane].length).toBe(CYCLE_TICKS);
    expect(Array.from(a[lane])).toEqual(Array.from(b[lane]));
    for (const value of a[lane]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  }
  expect(Array.from(a.kick)).not.toEqual(Array.from(a.snare));
  expect(mulberry32(1)()).not.toBe(mulberry32(2)());
});

test('blendHits weights probabilities and velocities', () => {
  const mixed = blendHits([
    { weight: 0.25, hits: flat(1, 1) },
    { weight: 0.75, hits: flat(0, 0) },
  ]);
  expect(mixed.prob[0]).toBeCloseTo(0.25, 6);
  expect(mixed.vel[0]).toBeCloseTo(1, 6);

  const vel = blendHits([
    { weight: 1, hits: flat(1, 1) },
    { weight: 3, hits: flat(0.5, 0.2) },
  ]);
  expect(vel.prob[0]).toBeCloseTo(0.625, 6);
  expect(vel.vel[0]).toBeCloseTo(0.52, 6);

  const none = blendHits([{ weight: 0, hits: flat(1, 1) }]);
  expect(none.prob[0]).toBe(0);
  expect(none.vel[0]).toBe(0);
});

test('fires is a strict rank < prob test', () => {
  expect(fires(0.2, 0.3)).toBe(true);
  expect(fires(0.3, 0.3)).toBe(false);
});

test('parseBassLine reads rests, holds, suffixes and octaves', () => {
  const slots = parseBassLine('1! . 1 8~ 3 - . 5, . . . . . . . .');
  expect(slots.length).toBe(16);
  expect(slots[0]).toEqual({ degree: 0, octave: 0, accent: true, slide: false });
  expect(slots[1]).toBeNull();
  expect(slots[2]).toEqual({ degree: 0, octave: 0, accent: false, slide: false });
  expect(slots[3]).toEqual({ degree: 7, octave: 0, accent: false, slide: true });
  expect(slots[4]).toEqual({ degree: 2, octave: 0, accent: false, slide: false });
  expect(slots[5]).toBe('hold');
  expect(slots[7]).toEqual({ degree: 4, octave: -1, accent: false, slide: false });
  expect(slots.slice(8)).toEqual(Array(8).fill(null));
});

test('parseBassLine rejects wrong token counts and bad syntax', () => {
  expect(() => parseBassLine(Array(15).fill('.').join(' '))).toThrow();
  expect(() => parseBassLine(Array(16).fill('9').join(' '))).toThrow();
  expect(() => parseBassLine('- ' + Array(15).fill('.').join(' '))).toThrow();
});

test('stepMode walks the ladder one rung and jumps from pentatonic', () => {
  expect(stepMode('lydian', 'phrygian')).toBe('major');
  expect(stepMode('phrygian', 'dorian')).toBe('minor');
  expect(stepMode('dorian', 'pentatonic')).toBe('pentatonic');
  expect(stepMode('major', 'major')).toBe('major');
  expect(stepMode('lydian', 'major')).toBe('major');
});

test('fieldDegrees yields notes with no semitone neighbours', () => {
  for (const mode of Object.keys(MODES) as ModeName[]) {
    const classes = fieldDegrees(mode).map((d) => ((scaleNote(mode, 0, d) % 12) + 12) % 12);
    expect(new Set(classes).size).toBe(classes.length);
    for (let i = 0; i < classes.length; i += 1) {
      for (let j = i + 1; j < classes.length; j += 1) {
        const diff = Math.abs(classes[i] - classes[j]);
        expect(Math.min(diff, 12 - diff)).not.toBe(1);
      }
    }
  }
});
