import { describe, expect, test } from 'bun:test';
import { GENRES } from './genres';
import { parseChord } from './harmony';

describe('genres', () => {
  test('every genre speaks a harmonic language whose chords parse', () => {
    for (const g of GENRES) {
      expect(g.harmony).toBeDefined();
      expect(g.harmony!.progressions.length).toBeGreaterThanOrEqual(2);
      for (const prog of g.harmony!.progressions) {
        expect(prog.length).toBe(4);
        for (const t of prog) expect(() => parseChord(t, { tonic: 0, mode: g.mode })).not.toThrow();
      }
    }
  });
  test('classical has no drums and real cadences', () => {
    const c = GENRES.find((g) => g.id === 'classical')!;
    expect(c.lanes).toEqual({});
    expect(c.params.drums).toBe(0);
    expect(c.harmony!.style).toBe('functional');
    // The first progression ends V7 -> I: an authentic cadence.
    expect(c.harmony!.progressions[0].slice(-2)).toEqual(['V7', 'I']);
  });
  test('new genres keep their distance on the pad', () => {
    for (const id of ['classical', 'cinematic']) {
      const a = GENRES.find((g) => g.id === id)!;
      for (const b of GENRES) {
        if (b.id === id) continue;
        expect(Math.hypot(a.energy - b.energy, a.warmth - b.warmth)).toBeGreaterThanOrEqual(0.12);
      }
    }
  });
});
