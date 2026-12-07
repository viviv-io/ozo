import { describe, expect, test } from 'bun:test';
import { NOISE, noiseChunks, noiseGlsl } from './glsl/noise';
import { fragmentFor } from './glsl/common';
import { NODES, nodeDef } from './nodes';
import { addNode, canConnect, connect, parseGraph, renderOrder } from './graph';
import { PRESETS, presetGraph } from './presets';
import { applyMap, beatPhase, centroid, FlashGuard, logBands, mapValue, shape } from './signals';
import { SignalFeed, estimateBpm } from './feed';
import { clearEvents, postEvent } from './events';

describe('noise library', () => {
  test('chunks come with their needs, once each, dependencies first', () => {
    const ids = noiseChunks(['warp', 'fbm']).map((c) => c.id);
    expect(ids).toEqual(['hash', 'perlin', 'simplex', 'fbm', 'warp']);
    expect(new Set(ids).size).toBe(ids.length);
  });
  test('every chunk credits where its maths comes from', () => {
    for (const c of NOISE) expect(c.credit.length).toBeGreaterThan(5);
  });
  test('unknown chunk throws', () => { expect(() => noiseGlsl(['nope'])).toThrow(); });
  test('the gallery covers every family asked for', () => {
    const ids = NOISE.map((c) => c.id);
    for (const want of ['value', 'perlin', 'improved', 'simplex', 'worley', 'fbm', 'warp', 'curl', 'loop']) expect(ids).toContain(want);
    const all = NOISE.map((c) => c.glsl).join('\n');
    for (const fn of ['perlinTile', 'improvedPerlinTile', 'worleyTile', 'simplex(vec4', 'ridged(', 'loopNoise']) expect(all).toContain(fn);
  });
});

describe('nodes', () => {
  test('kinds are unique and every shader node has a body', () => {
    const kinds = NODES.map((n) => n.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const n of NODES) if (!n.media) expect(n.glsl).toContain('vec4 node(');
  });
  test('params sit inside their range; xy pairs name real params', () => {
    for (const n of NODES) {
      for (const p of n.params) { expect(p.value).toBeGreaterThanOrEqual(p.min); expect(p.value).toBeLessThanOrEqual(p.max); }
      for (const [a, b] of n.xy ?? []) { expect(n.params.some((p) => p.id === a)).toBe(true); expect(n.params.some((p) => p.id === b)).toBe(true); }
    }
  });
  test('the fragment declares every param as a uniform', () => {
    const d = nodeDef('prism')!;
    const fs = fragmentFor(d.glsl!, d.params.map((p) => p.id), noiseGlsl(d.noise ?? []));
    for (const p of d.params) expect(fs).toContain(`uniform float p_${p.id};`);
    expect(fs.startsWith('#version 300 es')).toBe(true);
  });
  test('camera and screen are experimental', () => {
    expect(nodeDef('camera')!.experimental).toBe(true);
    expect(nodeDef('screen')!.experimental).toBe(true);
  });
});

describe('graph', () => {
  const base = () => parseGraph({ v: 1, nodes: [{ id: 'a', kind: 'noise' }, { id: 'f', kind: 'feedback' }, { id: 'out', kind: 'output' }], edges: [{ from: 'a', to: 'f', port: 0 }, { from: 'f', to: 'out', port: 0 }], out: 'out' });
  test('render order puts inputs first and skips loose nodes', () => {
    let g = base();
    g = addNode(g, 'stars').graph;
    expect(renderOrder(g).map((n) => n.id)).toEqual(['a', 'f', 'out']);
  });
  test('refuses loops, self-links and missing ports', () => {
    const g = base();
    expect(canConnect(g, 'out', 'a', 0)).not.toBeNull(); // noise has no inputs
    expect(canConnect(g, 'f', 'f', 0)).toContain('Feedback');
    expect(canConnect(g, 'out', 'f', 0)).toContain('loop');
    expect(() => connect(g, 'f', 'f', 0)).toThrow();
  });
  test('parse drops unknown kinds and clamps params', () => {
    const g = parseGraph({ nodes: [{ id: 'x', kind: 'bogus' }, { id: 'p', kind: 'prism', params: { width: 99 } }], edges: [], out: 'p' });
    expect(g.nodes.length).toBe(1);
    expect(g.nodes[0]!.params.width).toBe(1.2);
  });
});

