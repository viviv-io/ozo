import { describe, expect, test } from 'bun:test';
import eye from '../states/iris-eye.json';
import { DEFAULT_SHAPE, maskImage, parseState, stateFilename } from './states';

describe('Iris state files', () => {
  test('round-trip the project eye with its shape, look, and signal', () => {
    const state = parseState(eye);
    expect(parseState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(state.shape.mask).toBe('eye');
  });

  test('reject malformed or unsafe state values', () => {
    expect(() => parseState({ ...eye, version: 2 })).toThrow('version');
    expect(() => parseState({ ...eye, emotionId: 'missing' })).toThrow('emotion');
    expect(() => parseState({ ...eye, shape: { ...eye.shape, softness: 900 } })).toThrow('Softness');
    expect(() => parseState({ ...eye, look: { ...eye.look, palette: ['red', '#000000', '#000000'] } })).toThrow('Palette');
    expect(() => parseState({ ...eye, signal: { ...eye.signal, energy: NaN } })).toThrow('Energy');
    expect(() => parseState({ ...eye, shape: { ...eye.shape, mask: 'torus', ringHole: 2 } })).toThrow('Ring opening');
    expect(() => parseState({ ...eye, shape: { ...eye.shape, mask: 'helix', helixTurns: 1.5 } })).toThrow('whole number');
    expect(() => parseState({ ...eye, shape: { ...eye.shape, mask: 'segmented-pillar', segments: 0 } })).toThrow('Segments');
  });

  test('loads legacy shapes and round-trips the new mask settings', () => {
    const legacy = parseState(eye);
    for (const mask of ['torus', 'helix', 'segmented-pillar'] as const) {
      const state = { ...legacy, shape: { ...legacy.shape, mask, ringHole: 0.7, helixTurns: 5, helixThickness: 6, segments: 8, segmentGap: 0.4 } };
      expect(parseState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    }
  });
});

describe('mask shaping', () => {
  test('unmasked canvas has no mask, eye arch and blur shape the SVG, ellipse uses an ellipse', () => {
    expect(maskImage(DEFAULT_SHAPE)).toBe('none');
    const eyeMask = decodeURIComponent(maskImage({ ...DEFAULT_SHAPE, mask: 'eye', arch: 31, softness: 2.2 }));
    expect(eyeMask).toContain('Q50 -6 94 25Q50 56');
    expect(eyeMask).toContain('stdDeviation="2.2"');
    expect(decodeURIComponent(maskImage({ ...DEFAULT_SHAPE, mask: 'ellipse' }))).toContain('<ellipse');
  });

  test('generates a safe suggested file name', () => {
    expect(stateFilename('../Iris Eye!')).toBe('iris-eye.json');
  });

  test('new masks use their specific shape settings', () => {
    const torus = decodeURIComponent(maskImage({ ...DEFAULT_SHAPE, mask: 'torus', ringHole: 0.5 }));
    expect(torus).toContain('fill-rule="evenodd"');
    expect(torus).toContain('a22 9.5');
    const helix = decodeURIComponent(maskImage({ ...DEFAULT_SHAPE, mask: 'helix', helixTurns: 2, helixThickness: 5 }));
    expect(helix).toContain('stroke-width="5"');
    expect((helix.match(/<path /g) ?? []).length).toBe(6);
    const pillar = decodeURIComponent(maskImage({ ...DEFAULT_SHAPE, mask: 'segmented-pillar', segments: 3, segmentGap: 0.5 }));
    expect((pillar.match(/<rect /g) ?? []).length).toBe(3);
    expect(pillar).toContain('height="7.000"');
  });
});
