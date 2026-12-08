import { describe, expect, test } from 'bun:test';
// Re-export existing pure tests by importing the original file's suites via side paths used in CI.
// Mosaic choreography tests (OZO-16).
import { emptyMosaic, mosaicCells, setCellEffect, stepMosaic } from './mosaic';
import { armCutShow, emptyCutShow, stepCutShow } from './cutShow';
import { effect } from './effects';
import { defaultStacks, pickFolof, pickLooks, PREFERRED_LOOK_IDS } from './inventory';
import { CHANGE_OFTEN_AUTOPILOT, emptyVisualPilot, stepVisualPilot } from './visualPilot';
import { DEFAULT_MOTORS, IDENTITY, motor, motorAt, MOTOR_KINDS } from './motors';
import {
  activeLayers, addLayer, creditLines, emptyStack, layer, layerOpacity, layerTransform, removeLayer, resolveLayer, setCut, setLayerEffect, setLayerMotor,
} from './stack';
import { creditLine, creditParts, CURATED_QUERIES, parsePhoto, parseSearch } from './unsplash';
import { EFFECT_KINDS, mapUv } from './effects';

describe('motors (motion hosts)', () => {
  test('kinds are the four hosts', () => {
    expect([...MOTOR_KINDS]).toEqual(['spin', 'scroll', 'orbit', 'pulse']);
    expect(DEFAULT_MOTORS.map((m) => m.kind).sort()).toEqual([...MOTOR_KINDS].sort());
  });
  test('spin turns over time; zero amount is identity', () => {
    const m = motor({ id: 's', kind: 'spin', rate: 1, amount: 1, phase: 0 });
    expect(motorAt(m, 0).rotate).toBe(0);
    expect(motorAt(m, 0.25).rotate).toBeCloseTo(Math.PI / 2, 5);
    expect(motorAt(motor({ id: 'z', kind: 'spin', amount: 0 }), 10)).toEqual(IDENTITY);
  });
  test('scroll and orbit move; pulse scales', () => {
    const scroll = motorAt(motor({ id: 'c', kind: 'scroll', rate: 1, amount: 1, axis: 'x' }), 0.25);
    expect(scroll.tx).not.toBe(0);
    const orbit = motorAt(motor({ id: 'o', kind: 'orbit', rate: 1, amount: 1 }), 0);
    expect(Math.hypot(orbit.tx, orbit.ty)).toBeGreaterThan(0);
    const pulse = motorAt(motor({ id: 'p', kind: 'pulse', rate: 1, amount: 1 }), 0.25);
    expect(pulse.scale).not.toBe(1);
  });
});

describe('effects', () => {
  test('mirror folds left into right', () => {
    const e = effect('mirror', 0);
    expect(mapUv({ x: 0.75, y: 0.5 }, e).x).toBeCloseTo(0.5, 5);
  });
  test('tile wraps over and over', () => {
    const e = effect('tile', 4);
    expect(mapUv({ x: 0.3, y: 0.1 }, e).x).toBeCloseTo(0.2, 5);
  });
  test('kaleido keeps centre fixed', () => {
    expect(mapUv({ x: 0.5, y: 0.5 }, effect('kaleido', 6))).toEqual({ x: 0.5, y: 0.5 });
  });
  test('every effect kind is named', () => {
    for (const k of EFFECT_KINDS) expect(effect(k).kind).toBe(k === 'none' ? 'none' : k);
  });
});

describe('stack', () => {
  test('cut solos one layer', () => {
    let s = emptyStack();
    s = addLayer(s, layer({ id: 'a', kind: 'look', ref: 'foil-smear', label: 'Foil', blend: 'stack' }));
    s = addLayer(s, layer({ id: 'b', kind: 'image', ref: 'x', label: 'Still', blend: 'cut' }));
    expect(activeLayers(s).map((l) => l.id)).toEqual(['b']);
    s = setCut(s, 'a');
    expect(activeLayers(s).map((l) => l.id)).toEqual(['a']);
    expect(activeLayers(setLayerMotor(s, 'a', 'spin-host')).map((l) => l.id)).toEqual(['a']);
  });
  test('motor drives opacity and transform', () => {
    let s = emptyStack();
    s = addLayer(s, layer({ id: 'a', kind: 'look', ref: 'rosette', label: 'Rosette', motorId: 'pulse-host' }));
    const xf = layerTransform(s, s.layers[0]!, 0.25);
    expect(xf.scale).not.toBe(1);
    expect(layerOpacity(s, s.layers[0]!, 0.25)).toBeLessThanOrEqual(1);
    expect(resolveLayer(s, 'a', 0)?.layer.ref).toBe('rosette');
  });
  test('credits list Unsplash photographers', () => {
    let s = emptyStack();
    s = addLayer(s, layer({
      kind: 'image', ref: 'abc', label: 'Night',
      credit: { id: 'abc', url: 'https://example.com/a.jpg', thumb: 'https://example.com/a.jpg', photographer: 'Ada Example', photographerUrl: 'https://unsplash.com/@ada', photoUrl: 'https://unsplash.com/photos/abc' },
    }));
    expect(creditLines(s)[0]).toBe('Photo by Ada Example on Unsplash');
    s = removeLayer(s, s.layers[0]!.id);
    expect(creditLines(s)).toEqual([]);
  });
  test('effects attach per layer', () => {
    let s = emptyStack();
    s = addLayer(s, layer({ id: 'a', kind: 'image', ref: 'x', label: 'X' }));
    s = setLayerEffect(s, 'a', 'kaleido', 8);
    expect(s.layers[0]!.effect).toEqual({ kind: 'kaleido', amount: 8 });
  });
});

