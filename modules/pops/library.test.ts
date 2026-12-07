// The pops panel's list: pinned first in pin order, the rest by name, search over name, line and keywords; glyphs.
import { describe, expect, test } from 'bun:test';
import { TOOLBAG_LABEL, moveDockToPanel, popGlyph, popRows, readPins, togglePin } from './library';
import { pops } from './registry';

const L = [
  { id: 'radio', title: 'ozo fm radio', line: 'Background music', glyph: 'radio' },
  { id: 'capture', title: 'Capture', line: 'The look-back buffer', keywords: ['record'] },
  { id: 'fx-crush', title: 'kuruk · Bitcrush', line: 'Crush the bits' },
  { id: 'lopol', title: 'lopol', line: 'Loop station' },
];

describe('pops panel list', () => {
  test('pinned first, in the order pinned; the rest by name', () => {
    expect(popRows(L, ['lopol', 'radio']).map((r) => r.id)).toEqual(['lopol', 'radio', 'capture', 'fx-crush']);
  });
  test('search: every word must match name, line, id or keywords', () => {
    expect(popRows(L, [], 'record').map((r) => r.id)).toEqual(['capture']);
    expect(popRows(L, [], 'loop station').map((r) => r.id)).toEqual(['lopol']);
    expect(popRows(L, ['radio'], 'zzz')).toEqual([]);
  });
  test('pins toggle and read defensively', () => {
    expect(togglePin(['a'], 'b')).toEqual(['a', 'b']);
    expect(togglePin(['a', 'b'], 'a')).toEqual(['b']);
    expect(readPins('nope')).toEqual([]);
    expect(readPins('["a",3]')).toEqual(['a']);
  });
  test('glyph: its own, else the engine named first in the title, else the pop glyph', () => {
    const has = (n: string) => n === 'kuruk';
    expect(popGlyph(L[0]!, has)).toBe('radio');
    expect(popGlyph(L[2]!, has)).toBe('engine:kuruk');
    expect(popGlyph(L[3]!, has)).toBe('pop');
  });
  test('the library reads the registry live (a pop registered later shows up), plus listings, each id once', () => {
    const off = pops.register({ id: 't-later', title: 'later', line: 'x', load: async () => ({ Body: () => null }) });
    const off2 = pops.listing({ id: 't-own', title: 'own', line: 'y' });
    const off3 = pops.listing({ id: 't-later', title: 'dup', line: 'z' });
    const ids = pops.library().map((p) => p.id);
    expect(ids).toContain('t-later'); expect(ids).toContain('t-own');
    expect(ids.filter((i) => i === 't-later').length).toBe(1);
    off(); off2(); off3();
    expect(pops.library().map((p) => p.id)).not.toContain('t-own');
  });
});

test('sections: Pinned, Tools, then Effects (keyword effect); empty ones left out', async () => {
  const { popSections } = await import('./library');
  const all = [
    { id: 'a', title: 'Capture', line: '' },
    { id: 'b', title: 'Chorus', line: '', keywords: ['effect'] },
    { id: 'c', title: 'lopol', line: '' },
  ];
  expect(popSections(all, ['c']).map((s) => [s.id, s.rows.map((r) => r.id)])).toEqual([['pinned', ['c']], ['tools', ['a']], ['effects', ['b']]]);
  expect(popSections(all, [], 'chorus').map((s) => s.id)).toEqual(['effects']);
});

describe('pops in the side panel', () => {
  test('saved layouts move to the panel on every page, keep open state, and leave other windows alone', () => {
    const raw = JSON.stringify({ hidden: false, clean: false, pages: {
      '/': { items: { kekek: { open: true, side: 'bottom', state: 'open' }, cheat: { open: true, side: 'left', state: 'open' } }, zones: {} },
      '/mixer': { items: { lopol: { open: false, side: 'floating', state: 'tab', at: { x: 1, y: 2 } } }, zones: {} },
    } });
    const out = JSON.parse(moveDockToPanel(raw, ['kekek', 'lopol'])!);
    expect(out.pages['/'].items.kekek).toEqual({ open: true, side: 'panel', state: 'open' });
    expect(out.pages['/'].items.cheat.side).toBe('left');
    expect(out.pages['/mixer'].items.lopol.side).toBe('panel');
    expect(out.pages['/mixer'].items.lopol.open).toBe(false);
  });
  test('nothing to move, or unreadable text, changes nothing', () => {
    expect(moveDockToPanel(null, ['kekek'])).toBeNull();
    expect(moveDockToPanel('not json', ['kekek'])).toBeNull();
    expect(moveDockToPanel(JSON.stringify({ pages: { '/': { items: { kekek: { open: true, side: 'panel' } } } } }), ['kekek'])).toBeNull();
  });
  test('the toolbag label is one constant (a placeholder; the marketplace name is not changed anywhere else)', () => {
    expect(TOOLBAG_LABEL).toBe('Toolbag');
  });
});

describe('dock on open', () => {
  test('kekek docks itself at the bottom when it opens', async () => {
    await import('../kekek/pop');
    const { pops } = await import('./registry');
    const def = pops.all().find((d) => d.id === 'kekek')!;
    expect(def.dockOnOpen).toBe('bottom');
    expect(def.defaultSide).toBe('bottom');
  });
});