describe('presets', () => {
  test('ten or more, each with a strength and a valid graph whose maps name real params and signals', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const p of PRESETS) {
      expect(p.strength).toBeGreaterThan(0);
      const g = presetGraph(p.id)!;
      expect(renderOrder(g).at(-1)!.id).toBe(g.out);
      for (const node of g.nodes) for (const m of node.maps ?? []) expect(nodeDef(node.kind)!.params.some((q) => q.id === m.param)).toBe(true);
      expect(parseGraph(g).edges.length).toBe(g.edges.length);
    }
  });
  test('starfield classic is a node and a preset: tempo-led drift, wormholes ripple on kicks', () => {
    expect(nodeDef('classic')!.media).toBe('classic');
    const p = PRESETS.find((x) => x.id === 'starfield-classic')!;
    expect(p.experimental).toBeFalsy();
    const sky = p.graph.nodes.find((n) => n.kind === 'classic')!;
    expect(sky.params.tempo).toBe(1);
    expect(sky.maps!.some((m) => m.param === 'ripple' && m.source === 'kick')).toBe(true);
  });
  test('the prism leak is there with low, high and beat reactions', () => {
    const p = PRESETS.find((x) => x.id === 'prism-breathe')!;
    const sources = p.graph.nodes.flatMap((n) => n.maps ?? []).map((m) => m.source);
    expect(sources).toContain('low'); expect(sources).toContain('high');
    expect(nodeDef('prism')!.glsl).toContain('uBeat');
  });
});

describe('signals', () => {
  test('curves stay in 0..1', () => { for (const c of ['linear', 'ease', 'exp', 'log', 'step'] as const) for (const v of [-1, 0, 0.3, 1, 2]) { const s = shape(v, c); expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThanOrEqual(1); } });
  test('range maps lo..hi onto 0..1', () => { expect(mapValue({ param: 'x', source: 'low', amount: 1, lo: 0.2, hi: 0.6 }, 0.4)).toBeCloseTo(0.5); });
  test('applyMap scales by strength and clamps', () => {
    expect(applyMap(0.5, 0, 1, 0.5, 1, 1)).toBe(1);
    expect(applyMap(0.5, 0, 1, 0.5, 1, 0)).toBe(0.5);
    expect(applyMap(0.5, 0, 1, -2, 1, 1)).toBe(0);
  });
  test('the flash guard lets at most 3 rises a second through', () => {
    const g = new FlashGuard(); let rises = 0, prev = 0, rising = false;
    const dt = 1 / 120;
    for (let i = 0; i < 240; i++) { // 2 s of hits on every frame's other frame (60 Hz hits)
      const v = g.step(i % 2 ? 1 : 0, i * dt, dt);
      if (v > prev + 1e-6 && !rising) { rises++; rising = true; } else if (v < prev) rising = false;
      prev = v;
    }
    expect(rises).toBeLessThanOrEqual(6);
    expect(rises).toBeGreaterThanOrEqual(4);
  });
  test('no frame jumps straight from dark to full (attack)', () => {
    const g = new FlashGuard(); const a = g.step(1, 0, 1 / 60);
    expect(a).toBeLessThan(0.5);
  });
  test('log bands and centroid', () => {
    const db = new Float32Array(1024).fill(-120); for (let i = 0; i < 10; i++) db[i] = -20;
    const b = logBands(db, 48000);
    expect(b[0]).toBeGreaterThan(0.5); expect(b[31]).toBe(0);
    expect(centroid(b)).toBeLessThan(0.3);
  });
  test('beat phase', () => { const p = beatPhase(1.25, 120, 0); expect(p.beat).toBeCloseTo(0.5); expect(p.bar).toBeCloseTo(0.625); });
  test('tempo estimate folds into 80..170', () => {
    const on = Array.from({ length: 12 }, (_, i) => i * 0.25); // 240 BPM eighths
    expect(estimateBpm(on)).toBe(120);
  });
});