describe('inventory', () => {
  test('preferred fold looks float first when present', () => {
    const looks = pickLooks([{ id: 'zzz', name: 'Z' }, { id: 'foil-smear', name: 'Foil' }, { id: 'rosette', name: 'Rosette' }]);
    expect(looks[0]!.id).toBe('foil-smear');
    expect(PREFERRED_LOOK_IDS.includes(looks[0]!.id as typeof PREFERRED_LOOK_IDS[number]) || looks[0]!.id === 'foil-smear').toBe(true);
  });
  test('missing fold ids are skipped; default stacks still build', () => {
    const looks = pickLooks([{ id: 'prism-beam', name: 'Prism' }]);
    const stacks = defaultStacks(looks, pickFolof([{ id: 'prism-breathe', name: 'Breathe' }]));
    expect(stacks.length).toBeGreaterThan(0);
  });
});

describe('unsplash credits', () => {
  test('credit line and parts', () => {
    const p = parsePhoto({
      id: 'x', urls: { regular: 'https://images.unsplash.com/a', small: 'https://images.unsplash.com/b' },
      user: { name: 'Ada', links: { html: 'https://unsplash.com/@ada' } }, links: { html: 'https://unsplash.com/photos/x' }, alt_description: 'Neon',
    });
    expect(p).not.toBeNull();
    expect(creditLine(p!)).toContain('Ada');
    expect(creditParts(p!).nameHref).toContain('utm_source=ozo');
  });
  test('search parse and curated seeds', () => {
    expect(parseSearch({ results: [] }, 'neon').ok).toBe(true);
    expect(CURATED_QUERIES.length).toBeGreaterThan(3);
  });
});

describe('beat mosaic', () => {
  test('four cells from looks with default effects', () => {
    const cells = mosaicCells([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }]);
    expect(cells).toHaveLength(4);
    expect(cells.map((c) => c.effect.kind)).toEqual(['none', 'mirror', 'kaleido', 'tile']);
  });
  test('onset flips focus; slam enters hero', () => {
    let s = emptyMosaic(mosaicCells([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }]));
    s = stepMosaic(s, { onset: 0.4, level: 0.5, dt: 0.016 });
    expect(s.focus).toBe(1);
    expect(s.flipT).toBe(1);
    s = stepMosaic({ ...s, flipT: 0 }, { onset: 0.8, level: 0.9, dt: 0.016 });
    expect(s.mode).toBe('hero');
    expect(s.hero).toBe(1);
  });
  test('setCellEffect updates one cell', () => {
    const s = setCellEffect(emptyMosaic(mosaicCells([{ id: 'a', name: 'A' }])), 'm0', 'kaleido', 8);
    expect(s.cells[0]!.effect).toEqual({ kind: 'kaleido', amount: 8 });
  });
  test('stepMosaic keeps per-cell effects through flips and hero', () => {
    let s = emptyMosaic(mosaicCells([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }]));
    const kinds = s.cells.map((c) => c.effect.kind);
    s = stepMosaic(s, { onset: 0.4, level: 0.5, dt: 0.016 });
    expect(s.cells.map((c) => c.effect.kind)).toEqual(kinds);
    s = stepMosaic({ ...s, flipT: 0 }, { onset: 0.8, level: 0.9, dt: 0.016, barPhase: 0.02 });
    expect(s.mode).toBe('hero');
    expect(s.cells.map((c) => c.effect.kind)).toEqual(kinds);
  });
});

describe('cut show', () => {
  test('arm solos first on-layer; beat advances cut', () => {
    let stack = emptyStack();
    stack = addLayer(stack, layer({ id: 'a', kind: 'look', ref: 'foil-smear', label: 'A' }));
    stack = addLayer(stack, layer({ id: 'b', kind: 'look', ref: 'fold-churn', label: 'B' }));
    const armed = armCutShow(emptyCutShow(), stack);
    expect(armed.show.mode).toBe('solo');
    expect(armed.stack.cutId).toBe('a');
    const stepped = stepCutShow(armed.show, armed.stack, { onset: 0.5, level: 0.6, playing: true, dt: 0.016, roll: 0.9 });
    expect(stepped.stack.cutId).toBe('b');
  });
  test('slam can enter stutter', () => {
    let stack = emptyStack();
    stack = addLayer(stack, layer({ id: 'a', kind: 'look', ref: 'a', label: 'A' }));
    stack = addLayer(stack, layer({ id: 'b', kind: 'look', ref: 'b', label: 'B' }));
    let show = armCutShow(emptyCutShow(), stack).show;
    show = { ...show, sinceLayout: 3 };
    const r = stepCutShow(show, stack, { onset: 0.9, level: 0.9, playing: true, dt: 0.016, roll: 0.1 });
    expect(r.show.mode).toBe('stutter');
    expect(r.show.stutterLeft).toBeGreaterThan(0);
  });
});

describe('visual pilot', () => {
  test('change-often patch turns everything on', () => {
    expect(CHANGE_OFTEN_AUTOPILOT.on).toBe(true);
    expect(CHANGE_OFTEN_AUTOPILOT.scenes).toBe(true);
    expect(CHANGE_OFTEN_AUTOPILOT.every).toBe(2);
  });
  test('cut advances after everySec', () => {
    let s = { ...emptyVisualPilot(['a', 'b'], 'a'), on: true, everySec: 2, since: 1.9 };
    let r = stepVisualPilot(s, { dt: 0.2, roll: 0.9 });
    expect(r.changed).toBe(true);
    expect(r.look).toBe('b');
  });
});
