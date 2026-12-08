import { describe, expect, test } from 'bun:test';
import { EFFECT_KINDS, effect, mapUv } from './effects';
import { defaultStacks, pickFolof, pickLooks, PREFERRED_LOOK_IDS } from './inventory';
import { DEFAULT_MOTORS, IDENTITY, motor, motorAt, MOTOR_KINDS } from './motors';
import {
  activeLayers, addLayer, creditLines, emptyStack, layer, layerOpacity, layerTransform, removeLayer, resolveLayer, setCut, setLayerEffect, setLayerMotor,
} from './stack';
import { creditLine, creditParts, CURATED_QUERIES, parsePhoto, parseSearch } from './unsplash';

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
    const picks = pickLooks([
      { id: 'foil-smear', name: 'Foil' },
      { id: 'fold-ribbon', name: 'Fold ribbon' },
      { id: 'fold-churn', name: 'Fold churn' },
      { id: 'zzz', name: 'Other' },
    ]);
    expect(picks.slice(0, 3).map((p) => p.id)).toEqual(['fold-churn', 'fold-ribbon', 'foil-smear']);
    expect(PREFERRED_LOOK_IDS).toContain('fold-nebula');
  });
  test('missing fold ids are skipped; default stacks still build', () => {
    const looks = pickLooks([{ id: 'foil-smear', name: 'Foil smear' }, { id: 'rosette', name: 'Rosette' }]);
    const folof = pickFolof([{ id: 'prism-breathe', name: 'Prism breathe' }, { id: 'mandala-nebula', name: 'Mandala nebula' }]);
    const stacks = defaultStacks(looks, folof);
    expect(stacks.length).toBeGreaterThanOrEqual(2);
    expect(stacks.some((s) => s.layers.some((l) => l.ref === 'foil-smear' || l.ref === 'fold-churn'))).toBe(true);
  });
});

describe('unsplash credits', () => {
  test('credit line and parts', () => {
    const c = parsePhoto({
      id: 'p1',
      alt_description: 'lights',
      urls: { regular: 'https://images.example/r', small: 'https://images.example/s' },
      user: { name: 'Bea Sample', username: 'bea', links: { html: 'https://unsplash.com/@bea' } },
      links: { html: 'https://unsplash.com/photos/p1', download_location: 'https://api.unsplash.com/photos/p1/download' },
    })!;
    expect(creditLine(c)).toBe('Photo by Bea Sample on Unsplash');
    const parts = creditParts(c);
    expect(parts.nameHref).toContain('utm_source=ozo');
    expect(parts.unsplashHref).toContain('utm_medium=referral');
  });
  test('search parse and curated seeds', () => {
    const r = parseSearch({ results: [{ id: 'x', urls: { regular: 'u' }, user: { name: 'N' }, links: { html: 'h' } }] }, 'neon');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.photos).toHaveLength(1);
    expect(CURATED_QUERIES.length).toBeGreaterThan(3);
  });
});
