import { describe, expect, it } from 'bun:test';
import { BANDS, restoreSettings } from './beats';
import { BEAT_MAX, CLOUD_MAX, DEFAULT_SHAPE, RING, STREAMS, beatGain, cloudGain, orbitGains, orbitHz, streamAngle, streamAt, streamGain, streamHeight } from './place';

describe('dusud · binaural placement', () => {
  it('spread 1 puts the streams evenly all the way round, none on top of another', () => {
    const a = Array.from({ length: STREAMS }, (_, k) => streamAngle(k, STREAMS, 1));
    const gaps = a.slice(1).map((x, i) => x - a[i]!);
    for (const g of gaps) expect(g).toBeCloseTo((2 * Math.PI) / STREAMS, 9);
    expect(a[0]! + 2 * Math.PI - a[STREAMS - 1]!).toBeCloseTo((2 * Math.PI) / STREAMS, 9);
  });

  it('spread 0 puts every stream in front; the fan is symmetric', () => {
    for (let k = 0; k < STREAMS; k++) expect(Math.abs(streamAngle(k, STREAMS, 0))).toBe(0);
    for (let k = 0; k < STREAMS; k++) expect(streamAngle(k, STREAMS, 0.5)).toBeCloseTo(-streamAngle(STREAMS - 1 - k, STREAMS, 0.5), 9);
    const front = streamAt(0, 1, { spread: 0, height: 0, orbit: 0 }, 0);
    expect(front.x).toBeCloseTo(0, 9); expect(front.z).toBeCloseTo(-RING, 9);
  });

  it('the oscillator gains give the same points as the plain maths, on the ring, at any orbit angle', () => {
    for (const th of [0, 0.7, 2, 4.4]) for (let k = 0; k < STREAMS; k++) {
      const a = streamAngle(k, STREAMS, 0.8) + th;
      const p = streamAt(k, STREAMS, { ...DEFAULT_SHAPE, spread: 0.8 }, th);
      expect(p.x).toBeCloseTo(RING * Math.sin(a), 9);
      expect(p.z).toBeCloseTo(-RING * Math.cos(a), 9);
      expect(Math.hypot(p.x, p.z)).toBeCloseTo(RING, 9);
    }
    const g = orbitGains(0);
    expect(g.xs).toBeCloseTo(RING); expect(g.zc).toBeCloseTo(-RING);
  });

  it('height fans up and down within the ring and is flat at 0', () => {
    const ys = Array.from({ length: STREAMS }, (_, k) => streamHeight(k, STREAMS, 1));
    expect(Math.max(...ys)).toBeGreaterThan(0); expect(Math.min(...ys)).toBeLessThan(0);
    for (const y of ys) expect(Math.abs(y)).toBeLessThanOrEqual(RING * 0.75 + 1e-9);
    for (let k = 0; k < STREAMS; k++) expect(Math.abs(streamHeight(k, STREAMS, 0))).toBe(0);
  });

  it('orbit is clamped to ±12 turns a minute; streams sum by power to one voice', () => {
    expect(orbitHz(6)).toBeCloseTo(0.1); expect(orbitHz(100)).toBeCloseTo(0.2); expect(orbitHz(-100)).toBeCloseTo(-0.2); expect(orbitHz(Number.NaN)).toBe(0);
    expect(streamGain(STREAMS) ** 2 * STREAMS).toBeCloseTo(1, 9);
  });
});

describe('safety', () => {
  it('levels are capped and never negative, whatever is asked', () => {
    expect(cloudGain(5)).toBe(CLOUD_MAX); expect(cloudGain(-1)).toBe(0); expect(cloudGain(Number.NaN)).toBe(0);
    expect(beatGain(5)).toBe(BEAT_MAX); expect(beatGain(-1)).toBe(0);
    expect(20 * Math.log10(BEAT_MAX)).toBeLessThan(-25);
  });

  it('restored beat settings always open off and inside their ranges', () => {
    const r = restoreSettings({ on: true, band: 'gamma', carrier: 9000, beat: 500, level: 7 });
    expect(r.on).toBe(false); expect(r.band).toBe('gamma');
    expect(r.carrier).toBe(500); expect(r.beat).toBe(50); expect(r.level).toBe(1);
    const bad = restoreSettings({ band: 'loud', carrier: 'x' });
    expect(bad.band).toBe('alpha'); expect(bad.carrier).toBe(200); expect(bad.on).toBe(false);
    expect(restoreSettings(null).on).toBe(false);
    expect(Object.keys(BANDS)).toEqual(['delta', 'theta', 'alpha', 'beta', 'gamma']);
  });
});
