import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INSTRUMENTS } from '../instruments/registry';
import { createRegistry } from '../shortcuts/registry';
import { ozoCommands } from '../shortcuts/ozo';
import { paramsFor } from './engines';
import { PAGE_SHEETS } from './pages';
import { SHEET_LIST, loadSheet, sheetForRoute, sheetIdFor } from './ozo';
import { buildEngineSheet, checkDraft, defaultSweet, filterSheet, lexiconWords, type EngineNotes, type ParamLike } from './sheet';

const noop = () => {};
const reg = createRegistry({ mac: true });
reg.register(ozoCommands({ toggleHud: noop, collapseHud: noop, toggleSheet: noop, openSheet: noop, openPalette: noop, openShortcuts: noop }));
const notes = (id: string): EngineNotes | null => { const f = join(import.meta.dir, 'notes', `${id}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };
const P: ParamLike = { id: 'filter.cutoff', label: 'Cutoff', group: 'Filter', min: 20, max: 20000, step: 1, default: 2400, unit: 'Hz', curve: 'log' };
const W: ParamLike = { id: 'osc1.wave', label: 'Wave', group: 'Osc 1', min: 0, max: 3, step: 1, default: 2, options: ['Sine', 'Triangle', 'Saw', 'Square'] };

describe('cheat sheet core', () => {
  test('checkDraft keeps lines that fit the params and says why it dropped the rest', () => {
    const { notes: n, rejected } = checkDraft('x', [P, W], {
      overview: 'Hello.',
      params: {
        'filter.cutoff': { words: 'Darker when low', sweet: [200, 6000] },
        'osc1.wave': { words: 'Picks osc 1 shape', sweet: [0, 3] },
        'nope': { words: 'x' },
        'filter.cutoff2': {},
      },
      recipes: [
        { title: 'Saw bass', listen: 'Growl', set: { 'osc1.wave': 'Saw', 'filter.cutoff': '400' } },
        { title: 'Bad', set: { 'filter.cutoff': 90000 } },
        { title: 'Ghost', set: { ghost: 1 } },
      ],
    });
    expect(n.params['filter.cutoff']).toEqual({ words: 'Darker when low', sweet: [200, 6000] });
    expect(n.params['osc1.wave']).toEqual({ sweet: [0, 3] });
    expect(n.recipes).toEqual([{ title: 'Saw bass', listen: 'Growl', set: { 'osc1.wave': 2, 'filter.cutoff': 400 } }]);
    expect(rejected).toEqual(['osc1.wave: words hold a number', 'nope: no such param', 'filter.cutoff2: no such param', 'recipe "Bad": filter.cutoff=90000 outside 20..20000', 'recipe "Ghost": ghost is not a param']);
    expect(checkDraft('x', [P], { params: { 'filter.cutoff': { sweet: [20, 20000] } } }).rejected).toEqual(['filter.cutoff: sweet spot is the whole range']);
  });
  test('fallbacks: plain words by label and a sweet spot around the default, inside the range', () => {
    expect(lexiconWords(P)).toContain('filter');
    const [lo, hi] = defaultSweet(P);
    expect(lo).toBeGreaterThanOrEqual(P.min); expect(hi).toBeLessThanOrEqual(P.max); expect(lo).toBeLessThan(P.default); expect(hi).toBeGreaterThan(P.default);
    expect(defaultSweet(W)).toEqual([0, 3]);
  });
  test('filter keeps matching rows and whole matching groups', () => {
    const s = buildEngineSheet({ id: 'e', title: 'E', params: [P, W] });
    expect(filterSheet(s, 'cutoff').groups.map((g) => g.rows.map((r) => r.id))).toEqual([['filter.cutoff']]);
    expect(filterSheet(s, 'osc 1').groups[0].rows.length).toBe(1);
    expect(filterSheet(s, '').groups.length).toBe(2);
  });
});

describe('every engine sheet covers every param', () => {
  for (const def of INSTRUMENTS) {
    test(def.id, async () => {
      const params = await paramsFor(def.id);
      const n = notes(def.id);
      const s = buildEngineSheet({ id: `engine:${def.id}`, title: def.name, params, notes: n, shortcuts: [] });
      const rows = s.groups.flatMap((g) => g.rows);
      expect(rows.map((r) => r.id)).toEqual(params.map((p) => p.id));
      for (const r of rows) { expect(r.words.length).toBeGreaterThan(5); expect(r.range).not.toBe(''); expect(r.sweet).not.toBe(''); if (r.source === 'notes') expect(r.words).not.toMatch(/\d/); }
      if (n) {
        // drafted notes were checked: every kept line still agrees with the params as they are now
        const again = checkDraft(def.id, params, { overview: n.overview, params: n.params, recipes: n.recipes });
        expect(again.rejected).toEqual([]);
        expect(n.provenance?.model).toBe('qwen3:8b');
        for (const r of n.recipes) for (const [k, v] of Object.entries(r.set)) { const p = params.find((x) => x.id === k)!; expect(v).toBeGreaterThanOrEqual(p.min); expect(v).toBeLessThanOrEqual(p.max); }
      }
    });
  }
});

describe('ozo sheets', () => {
  test('the list has the shortcuts sheet, every page sheet and every engine', () => {
    expect(SHEET_LIST.filter((s) => s.group === 'Engines').length).toBe(INSTRUMENTS.length);
    expect(SHEET_LIST.filter((s) => s.group === 'Pages').length).toBe(Object.keys(PAGE_SHEETS).length);
    expect(SHEET_LIST[0].id).toBe('shortcuts');
  });
  test('a route picks its sheet; an engine code id maps to its registry id', () => {
    expect(sheetForRoute('/instruments', '/fm')).toBe('engine:fm');
    expect(sheetForRoute('/instruments', '')).toBe('page:/instruments');
    expect(sheetForRoute('/pipip', '')).toBe('page:/pipip');
    expect(sheetForRoute('/library', '')).toBe('shortcuts');
    expect(sheetIdFor('chip-keys')).toBe('engine:pipip');
  });
  test('the tracker sheet lists the tracker keys; the shortcuts sheet lists every command', async () => {
    const t = await loadSheet('page:/pipip', reg);
    expect(t.groups.flatMap((g) => g.rows).some((r) => r.id === 'tracker.playSong')).toBe(true);
    expect(t.tips?.length).toBeGreaterThan(2);
    const all = await loadSheet('shortcuts', reg);
    expect(all.groups.flatMap((g) => g.rows).length).toBe(reg.list().length);
    const g = await loadSheet('page:/generate', reg);
    expect(g.overview).toContain('library');
  });
});
