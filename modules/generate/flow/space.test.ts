import { expect, test } from 'bun:test';
import { feltTarget, fold, octaveOf, slew, stepTicks } from './clock';
import {
  applySoundscape, laneFactor, leaderOf, mixWeights, padWeights, tunnelDepth, tunnelShape, type Place,
} from './blend';
import { GENRES } from './genres';
import { MOODS } from './moods';

const places = new Map<string, Place>([...MOODS, ...GENRES].map((a) => [a.id, a]));

test('tempo takes the short way round the octave circle', () => {
  // Lo-fi 76 to house 122: down to 61 (house at double time), not up through the 90s.
  expect(feltTarget([{ weight: 1, tempo: 122 }], 76)).toBeCloseTo(61, 6);
  // Halfway, the felt tempo sits between 76 and 61 in log space.
  const mid = feltTarget([{ weight: 0.5, tempo: 76 }, { weight: 0.5, tempo: 122 }], 76);
  expect(mid).toBeCloseTo(Math.sqrt(76 * 61), 6);
  // Downtempo 80 to DnB 174: DnB is felt at 87.
  expect(feltTarget([{ weight: 1, tempo: 174 }], 80)).toBeCloseTo(87, 6);
  expect(feltTarget([], 90)).toBe(90);
});

test('octaves, step ticks, folding and slew', () => {
  expect(octaveOf(174, 87)).toBe(1);
  expect(octaveOf(58, 116)).toBe(-1);
  expect(octaveOf(120, 118)).toBe(0);
  expect(octaveOf(400, 60)).toBe(1); // clamped
  expect([stepTicks(1), stepTicks(0), stepTicks(-1)]).toEqual([1, 2, 4]);
  expect(fold(174)).toBe(87);
  expect(fold(40)).toBe(80);
  expect(fold(100)).toBe(100);
  expect(slew(100, 200, 0.01)).toBeCloseTo(101, 6);
  expect(slew(100, 50, 0.01)).toBeCloseTo(100 / 1.01, 6);
  expect(slew(100, 100.5, 0.01)).toBeCloseTo(100.5, 6);
});

test('pad weights: an anchor owns its own spot, and far corners still pick someone', () => {
  const g = GENRES.map((a) => ({ id: a.id, energy: a.energy, warmth: a.warmth }));
  for (const a of g) expect(padWeights(a.energy, a.warmth, g)[a.id]).toBeGreaterThan(0.6);
  const corner = padWeights(0, 1, g);
  expect(Object.values(corner).reduce((x, y) => x + y, 0)).toBeCloseTo(1, 6);
});

test('mixWeights normalises and leaderOf holds with hysteresis', () => {
  const w = mixWeights({ lofi: 1 }, { techno: 1 }, 0.25);
  expect(w.lofi).toBeCloseTo(0.75, 6);
  expect(w.techno).toBeCloseTo(0.25, 6);
  expect(leaderOf({ a: 0.52, b: 0.48 }, 'b')).toBe('b');
  expect(leaderOf({ a: 0.6, b: 0.4 }, 'b')).toBe('a');
  expect(leaderOf({ a: 0.52, b: 0.48 }, null)).toBe('a');
});

test('tunnel: near pairs barely dip, distant pairs go all the way', () => {
  const near = tunnelDepth({ lofi: 1 }, { downtempo: 1 }, places);
  const far = tunnelDepth({ ambient: 1 }, { dnb: 1 }, places);
  expect(near).toBeLessThanOrEqual(0.25);
  expect(far).toBe(1);
  expect(tunnelDepth({ lofi: 1 }, { lofi: 1 }, places)).toBe(0);
  expect(tunnelShape(0)).toBe(0);
  expect(tunnelShape(1)).toBeCloseTo(0, 10);
  expect(tunnelShape(0.5)).toBe(1);
});

test('soundscape: S = 0 leaves params alone, S = 1 is dark, wet and slow; the kick goes last', () => {
  const p = GENRES.find((g) => g.id === 'techno')!.params;
  expect(applySoundscape(p, 0)).toEqual(p);
  const s = applySoundscape(p, 1);
  expect(s.cutoff).toBeLessThanOrEqual(2500);
  expect(s.space).toBeGreaterThanOrEqual(0.8);
  expect(s.chordBars).toBeGreaterThanOrEqual(16);
  expect(s.stab).toBe(0);
  expect(laneFactor('kick', 0.5)).toBeGreaterThan(laneFactor('snare', 0.5));
  expect(laneFactor('snare', 0.5)).toBeGreaterThan(laneFactor('hat', 0.5));
  expect(laneFactor('kick', 1)).toBe(0);
});

import { flowSoundscape, flowWeights, ultradian } from './blend';

test('flow walks the genre space from calm to energised, keeping the mood', () => {
  const genres = GENRES.map((g) => ({ id: g.id, energy: g.energy, warmth: g.warmth }));
  const calm = flowWeights('calm', 0.35, 0, genres);
  const hot = flowWeights('calm', 0.35, 1, genres);
  expect(calm.calm).toBeCloseTo(0.4);
  expect(hot.calm).toBeCloseTo(0.4);
  expect((calm.ambient ?? 0)).toBeGreaterThan(0.3);
  expect((hot.dnb ?? 0) + (hot.techno ?? 0)).toBeGreaterThan(0.3);
  expect(flowSoundscape(0)).toBeCloseTo(0.4);
  expect(flowSoundscape(1)).toBe(0);
  expect(ultradian(0)).toBe(1);
  expect(ultradian(50)).toBeCloseTo(0);
  expect(ultradian(100)).toBeCloseTo(1);
});
