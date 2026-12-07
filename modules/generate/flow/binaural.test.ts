import { describe, expect, test } from 'bun:test';
import { BANDS, bandOf, binauralPair, DEFAULT_BINAURAL, followBeat, resolveBeat } from './binaural';

describe('binaural', () => {
  test('left is the carrier, right is carrier + beat, both clamped', () => {
    expect(binauralPair(200, 10)).toEqual({ left: 200, right: 210 });
    expect(binauralPair(2000, 100)).toEqual({ left: 500, right: 550 });
    expect(binauralPair(10, 0)).toEqual({ left: 60, right: 60.5 });
  });
  test('follow maps energy onto delta..beta, monotonically', () => {
    expect(followBeat(0)).toBeCloseTo(2);
    expect(followBeat(1)).toBeCloseTo(18);
    let last = 0;
    for (let e = 0; e <= 1; e += 0.05) { expect(followBeat(e)).toBeGreaterThan(last); last = followBeat(e); }
  });
  test('bands', () => {
    expect(bandOf(2)).toBe('delta');
    expect(bandOf(4)).toBe('theta');
    expect(bandOf(10)).toBe('alpha');
    expect(bandOf(13)).toBe('beta');
    expect(bandOf(40)).toBe('gamma');
    for (const [name, b] of Object.entries(BANDS)) expect(bandOf(b.beat)).toBe(name as never);
  });
  test('resolveBeat keeps a beat inside its band, else the band default', () => {
    expect(resolveBeat({ ...DEFAULT_BINAURAL, band: 'alpha', beat: 11 }, 0)).toBe(11);
    expect(resolveBeat({ ...DEFAULT_BINAURAL, band: 'theta', beat: 11 }, 0)).toBe(6);
    expect(resolveBeat({ ...DEFAULT_BINAURAL, band: 'follow' }, 1)).toBeCloseTo(18);
    expect(DEFAULT_BINAURAL.on).toBe(false);
  });
});