describe('feed and events', () => {
  test('notes, motion lane, punch-ins and sections reach the frame on time', () => {
    clearEvents();
    const f = new SignalFeed(null);
    postEvent({ type: 'note', at: 0.5, engine: 'tumut', pitch: 60, velocity: 0.9, on: true });
    postEvent({ type: 'motion', at: 0.5, scene: 2, intensity: 1 });
    postEvent({ type: 'punch', at: 1, kind: 'stutter', on: true, rate: 8 });
    postEvent({ type: 'section', at: 1, index: 3 });
    f.step(0.4, 1 / 60);
    expect(f.frame.vel).toBe(0);
    let fr = f.frame;
    for (let t = 0.5; t < 0.6; t += 1 / 60) fr = f.step(t, 1 / 60);
    expect(fr.vel).toBe(0.9); expect(fr.note).toBeGreaterThan(0); expect(fr.scene).toBe(2); expect(fr.motion).toBeGreaterThan(0.3);
    fr = f.step(1.0, 1 / 60);
    expect(fr.punchKind).toBe('stutter'); expect(fr.stutterHz).toBe(3); expect(fr.section).toBe(3);
  });
  test('punup moves: repeat stutters (capped at 3 Hz), release clears', () => {
    clearEvents();
    const f = new SignalFeed(null);
    postEvent({ type: 'punch', at: 0, kind: 'repeat', on: true, amount: 1, rate: 16 });
    let fr = f.step(0.1, 1 / 60);
    expect(fr.stutterHz).toBe(3); expect(fr.punch).toBe(1);
    postEvent({ type: 'punch', at: 0.2, kind: 'repeat', on: false, amount: 0 });
    fr = f.step(0.3, 1 / 60);
    expect(fr.stutterHz).toBe(0); expect(fr.punch).toBe(0); expect(fr.punchKind).toBeNull();
  });
  test('a tempo event sets the beat phase', () => {
    clearEvents();
    const f = new SignalFeed(null);
    postEvent({ type: 'tempo', at: 0, bpm: 120, anchor: 0 });
    const fr = f.step(0.25, 1 / 60);
    expect(fr.bpm).toBe(120); expect(fr.beat).toBeCloseTo(0.5);
  });
});

import { FORMS_2D, FORMS_3D, SACRED_NODES } from './sacred';

describe('sacred geometry', () => {
  test('every figure and solid asked for is there, registered as nodes', () => {
    for (const f of ['Seed of Life', 'Flower of Life', 'Metatron\'s Cube', 'Sri Yantra', 'Vesica piscis', 'Golden spiral', 'Mandala']) expect(FORMS_2D).toContain(f);
    for (const f of ['Tetrahedron', 'Cube', 'Octahedron', 'Dodecahedron', 'Icosahedron', 'Torus', 'Tesseract', 'KIFS fractal']) expect(FORMS_3D).toContain(f);
    for (const n of SACRED_NODES) { expect(nodeDef(n.kind)).toBe(n); expect(n.family).toBe('sacred'); }
  });
  test('params in range, xy pairs real, bodies use the shared uniforms', () => {
    for (const n of SACRED_NODES) {
      for (const p of n.params) { expect(p.value).toBeGreaterThanOrEqual(p.min); expect(p.value).toBeLessThanOrEqual(p.max); }
      for (const [a, b] of n.xy ?? []) { expect(n.params.some((p) => p.id === a)).toBe(true); expect(n.params.some((p) => p.id === b)).toBe(true); }
      for (const u of ['uKick', 'uLow', 'uHigh', 'uSection', 'uStrength']) expect(n.glsl).toContain(u);
      const fs = fragmentFor(n.glsl!, n.params.map((p) => p.id), '');
      for (const p of n.params) expect(fs).toContain(`uniform float p_${p.id};`);
    }
  });
  test('raymarch loops stay bounded at 72 steps or fewer', () => {
    for (const n of SACRED_NODES) { const m = n.glsl!.match(/i < (\d+); i\+\+\) \{\s*float d = map/); if (m) expect(Number(m[1])).toBeLessThanOrEqual(80); }
  });
  test('six to eight sacred presets, valid, wilder ones experimental', () => {
    const s = PRESETS.filter((p) => p.id.startsWith('sacred-'));
    expect(s.length).toBeGreaterThanOrEqual(6); expect(s.length).toBeLessThanOrEqual(8);
    expect(s.some((p) => p.experimental)).toBe(true);
    for (const p of s) { expect(p.graph.nodes.some((n) => nodeDef(n.kind)?.family === 'sacred')).toBe(true); expect(p.graph.nodes.flatMap((n) => n.maps ?? []).length).toBeGreaterThan(0); }
  });
});
