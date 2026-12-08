import { describe, expect, test } from 'bun:test';
import type { HostAsk } from './director';
import type { Graph } from './graph';
import type { FolofPlayer } from './player';
import { directorFor, FOLOF_LOOK, presetById, presetGraph, PRESETS, stationLooks } from './presets';
import { parseCommand } from '../broadcast/chat/commands';
import { MELD_SECONDS, steerPlayer } from './remote';
import { fadeStep, knownPreset, seeThrough, stationDrift } from './station';
import { driftFirst, driftSpecFrom, driftSpecParams } from './drift';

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
    const { ask, stop } = steerPlayer(p, (id) => presetGraph(id), { preset: 'voxel-shell', follow: false, onPreset: (id) => seen.push(id) });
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
    const { ask, stop } = steerPlayer(p, (id) => presetGraph(id), { preset: 'voxel-chrome', follow: false });
    ask({ preset: 'nope' } as HostAsk);
    expect(calls).toHaveLength(0);
    ask({ strength: 3 } as HostAsk);
    expect(p.strength).toBe(1);
    stop();
  });
  test('a remote line reaches the host as a meld on the next frame, under Reduce Motion too', () => {
    for (const reduce of [false, true]) {
      const { p, calls } = fakePlayer('voxel-shell');
      const { stop } = steerPlayer(p, (id) => presetGraph(id), { preset: 'voxel-shell', follow: false });
      p.director!.run('preset voxel-chrome', 'remote');
      expect(calls).toHaveLength(0); // queued, not run mid-frame
      p.director!.step(1, presetGraph('voxel-shell')!, () => {}, reduce);
      expect(calls).toHaveLength(1);
      expect(calls[0].meld).toBe(MELD_SECONDS);
      stop();
    }
  });
  test('drift: a start drift is on, a remote drift line changes it, the current preset is tracked', () => {
    const { p } = fakePlayer('voxel-shell');
    const s = steerPlayer(p, (id) => presetGraph(id), { preset: 'voxel-shell', follow: false, drift: stationDrift('voxel-shell:3,voxel-ecto-bloom:2 hold=120 meld=4') });
    expect(s.drift.settings).toMatchObject({ on: true, hold: 120, meld: 4, looks: [{ id: 'voxel-shell', weight: 3 }, { id: 'voxel-ecto-bloom', weight: 2 }] });
    p.director!.run('drift add star-drift 2', 'remote');
    p.director!.run('drift hold 60', 'remote');
    p.director!.step(1, presetGraph('voxel-shell')!, () => {}, false);
    expect(s.drift.settings.looks.map((l) => l.id)).toContain('star-drift');
    expect(s.drift.settings.hold).toBe(60);
    s.ask({ preset: 'voxel-chrome' });
    expect(s.current()).toBe('voxel-chrome');
    s.ask({ drift: stationDrift(null)! });
    expect(s.drift.settings.on).toBe(false);
    s.stop();
  });
});

describe('a stream\'s drift in one line', () => {
  test('reads like the overlay\'s options and turns into its URL params and back', () => {
    const spec = 'voxel-shell:3,voxel-ecto-bloom:2,prism-drift hold=90 meld=4 wander=0.5 follow=1';
    const q = driftSpecParams(spec)!;
    expect(q).toEqual({ drift: 'voxel-shell:3,voxel-ecto-bloom:2,prism-drift', hold: '90', meld: '4', wander: '0.5', follow: '1' });
    expect(driftSpecFrom(new URLSearchParams(q))).toBe('voxel-shell:3,voxel-ecto-bloom:2,prism-drift hold=90 meld=4 wander=0.5 follow=1');
    expect(driftFirst(spec)).toBe('voxel-shell');
    expect(driftSpecParams('voxel-shell hold=ninety')).toBeNull();
    expect(driftSpecParams('../x:3')).toBeNull();
    expect(driftSpecParams('a hold=90 rm=1')).toBeNull();
  });
  test('as a station patch: replaces the set, drops unknown looks, empty turns it off', () => {
    expect(stationDrift('voxel-shell:3,nope:2 hold=90')).toMatchObject({ on: true, replace: true, weights: { 'voxel-shell': 3 }, hold: 90 });
    expect(stationDrift('')).toEqual({ on: false });
    expect(stationDrift(null)).toEqual({ on: false });
    expect(stationDrift('not a drift!')).toBeNull();
  });
});

describe('the voxel garden on the stream', () => {
  test('it is a loved look, so the autopilot falls back to it', () => {
    expect(PRESETS.filter((p) => p.loved && !p.experimental).map((p) => p.id)).toContain('voxel-chrome');
  });
  test('viewers can pick it with !look, by name or id, as a folof look', () => {
    const looks = stationLooks();
    expect(looks).toContainEqual({ id: 'folof:voxel-chrome', name: 'Chrome voxel garden' });
    expect(parseCommand('!look chrome voxel', looks)).toEqual({ kind: 'look', id: 'folof:voxel-chrome' });
    expect(parseCommand('!look voxel-chrome', looks)).toEqual({ kind: 'look', id: 'folof:voxel-chrome' });
    expect(knownPreset('folof:voxel-chrome'.slice(FOLOF_LOOK.length))).toBe(true);
  });
  test('every folof stream look is a known preset and none needs a camera', () => {
    for (const l of stationLooks()) { const id = l.id.slice(FOLOF_LOOK.length); expect(knownPreset(id)).toBe(true); expect(presetById(id)?.experimental).toBeFalsy(); }
  });
});
