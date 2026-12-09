import { afterEach, describe, expect, test } from 'bun:test';
import { arpPlan, Composer, type Phrase } from './compose';
import { GENRES, blendAt } from './genres';
import { gateCell, gatePhrase, voxBoostOf } from './gate';
import { CHIP_GENRES, LEAD_BUS_GAIN, LEAD_VOICES, pickLead } from './leadPick';
import { defaultTune, setActiveTune } from './leadTune';

const at = (id: string) => { const g = GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
const phrases = (seed: number, p: { x: number; y: number }, n = 16): Phrase[] => { const c = new Composer(seed, p); return Array.from({ length: n }, () => c.next()); };
const on = { lead: 1, arps: 1, bass: 1, pad: 1, drums: 1 };
const noteCells = (p: Phrase, ch: number) => p.rows.map((r) => r.split('|')[ch]!).filter((c) => /^[A-G][-#]\d/.test(c));
afterEach(() => setActiveTune(null));

describe('the gate: an off layer makes no sound at all', () => {
  test('a neutral gate gives the phrase back untouched', () => {
    const p = phrases(3, at('techno'))[4]!;
    expect(gatePhrase(p, { mix: on })).toBe(p);
    expect(gatePhrase(p, null)).toBe(p);
  });
  test('arps off: no arp notes on another engine, the lead tune stays', () => {
    const ps = phrases(0x6a7a0a, at('techno'), 32).filter((p) => p.lead?.notes.some((n) => n.arp));
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      const g = gatePhrase(p, { mix: { ...on, arps: 0 } });
      expect(g.lead?.notes.some((n) => n.arp) ?? false).toBe(false);
      expect(g.lead?.notes.length ?? 0).toBe(p.lead!.notes.filter((n) => !n.arp).length);
    }
  });
  test('chip genres: off channels carry note-offs only, the tempo effect is kept', () => {
    for (const id of CHIP_GENRES) for (const p of phrases(7, at(id))) {
      const g = gatePhrase(p, { mix: { ...on, lead: 0, arps: 0, bass: 0, drums: 0 } });
      for (const ch of [0, 1, 2, 3]) expect(noteCells(g, ch)).toEqual([]);
      expect(g.rows[0]!.split('|')[3]).toContain(`F${p.tempo.toString(16).toUpperCase().padStart(2, '0')}`);
    }
  });
  test('bass, drums and pads off: no wubuw steps, no tumut hits, no pad chords, no breaks', () => {
    for (const p of phrases(11, at('jungle'))) {
      const g = gatePhrase(p, { mix: { ...on, bass: 0, drums: 0, pad: 0 } });
      expect(g.acid.every((s) => s.note === null)).toBe(true);
      expect(g.drums.every((r) => r.length === 0)).toBe(true);
      expect(g.pad).toEqual([]);
      expect(g.fx?.brk ?? null).toBeNull();
      expect(g).not.toBe(p); // a copy: the composer's phrase is never changed
    }
  });
  test('levels scale pipip cell volumes, capped at 64', () => {
    expect(gateCell('C-4 3 1C 047', 0.5)).toBe('C-4 3 0E 047');
    expect(gateCell('C-4 3 30 ...', 2)).toBe('C-4 3 40 ...');
    expect(gateCell('--- . .. F8C', 0)).toBe('=== . .. F8C');
    expect(gateCell('C-4 3 1C 047', 1)).toBe('C-4 3 1C 047');
  });
  test('Chords role force remaps padEngine without dropping the pad', () => {
    const ps = phrases(0x6a7a0a, at('techno'), 8).filter((p) => p.pad.length && p.padEngine !== 'tabat');
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      const g = gatePhrase(p, { padEngine: 'tabat' });
      expect(g.padEngine).toBe('tabat');
      expect(g.pad).toEqual(p.pad);
      expect(gatePhrase(p, { padEngine: 'tabat', engines: { tabat: 0 } }).pad).toEqual([]);
    }
  });
  test('engine strips: an off engine gets no notes (its voice never loads)', () => {
    const ps = phrases(0x6a7a0a, at('techno'), 16);
    for (const p of ps) {
      if (!p.lead) continue;
      const strip = { fm: 'ziriz', 'three-osc': 'wawaw', wavetable: 'tabat', additive: 'humuh' }[LEAD_VOICES[p.lead.voice]!.engine] as 'ziriz';
      expect(gatePhrase(p, { engines: { [strip]: 0 } }).lead).toBeUndefined();
      expect(gatePhrase(p, { engines: { [strip]: 0.5 } }).lead).toBe(p.lead); // a level is the strip's gain, not the notes
    }
    for (const p of ps) {
      const g = gatePhrase(p, { engines: { wubuw: 0, tumut: 0, sasas: 0, vovov: 0, [p.padEngine]: 0 } });
      expect(g.acid.every((s) => s.note === null)).toBe(true);
      expect(g.drums.every((r) => !r.length)).toBe(true);
      expect(g.pad).toEqual([]);
      expect(g.texture).toBeNull();
      expect(g.vox ?? null).toBeNull();
    }
  });
  test('pipip off: every chip channel is note-offs', () => {
    for (const p of phrases(7, at('chiptune-keygen-tracker'))) for (const ch of [0, 1, 2, 3]) expect(noteCells(gatePhrase(p, { engines: { pipip: 0 } }), ch)).toEqual([]);
  });
  test('vovov amount: 0.5 is the engine\'s own chance', () => {
    expect(voxBoostOf(0.5)).toBe(1);
    expect(voxBoostOf(0)).toBe(0);
    expect(voxBoostOf(1)).toBe(2);
  });
});

describe('blocked lead voices', () => {
  test('a dropped voice is never picked; pipip dropped moves chip genres to a pool voice', () => {
    const voices = Object.fromEntries(Object.keys(LEAD_VOICES).filter((id) => id !== 'humuh-organ').map((id) => [id, { note: '', verdict: 'drop' as const }]));
    setActiveTune({ ...defaultTune(), voices });
    for (const g of GENRES) { const v = pickLead(blendAt({ x: g.x, y: g.y }), 9); if (v) expect(v.id).toBe('humuh-organ'); }
    setActiveTune({ ...defaultTune(), voices: { pipip: { note: '', verdict: 'drop' } } });
    for (const id of CHIP_GENRES) expect(pickLead(blendAt(at(id)), 9)).toBeDefined();
    setActiveTune(null);
    for (const id of CHIP_GENRES) expect(pickLead(blendAt(at(id)), 9)).toBeUndefined();
  });
});

describe('the arps, tamed (8 Dec 2026)', () => {
  test('chip genres keep their arps as they were', () => {
    expect(arpPlan(true, 1, 0.8, 0)).toEqual({ chance: 1, step: 2, stride: 1, vel: 0.34, velBreak: 0.4 });
    expect(arpPlan(true, 0.55, 0.5, 1)).toEqual({ chance: Math.min(1, 0.25 + 0.55 * 1.1), step: 4, stride: 1, vel: 0.34, velBreak: 0.4 });
  });
  test('elsewhere: rarer, longer cycles, eighths, softer', () => {
    expect(arpPlan(false, 0, 0.5, 0)).toEqual({ chance: 0.1, step: 8, stride: 2, vel: 0.24, velBreak: 0.28 });
    expect(arpPlan(false, 0.3, 0.9, 0).chance).toBeCloseTo(0.43);
    expect(arpPlan(false, 0.3, 0.9, 0).step).toBe(4);
    expect(arpPlan(false, 0.3, 0.9, 1).step).toBe(8);
  });
  test('the lead bus sits about 2 dB under the chip bus (0.62)', () => {
    expect(LEAD_BUS_GAIN).toBe(0.5);
    expect(20 * Math.log10(LEAD_BUS_GAIN / 0.62)).toBeCloseTo(-1.87, 1);
  });
  test('arp notes on another engine fall on eighths at the new velocity', () => {
    const ps = phrases(0x6a7a0a, at('techno'), 48).filter((p) => p.lead?.notes.some((n) => n.arp));
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) for (const n of p.lead!.notes.filter((x) => x.arp)) { expect(n.row % 2).toBe(0); expect([0.24, 0.28]).toContain(n.vel); }
  });
});
