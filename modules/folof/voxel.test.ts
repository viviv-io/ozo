import { describe, expect, test } from 'bun:test';
import { fragmentFor } from './glsl/common';
import { noiseGlsl } from './glsl/noise';
import { nodeDef } from './nodes';
import { parseGraph, renderOrder } from './graph';
import { PRESETS, presetGraph } from './presets';
import { VOXEL_NODES, VOXEL_PALETTES, VOXEL_STEPS } from './voxel';
import { captionLines, fillCaption } from './caption';
import { QualityGovernor, SHARP_SCALE } from './player';
import { overlayGraph, overlayOptions } from './overlay';

describe('chrome voxels', () => {
  test('the voxel and caption nodes are registered, params in range, xy pairs real', () => {
    for (const n of VOXEL_NODES) {
      expect(nodeDef(n.kind)).toBe(n);
      for (const p of n.params) { expect(p.value).toBeGreaterThanOrEqual(p.min); expect(p.value).toBeLessThanOrEqual(p.max); }
      for (const [a, b] of n.xy ?? []) { expect(n.params.some((p) => p.id === a)).toBe(true); expect(n.params.some((p) => p.id === b)).toBe(true); }
      const fs = fragmentFor(n.glsl!, n.params.map((p) => p.id), noiseGlsl(n.noise ?? []));
      for (const p of n.params) expect(fs).toContain(`uniform float p_${p.id};`);
      expect(fs).toContain('vec4 node(');
    }
  });
  test('the chrome environment can call the sky (declared before use)', () => {
    const g = nodeDef('voxel')!.glsl!;
    expect(g.indexOf('vec3 vxSky(vec3 d, VxPal P, float gridLit);')).toBeLessThan(g.indexOf('vec3 vxChromeEnv('));
  });
  test('the voxel shader has every param the brief asked for', () => {
    const ids = nodeDef('voxel')!.params.map((p) => p.id);
    for (const want of ['palette', 'height', 'density', 'vine', 'growth', 'grid', 'glow', 'reflect', 'angle', 'tilt', 'seed', 'ground', 'quality']) expect(ids).toContain(want);
    expect(VOXEL_PALETTES.length).toBeGreaterThanOrEqual(3);
  });
  test('it reacts to the feed and the music events, and stands still under Reduce Motion', () => {
    const g = nodeDef('voxel')!.glsl!;
    for (const u of ['uBeat', 'uKick', 'uLow', 'uNote', 'uPitch', 'uMotion', 'uStrength', 'uReduce']) expect(g).toContain(u);
    expect(g).toMatch(/still \? 0\.0 : uTime/);
  });
  test('the grid walk is bounded by the quality steps', () => {
    const g = nodeDef('voxel')!.glsl!;
    expect(g).toContain(`i < ${VOXEL_STEPS[2]}`);
    expect(VOXEL_STEPS[1]).toBeLessThanOrEqual(48);
  });
  test('three presets play it; the overlay one is see-through; all parse back the same', () => {
    const v = PRESETS.filter((p) => p.graph.nodes.some((n) => n.kind === 'voxel'));
    expect(v.map((p) => p.id)).toEqual(['voxel-chrome', 'voxel-shell', 'voxel-ecto-bloom', 'voxel-overlay']);
    for (const p of v) {
      const g = parseGraph(JSON.parse(JSON.stringify(p.graph)));
      expect(renderOrder(g).map((n) => n.id)).toEqual(renderOrder(p.graph).map((n) => n.id));
      expect(p.graph.nodes.flatMap((n) => n.maps ?? []).some((m) => m.param === 'vine' && m.source === 'rms')).toBe(true);
    }
    expect(presetGraph('voxel-overlay')!.nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(1);
  });
  test('Chrome voxel garden has no text; the shell feed keeps its font through a save', () => {
    expect(presetGraph('voxel-chrome')!.nodes.some((n) => n.kind === 'text')).toBe(false);
    const g = parseGraph(JSON.stringify(presetGraph('voxel-shell')));
    const shell = g.nodes.find((n) => n.id === 'shell')!;
    expect(shell.font).toBe('terminal');
    expect(renderOrder(g).map((n) => n.id)).toContain('shell');
  });
  test('the pump, grid and vine settings are there', () => {
    const ids = nodeDef('voxel')!.params.map((p) => p.id);
    for (const want of ['pump', 'pumpBy', 'pumpHeight', 'gridLines', 'spread', 'reach', 'vineWidth', 'leaves', 'sway', 'vineHue', 'vineWhere', 'finish', 'rave', 'shape', 'bounce']) expect(ids).toContain(want);
  });
});

describe('caption words', () => {
  test('three lines, missing ones empty', () => {
    expect(captionLines('a\nb\nc')).toEqual(['a', 'b', 'c']);
    expect(captionLines('only')).toEqual(['only', '', '']);
  });
  test('{date} and {time} fill from the clock; plain words stay as they are', () => {
    const at = new Date(2026, 0, 2, 2, 17);
    const out = fillCaption('x\n{date}\n{time}', at);
    expect(out).not.toContain('{');
    expect(out).toContain('17');
    expect(fillCaption('no tokens', at)).toBe('no tokens');
  });
});

describe('automatic quality', () => {
  test('slow frames step the scale down to a floor, never below', () => {
    const q = new QualityGovernor(0.5, 0.2);
    let s = 0.5;
    for (let i = 0; i < 600; i++) s = q.step(1 / 30, s);
    expect(s).toBe(0.2);
  });
  test('it steps back up when there is room, holds a while if that runs slow again, then tries again', () => {
    const q = new QualityGovernor(0.5, 0.2, 1 / 55, 30);
    let s = 0.5;
    for (let i = 0; i < 60; i++) s = q.step(1 / 30, s);
    const low = s; expect(low).toBeLessThan(0.5);
    for (let i = 0; i < 60 * 9; i++) s = q.step(1 / 60, s);
    expect(s).toBeGreaterThan(low);
    for (let i = 0; i < 90; i++) s = q.step(1 / 30, s);
    expect(q.held).toBe(true);
    const held = s;
    for (let i = 0; i < 60 * 20; i++) s = q.step(1 / 60, s);
    expect(s).toBe(held); // still inside the 30 s hold
    for (let i = 0; i < 60 * 30; i++) s = q.step(1 / 60, s);
    expect(q.held).toBe(false);
    expect(s).toBeGreaterThan(held); // the machine calmed down: it climbs again
  });
  test('a hard-edged graph gets a higher base and floor; retune clamps the scale into them', () => {
    const q = new QualityGovernor(0.5, 0.2);
    q.retune(SHARP_SCALE.base, SHARP_SCALE.floor);
    let s = 0.3; // left low by the last graph
    s = q.step(1 / 60, s); expect(s).toBe(0.6);
    for (let i = 0; i < 600; i++) s = q.step(1 / 20, s);
    expect(s).toBe(0.6); // never softer than the floor, however slow
    for (let i = 0; i < 60 * 60; i++) s = q.step(1 / 60, s);
    expect(s).toBe(1);
  });
  test('the voxel garden is marked sharp; soft looks are not', () => {
    expect(nodeDef('voxel')?.sharp).toBe(true);
    expect(nodeDef('nebula')?.sharp).toBeFalsy();
  });
  test('a hidden-tab gap is ignored', () => { const q = new QualityGovernor(0.5); expect(q.step(2, 0.5)).toBe(0.5); });
});

describe('stream overlay', () => {
  test('defaults to the see-through voxel preset; strength clamps', () => {
    expect(overlayOptions('').preset).toBe('voxel-overlay');
    expect(overlayOptions('?preset=nope').preset).toBe('voxel-overlay');
    expect(overlayOptions('?preset=prism-breathe&strength=3').strength).toBe(1);
  });
  test('the ground drops unless opaque', () => {
    const g = overlayGraph(overlayOptions('?preset=voxel-chrome'));
    expect(g.nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(1);
    expect(overlayGraph(overlayOptions('?preset=voxel-chrome&opaque=1')).nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(0);
  });
});

import { Director, nextCommand, rng, scriptAt } from './director';

describe('terminal director', () => {
  test('the same seed and time give the same screen (renders are frame-exact)', () => {
    expect(scriptAt(37.3, 7)).toEqual(scriptAt(37.3, 7));
    expect(scriptAt(37.3, 7).lines.join()).not.toEqual(scriptAt(37.3, 8).lines.join());
  });
  test('commands set real voxel params, and sudo rave turns rave on', () => {
    const ids = new Set(nodeDef('voxel')!.params.map((p) => p.id));
    const r = rng(3); let rave = false;
    for (let i = 0; i < 400; i++) {
      const c = nextCommand(r, true);
      for (const k of Object.keys(c.set)) expect(ids.has(k)).toBe(true);
      if (c.cmd === 'sudo rave') { rave = true; expect(c.set.rave).toBe(1); expect(c.rave!).toBeGreaterThan(5); }
    }
    expect(rave).toBe(true);
    const r2 = rng(11); const shapes = new Set<number>();
    for (let i = 0; i < 400; i++) { const c = nextCommand(r2, true); if ('shape' in c.set) shapes.add(c.set.shape!); }
    expect([...shapes].sort()).toEqual([0, 1, 2, 3]);
  });
  test('no rave when it is not allowed', () => {
    const r = rng(5);
    for (let i = 0; i < 300; i++) expect(nextCommand(r, false).cmd).not.toBe('sudo rave');
  });
  test('the screen keeps at most nine rows and shows a cursor', () => {
    for (const t of [0.1, 5, 60, 600]) { const s = scriptAt(t, 7); expect(s.lines.length).toBeLessThanOrEqual(9); }
    expect(scriptAt(1, 7).lines.at(-1)).toContain('ozo@folof:~$');
  });
  test('the director writes the shell feed and morphs the field, and stops under Reduce Motion', () => {
    const g = presetGraph('voxel-shell')!;
    const d = new Director(7); const morphs: Record<string, number>[] = [];
    for (let t = 0; t < 60; t += 1 / 30) d.step(t, g, (snap) => morphs.push(snap), false);
    expect(g.nodes.find((n) => n.id === 'shell')!.text!.length).toBeGreaterThan(10);
    expect(morphs.length).toBeGreaterThan(3);
    for (const m of morphs) for (const k of Object.keys(m)) expect(k.startsWith('field.')).toBe(true);
    const still = new Director(7); let n = 0;
    still.step(30, g, () => { n++; }, true);
    expect(n).toBe(0);
  });
});
