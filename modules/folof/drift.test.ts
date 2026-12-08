import { describe, expect, test } from 'bun:test';
import { DEFAULT_DRIFT, Drift, applyDrift, driftNeedsLovedPeers, isChromeLeftoverPeers, isVoxelDefaultSeed, parseDrift, pickLook, wanderAt } from './drift';
import { parseCommand } from './commands';

const seq = (xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]!; };

describe('folof drift', () => {
  test('picks by weight and never repeats the look on screen', () => {
    const looks = [{ id: 'a', weight: 1 }, { id: 'b', weight: 3 }];
    expect(pickLook(looks, 'a', seq([0.1]))).toBe('b');
    expect(pickLook(looks, 'b', seq([0.9]))).toBe('a');
    expect(pickLook(looks, null, seq([0.1]))).toBe('a');
    expect(pickLook(looks, null, seq([0.5]))).toBe('b');
    expect(pickLook([], null, Math.random)).toBeNull();
    expect(pickLook([{ id: 'a', weight: 1 }], 'a', Math.random)).toBe('a');
  });
  test('holds, then moves; a section change moves it early, after the minimum', () => {
    const looks = [{ id: 'voxel-shell', weight: 1 }, { id: 'voxel-ecto-bloom', weight: 1 }, { id: 'voxel-chrome', weight: 1 }];
    const d = new Drift({ ...DEFAULT_DRIFT, on: true, hold: 60, vary: 0, min: 20, looks });
    expect(d.step(0, 'voxel-shell')).toBeNull();
    expect(d.step(30, 'voxel-shell')).toBeNull();
    const next = d.step(61, 'voxel-shell');
    expect(next).not.toBeNull(); expect(next).not.toBe('voxel-shell');
    d.section(70); expect(d.step(71, next)).toBeNull(); // under the minimum
    d.section(85); expect(d.step(86, next)).not.toBeNull();
  });
  test('off does nothing; patches merge, replace and drop', () => {
    expect(new Drift().step(1000, 'x')).toBeNull();
    expect(DEFAULT_DRIFT.looks).toEqual([]);
    let s = applyDrift(DEFAULT_DRIFT, { weights: { 'prism-drift': 2, 'voxel-chrome': 0 } });
    expect(s.looks.map((l) => l.id)).toEqual(['prism-drift']);
    s = applyDrift(s, { weights: { a: 1 }, replace: true, hold: 1 });
    expect(s.looks).toEqual([{ id: 'a', weight: 1 }]); expect(s.hold).toBe(5);
  });
  test('the early voxel trio counts as an unset seed (chrome equal-peer fix)', () => {
    expect(isVoxelDefaultSeed([])).toBe(true);
    expect(isVoxelDefaultSeed([{ id: 'voxel-shell', weight: 3 }, { id: 'voxel-ecto-bloom', weight: 2 }, { id: 'voxel-chrome', weight: 2 }])).toBe(true);
    expect(isVoxelDefaultSeed([{ id: 'voxel-shell', weight: 1 }, { id: 'prism-drift', weight: 1 }])).toBe(false);
  });
  test('leftover chrome-in-peers pools need a loved rebalance', () => {
    const loved = ['prism-breathe', 'star-drift'];
    const leftover = [{ id: 'prism-breathe', weight: 1 }, { id: 'voxel-chrome', weight: 1 }, { id: 'star-drift', weight: 1 }];
    expect(isChromeLeftoverPeers(leftover, loved)).toBe(true);
    expect(driftNeedsLovedPeers(leftover, loved)).toBe(true);
    expect(isChromeLeftoverPeers([{ id: 'prism-breathe', weight: 1 }, { id: 'star-drift', weight: 1 }], loved)).toBe(false);
    expect(isChromeLeftoverPeers([{ id: 'voxel-chrome', weight: 2 }, { id: 'prism-breathe', weight: 1 }], loved)).toBe(false);
  });
  test('the wander stays in range, moves, and is zero at amount 0', () => {
    const base = { density: 0.34, height: 4, hue: 0.5 };
    expect(wanderAt(10, 0, base)).toEqual(base);
    const a = wanderAt(10, 1, base), b = wanderAt(200, 1, base);
    expect(a.density).not.toBe(b.density);
    for (let t = 0; t < 2000; t += 37) { const w = wanderAt(t, 1, base); expect(w.density!).toBeGreaterThanOrEqual(0.08); expect(w.height!).toBeLessThanOrEqual(8); }
    expect(wanderAt(1, 1, { foo: 1 })).toEqual({});
  });
  test('shell: drift and density lines', () => {
    expect(parseDrift(['on'])).toEqual({ patch: { on: true }, out: 'drift on' });
    const p = parseCommand('drift voxel-shell=3 prism-drift=1');
    expect(p.drift).toEqual({ weights: { 'voxel-shell': 3, 'prism-drift': 1 }, replace: true, on: true });
    expect(parseCommand('drift hold 120').drift).toEqual({ hold: 120 });
    expect(parseCommand('drift nonsense').ok).toBe(false);
    expect(parseCommand('density 0.6').set.density).toBe(0.6);
  });
});

describe('overlay drift options', () => {
  test('drift=a:3,b and timing come from the URL; unknown presets drop out', async () => {
    const { overlayOptions } = await import('./overlay');
    const o = overlayOptions('?preset=voxel-shell&drift=voxel-shell:3,voxel-chrome,nope:2&hold=120&meld=6&follow=0');
    expect(o.drift?.weights).toEqual({ 'voxel-shell': 3, 'voxel-chrome': 1 });
    expect(o.drift?.hold).toBe(120); expect(o.drift?.meld).toBe(6); expect(o.drift?.follow).toBe(false);
    expect(overlayOptions('?preset=voxel-shell').drift).toBeNull();
  });
});
