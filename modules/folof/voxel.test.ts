import { describe, expect, test } from 'bun:test';
import { fragmentFor } from './glsl/common';
import { noiseGlsl } from './glsl/noise';
import { nodeDef } from './nodes';
import { parseGraph, renderOrder } from './graph';
import { PRESETS, presetGraph } from './presets';
import { VOXEL_NODES, VOXEL_PALETTES, VOXEL_STEPS } from './voxel';
import { captionLines, fillCaption } from './caption';
import { QualityGovernor } from './player';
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
    expect(v.map((p) => p.id)).toEqual(['voxel-chrome', 'voxel-ecto-bloom', 'voxel-overlay']);
    for (const p of v) {
      const g = parseGraph(JSON.parse(JSON.stringify(p.graph)));
      expect(renderOrder(g).map((n) => n.id)).toEqual(renderOrder(p.graph).map((n) => n.id));
      expect(p.graph.nodes.flatMap((n) => n.maps ?? []).some((m) => m.param === 'vine' && m.source === 'rms')).toBe(true);
    }
    expect(presetGraph('voxel-overlay')!.nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(1);
  });
  test('the caption feed keeps its font through a save', () => {
    const g = parseGraph(JSON.stringify(presetGraph('voxel-chrome')));
    const words = g.nodes.find((n) => n.id === 'words')!;
    expect(words.font).toBe('caption');
    expect(renderOrder(g).map((n) => n.id)).toContain('words');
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
  test('it steps back up when there is room, and holds if that runs slow again', () => {
    const q = new QualityGovernor(0.5, 0.2);
    let s = 0.5;
    for (let i = 0; i < 60; i++) s = q.step(1 / 30, s);
    const low = s; expect(low).toBeLessThan(0.5);
    for (let i = 0; i < 60 * 9; i++) s = q.step(1 / 60, s);
    expect(s).toBeGreaterThan(low);
    for (let i = 0; i < 90; i++) s = q.step(1 / 30, s);
    expect(q.held).toBe(true);
    const held = s;
    for (let i = 0; i < 60 * 20; i++) s = q.step(1 / 60, s);
    expect(s).toBe(held);
  });
  test('a hidden-tab gap is ignored', () => { const q = new QualityGovernor(0.5); expect(q.step(2, 0.5)).toBe(0.5); });
});

describe('stream overlay', () => {
  test('defaults to the see-through voxel preset; strength clamps', () => {
    expect(overlayOptions('').preset).toBe('voxel-overlay');
    expect(overlayOptions('?preset=nope').preset).toBe('voxel-overlay');
    expect(overlayOptions('?preset=prism-breathe&strength=3').strength).toBe(1);
  });
  test('the ground drops unless opaque, and words replace the caption', () => {
    const g = overlayGraph(overlayOptions('?preset=voxel-chrome&words=hi%0Athere'));
    expect(g.nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(1);
    expect(g.nodes.find((n) => n.font === 'caption')!.text).toBe('hi\nthere');
    expect(overlayGraph(overlayOptions('?preset=voxel-chrome&opaque=1')).nodes.find((n) => n.kind === 'voxel')!.params.ground).toBe(0);
  });
});
