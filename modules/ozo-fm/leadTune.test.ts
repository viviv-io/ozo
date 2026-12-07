import { afterEach, describe, expect, test } from 'bun:test';
import { ALL_GENRES, blendAt } from './genres';
import { pickLead, setLeadPools } from './leadPick';
import { MACRO_IDS, defaultTune, isNeutral, levelVolume, macroValues, readTune, setActiveTune } from './leadTune';
import { TUNE_KEY, loadAll, loadTune, notesJson, saveTune } from './leadTuneStore';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const at = (id: string) => { const g = ALL_GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
afterEach(() => { setActiveTune(null); setLeadPools(null); });

describe('station tune', () => {
  test('default is neutral; any change is not', () => {
    expect(isNeutral(defaultTune())).toBe(true);
    expect(isNeutral({ ...defaultTune(), tone: 0.2 })).toBe(false);
    expect(isNeutral({ ...defaultTune(), mix: { ...defaultTune().mix, pad: 0.5 } })).toBe(false);
    expect(isNeutral({ ...defaultTune(), voices: { x: { note: 'hi', verdict: null } } })).toBe(false);
  });
  test('saved JSON is read defensively', () => {
    const t = readTune({ on: false, lead: 'fm:Ice Pluck', tone: 9, env: -9, level: 'x', mix: { lead: 5, bass: -1 }, note: 'n', voices: { a: { note: 'q', verdict: 'keep' }, b: { verdict: 'maybe' } } });
    expect(t.on).toBe(false); expect(t.tone).toBe(1); expect(t.env).toBe(-1); expect(t.level).toBe(0);
    expect(t.mix.lead).toBe(2); expect(t.mix.bass).toBe(0); expect(t.mix.pad).toBe(1);
    expect(t.voices.a).toEqual({ note: 'q', verdict: 'keep' }); expect(t.voices.b!.verdict).toBeNull();
    expect(readTune('junk')).toEqual(defaultTune());
  });
  test('macros: zero is the preset, up opens, longer envelope lengthens, every engine answers', () => {
    const base = { 'filter.cutoff': 1000, 'amp.decay': 0.4, 'amp.release': 0.2, 'add.tilt': -2, 'op2.level': 0.3, 'op4.level': 0.2, 'op1.decay': 1, 'op1.release': 0.5 };
    for (const e of ['three-osc', 'wavetable', 'additive', 'fm'] as const) {
      const none = macroValues(e, base, { tone: 0, env: 0 });
      for (const v of Object.values(none)) expect(Number.isFinite(v)).toBe(true);
      expect(Object.keys(macroValues(e, base, { tone: 1, env: 1 })).length).toBeGreaterThan(0);
      expect(MACRO_IDS[e].length).toBeGreaterThan(0);
    }
    expect(macroValues('three-osc', base, { tone: 1, env: 0 })['filter.cutoff']).toBeGreaterThan(1000);
    expect(macroValues('three-osc', base, { tone: -1, env: 0 })['filter.cutoff']).toBeLessThan(1000);
    expect(macroValues('wavetable', base, { tone: 0, env: 1 })['amp.release']).toBeGreaterThan(0.2);
    expect(macroValues('additive', base, { tone: 1, env: 0 })['add.tilt']).toBeGreaterThan(-2);
    expect(macroValues('fm', base, { tone: 1, env: 0 })['op2.level']).toBeGreaterThan(0.3);
    expect(macroValues('three-osc', base, { tone: 0, env: 0 })['filter.cutoff']).toBe(1000);
    expect(levelVolume(0.3, 0)).toBeCloseTo(0.3); expect(levelVolume(0.3, 1)).toBe(1); expect(levelVolume(0.3, -1)).toBeLessThan(0.3);
  });
  test('forcing a lead, pipip, keep and drop change the pick; the A side restores the built-in one', () => {
    const b = blendAt(at('techno'));
    const base = pickLead(b, 11);
    expect(base).toBeDefined();
    setActiveTune({ ...defaultTune(), lead: 'fm:Ice Pluck' });
    expect(pickLead(b, 11)?.preset).toBe('Ice Pluck');
    setActiveTune({ ...defaultTune(), lead: 'pipip' });
    expect(pickLead(b, 11)).toBeUndefined();
    setActiveTune({ ...defaultTune(), voices: { [base!.id]: { note: '', verdict: 'drop' } } });
    for (let seed = 0; seed < 40; seed++) expect(pickLead(b, seed)?.id).not.toBe(base!.id);
    setActiveTune({ ...defaultTune(), on: false, lead: 'fm:Ice Pluck' });
    expect(pickLead(b, 11)?.id).toBe(base!.id);
    // the A side also sets aside the genre pool overrides
    setLeadPools({ pools: { techno: [['additive:Hollow Lead', 5]] } });
    expect(pickLead(b, 11)?.id).toBe(base!.id);
    setActiveTune(null);
    expect(pickLead(b, 11)?.preset).toBe('Hollow Lead');
  });
  test('keep makes a voice likelier', () => {
    const b = blendAt(at('techno'));
    const count = (keep: boolean) => { setActiveTune(keep ? { ...defaultTune(), voices: { 'tabat-keys': { note: '', verdict: 'keep' } } } : null); let n = 0; for (let s = 0; s < 400; s++) if (pickLead(b, s * 7919)?.id === 'tabat-keys') n++; return n; };
    expect(count(true)).toBeGreaterThan(count(false));
  });
  test('per-station saving, neutral removal and the notes file', () => {
    const s = mem();
    const t = { ...defaultTune(), note: 'lovely', voices: { 'tabat-keys': { note: 'too bright', verdict: 'drop' as const } } };
    saveTune('sunday-house', t, s);
    expect(loadTune('sunday-house', s)).toEqual(t);
    expect(loadTune('amen-rinse', s)).toEqual(defaultTune());
    const j = JSON.parse(notesJson({}, s));
    expect(j.stations['sunday-house'].voices['tabat-keys'].verdict).toBe('drop');
    expect(notesJson({}, s)).not.toMatch(/\/Users|@/);
    // the owner's listening notes ride along as references and never touch a pick
    expect(j.references.some((r: { station: string; verdict: string }) => r.station === 'neon-dusk' && r.verdict === 'keep')).toBe(true);
    saveTune('sunday-house', defaultTune(), s);
    expect(loadAll(s)).toEqual({});
    expect(s.getItem(TUNE_KEY)).toBeNull();
    saveTune('x', { ...defaultTune(), on: false }, s);
    expect(loadAll(s).x!.on).toBe(false);
  });
});
