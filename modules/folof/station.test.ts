import { describe, expect, test } from 'bun:test';
import type { HostAsk } from './director';
import type { Graph } from './graph';
import type { FolofPlayer } from './player';
import { directorFor, presetGraph } from './presets';
import { MELD_SECONDS, steerPlayer } from './remote';
import { fadeStep, knownPreset, seeThrough } from './station';

describe('folof on the station', () => {
  test('knows its presets', () => {
    expect(knownPreset('voxel-shell')).toBe(true);
    expect(knownPreset('voxel-overlay')).toBe(true);
    expect(knownPreset('nope')).toBe(false);
  });
  test('a preset that drops its ground lies over Holo; the others replace it', () => {
    expect(seeThrough(presetGraph('voxel-overlay'))).toBe(true);
    expect(seeThrough(presetGraph('voxel-shell'))).toBe(false);
    expect(seeThrough(presetGraph('voxel-chrome'))).toBe(false);
    expect(seeThrough(null)).toBe(false);
  });
  test('the layer fades in and out over the meld, never in one frame', () => {
    let m = 0, frames = 0;
    while (m < 1) { const n = fadeStep(m, 1, 1 / 60); expect(n - m).toBeLessThanOrEqual(1 / 60 / MELD_SECONDS + 1e-9); m = n; frames++; }
    expect(frames).toBeGreaterThanOrEqual(Math.floor(MELD_SECONDS * 60));
    expect(fadeStep(1, 1, 1)).toBe(1);
    expect(fadeStep(0.5, 0, 100)).toBe(0);
    expect(fadeStep(0, 0, 1 / 60)).toBe(0);
  });
});

/** A player without WebGL: records what the host asked of it. */
function fakePlayer(preset: string) {
  const calls: { graph: Graph; meld: number }[] = [];
  let director = directorFor(preset);
  const p = {
    strength: 0.7,
    get director() { return director; },
    setDirector(d: typeof director) { director = d; },
    setGraph(graph: Graph, meld = 0) { calls.push({ graph, meld }); },
  };
  return { p: p as unknown as FolofPlayer, calls };
}

describe('steerPlayer (overlay and station)', () => {
  test('a preset ask melds, never cuts, and a running shell keeps its director', () => {
    const { p, calls } = fakePlayer('voxel-shell');
    const shell = p.director;
    const seen: string[] = [];
    const { ask, stop } = steerPlayer(p, (id) => presetGraph(id), { follow: false, onPreset: (id) => seen.push(id) });
    ask({ preset: 'voxel-ecto-bloom' } as HostAsk);
    expect(calls).toHaveLength(1);
    expect(calls[0].meld).toBe(MELD_SECONDS);
    expect(seen).toEqual(['voxel-ecto-bloom']);
    expect(p.director).toBeNull(); // no shell on a preset without one
    ask({ preset: 'voxel-shell' } as HostAsk);
    const fresh = p.director;
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(shell);
    ask({ preset: 'voxel-shell' } as HostAsk);
    expect(p.director).toBe(fresh); // shell to shell: its history stays
    expect(calls.every((c) => c.meld === MELD_SECONDS)).toBe(true);
    stop();
  });
  test('an unknown preset is ignored; strength is clamped', () => {
    const { p, calls } = fakePlayer('voxel-chrome');
    const { ask } = steerPlayer(p, (id) => presetGraph(id), { follow: false });
    ask({ preset: 'nope' } as HostAsk);
    expect(calls).toHaveLength(0);
    ask({ strength: 3 } as HostAsk);
    expect(p.strength).toBe(1);
  });
  test('a remote line reaches the host as a meld on the next frame, under Reduce Motion too', () => {
    for (const reduce of [false, true]) {
      const { p, calls } = fakePlayer('voxel-shell');
      steerPlayer(p, (id) => presetGraph(id), { follow: false });
      p.director!.run('preset voxel-chrome', 'remote');
      expect(calls).toHaveLength(0); // queued, not run mid-frame
      p.director!.step(1, presetGraph('voxel-shell')!, () => {}, reduce);
      expect(calls).toHaveLength(1);
      expect(calls[0].meld).toBe(MELD_SECONDS);
    }
  });
});
