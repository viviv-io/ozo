import { afterEach, describe, expect, test } from 'bun:test';
import { ALL_GENRES, blendAt } from './genres';
import { CHIP_GENRES, isChipGenre, isTuned, pickLead, poolFor, setLeadPools, voiceCatalog, voiceFor } from './leadPick';
import { POOLS_KEY, applyPools, loadPools, parsePools, poolsText } from './leadPoolsStore';
import { filterGenres, withChip, withPool, withoutGenre } from './LeadStudio';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };
const at = (id: string) => { const g = ALL_GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
afterEach(() => setLeadPools(null));

describe('lead pools', () => {
  test('catalog offers every preset of the four engines and voiceFor reads engine:Preset ids', () => {
    const c = voiceCatalog();
    expect(c.length).toBeGreaterThan(20);
    expect(voiceFor('fm:Ice Pluck')?.engine).toBe('fm');
    expect(voiceFor('wavetable:Nope')).toBeUndefined();
    expect(voiceFor('junk')).toBeUndefined();
  });
  test('a tuned pool decides the voice and an emptied pool leaves pipip', () => {
    const b = blendAt(at('techno'));
    setLeadPools({ pools: { techno: [['additive:Hollow Lead', 5]] } });
    expect(pickLead(b, 1)?.preset).toBe('Hollow Lead');
    expect(isTuned('techno')).toBe(true);
    setLeadPools({ pools: { techno: [['additive:Hollow Lead', 0]] } });
    expect(pickLead(b, 1)).toBeUndefined();
  });
  test('chip flags: marking a genre chip makes pipip lead it; unmarking hyperpop frees it', () => {
    setLeadPools({ chip: ['techno'] });
    expect(isChipGenre('techno')).toBe(true); expect(isChipGenre('hyperpop')).toBe(false);
    expect(pickLead(blendAt(at('techno')), 3)).toBeUndefined();
    expect(pickLead(blendAt(at('hyperpop')), 3)).toBeDefined();
  });
  test('untouched, the built-in pools hold', () => {
    expect(isChipGenre('chiptune-keygen-tracker')).toBe(true);
    expect(poolFor({ id: 'jungle', family: 'breaks / jungle / DnB' }).length).toBeGreaterThan(0);
  });
  test('settings parse (bad entries dropped), save, reload and clear', () => {
    const p = parsePools(JSON.stringify({ chip: ['hyperpop', 5], pools: { jungle: [['fm:Tine Keys', 4], ['nope', 2], ['fm:Ice Pluck', 99]], x: 'y' } }));
    expect(p.chip).toEqual(['hyperpop']);
    expect(p.pools!.jungle).toEqual([['fm:Tine Keys', 4]]);
    expect(() => parsePools('not json')).toThrow();
    const s = mem();
    applyPools(p, s);
    expect(loadPools(s)).toEqual(p);
    expect(s.getItem(POOLS_KEY)).toBe(poolsText(p));
    applyPools({}, s);
    expect(s.getItem(POOLS_KEY)).toBeNull();
    expect(loadPools(s)).toEqual({});
  });
  test('editing helpers', () => {
    const p = withPool({}, 'jungle', [['fm:Ice Pluck', 2]]);
    expect(p.pools!.jungle).toEqual([['fm:Ice Pluck', 2]]);
    expect(withoutGenre(p, 'jungle', false).pools).toBeUndefined();
    const c = withChip({}, ALL_GENRES, 'techno', true, CHIP_GENRES);
    expect(c.chip).toContain('techno'); expect(c.chip).toContain('hyperpop');
    expect(withChip(c, ALL_GENRES, 'hyperpop', false, CHIP_GENRES).chip).not.toContain('hyperpop');
  });
  test('genre filter by text, family and tuned', () => {
    expect(filterGenres(ALL_GENRES, 'jungle', null, false).some((g) => g.id === 'jungle')).toBe(true);
    expect(filterGenres(ALL_GENRES, '', 'techno / house', false).every((g) => g.family === 'techno / house')).toBe(true);
    setLeadPools({ pools: { jungle: [['fm:Tine Keys', 1]] } });
    expect(filterGenres(ALL_GENRES, '', null, true).map((g) => g.id)).toEqual(['jungle']);
  });
});
