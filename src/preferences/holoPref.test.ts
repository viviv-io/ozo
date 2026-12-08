import { describe, expect, test } from 'bun:test';
import { DEFAULT_FOIL } from 'maia-ui';
import { HOLO_KEY, createHoloStore, defaultHolo, foilFor, parseHolo } from './holoPref';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe('parseHolo', () => {
  test('defaults: on, no overrides', () => { expect(parseHolo(null)).toEqual(defaultHolo()); expect(defaultHolo().all.enabled).toBe(true); });
  test('the old key still turns it off, and only when nothing new is saved', () => {
    expect(parseHolo(null, '0').all.enabled).toBe(false);
    expect(parseHolo(null, '1').all.enabled).toBe(true);
    expect(parseHolo(JSON.stringify({ all: { enabled: true } }), '0').all.enabled).toBe(true);
  });
  test('values are clamped, unknown cards dropped, a card override starts from the shared settings', () => {
    const p = parseHolo(JSON.stringify({ all: { strength: 9, hue: 90 }, cards: { pins: { speed: 2 }, nope: { hue: 1 } } }));
    expect(p.all).toMatchObject({ strength: 1, hue: 90 });
    expect(Object.keys(p.cards)).toEqual(['pins']);
    expect(p.cards.pins).toMatchObject({ speed: 2, hue: 90 });
  });
  test('junk is the defaults', () => { expect(parseHolo('{nope')).toEqual(defaultHolo()); });
});

describe('the store', () => {
  test('shared set and reset', () => {
    const s = mem(), st = createHoloStore(s);
    st.set(null, { strength: 0.8 });
    expect(JSON.parse(s.m.get(HOLO_KEY)!).all.strength).toBe(0.8);
    st.reset(null);
    expect(st.get().all).toEqual(DEFAULT_FOIL);
  });
  test('a card override starts from what the card used, only that card changes, and reset drops it', () => {
    const st = createHoloStore(mem());
    st.set(null, { hue: 100 });
    st.set('pins', { strength: 0.1 });
    expect(foilFor(st.get(), 'pins')).toMatchObject({ strength: 0.1, hue: 100 });
    expect(foilFor(st.get(), 'voice').strength).toBe(DEFAULT_FOIL.strength);
    st.reset('pins');
    expect(foilFor(st.get(), 'pins')).toEqual(st.get().all);
  });
  test('subscribers hear changes; no storage works in memory', () => {
    const st = createHoloStore(null); let n = 0; st.subscribe(() => n++);
    st.set(null, { enabled: false }); st.reset('baton');
    expect(n).toBe(2); expect(st.get().all.enabled).toBe(false);
  });
});
