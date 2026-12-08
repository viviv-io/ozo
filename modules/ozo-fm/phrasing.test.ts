// Longer phrasing (phrasing.ts) and the chip metal corner, measured on the composer's note data: phrase lengths, motif
// recurrence, the climax's place, steps and resolved leaps, rests and held notes, nothing out of key, the same notes
// for the same seed; the metal's drums, bass, stabs, squeals and twin leads.
import { describe, expect, it } from 'bun:test';
import { CHIP_TOP, Composer, MODES, ROWS, rng, type ModeId, type Phrase } from './compose';
import { GENRES, blendAt } from './genres';
import { pickLead } from './leadPick';
import { ARC_WINDOWS, PHRASING, TWIN, arcSeed, offsIn, phrasingOf, planArc, sliceArc, type Arc } from './phrasing';
import { parseKey } from './vovov';
import { STATIONS, stationSchedule } from './stations';
import { stopPoint } from './playlists';
import { GLYPH_DATA } from './glyphs';
import { suggestGlyphs, suggestNames, takenWords } from './stationNames';

const at = (id: string) => { const g = GENRES.find((x) => x.id === id)!; return { x: g.x, y: g.y }; };
const run = (id: string, seed = 7, phrases = 64): Phrase[] => { const c = new Composer(seed, at(id)); c.setBlend(blendAt(at(id))); return Array.from({ length: phrases }, () => c.next()); };
const noteOf = (cell: string) => { const n = cell.trim().split(/\s+/)[0]!; const m = /^([A-G])([-#])(\d)$/.exec(n); if (!m) return null; return (Number(m[3]) + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1] as 'C'] + (m[2] === '#' ? 1 : 0); };
/** The lead's notes in absolute rows (start and end): pipip's channel 0 (a note lasts to the next note or key-off), or
 *  the other engine's non-arp notes. */
const leadNotes = (ps: Phrase[]): { at: number; end: number; note: number }[] => {
  const out: { at: number; end: number; note: number }[] = [];
  ps.forEach((p, k) => {
    if (p.lead) { for (const x of p.lead.notes.filter((y) => !y.arp)) out.push({ at: k * ROWS + x.row, end: k * ROWS + x.row + x.len, note: x.note }); return; }
    p.rows.forEach((r, i) => {
      const c = r.split('|')[0]!, n = noteOf(c), t = k * ROWS + i, last = out[out.length - 1];
      if ((n !== null || c.startsWith('===')) && last && last.end < 0) last.end = t;
      if (n !== null) out.push({ at: t, end: -1, note: n });
    });
  });
  for (const x of out) if (x.end < 0) x.end = x.at + 4;
  return out.sort((a, b) => a.at - b.at);
};
/** Musical phrase lengths in bars: spans of lead notes with no silence of a bar or more. */
const spans = (ps: Phrase[]): number[] => {
  const ns = leadNotes(ps), out: number[] = [];
  if (!ns.length) return out;
  let s = ns[0]!.at, end = ns[0]!.end;
  for (const x of ns.slice(1)) { if (x.at - end >= 16) { out.push(Math.ceil((end - s) / 16)); s = x.at; } end = Math.max(end, x.end); }
  out.push(Math.ceil((end - s) / 16));
  return out;
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const inKey = (p: Phrase, n: number) => { const { tonic, mode } = parseKey(p.key); return (MODES[mode as ModeId] as readonly number[]).includes((((n - tonic) % 12) + 12) % 12); };

const LONG_IDS = Object.keys(PHRASING).filter((id) => GENRES.some((g) => g.id === id));
const sc = MODES.harmonic, pitch = (d: number) => 59 + Math.floor(d / 7) * 12 + sc[((d % 7) + 7) % 7]!;
const arcs = (n: number, twin = false): { arc: Arc; bars: number }[] => Array.from({ length: n }, (_, k) => {
  const r = rng(arcSeed(k, 99));
  const rows = [[0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 6, 8, 10, 12, 14], [0, 6, 8, 12], [0, 4, 8, 10]][k % 4]!;
  let d = 0; const motif = rows.map((row, i) => { if (i) d += [-2, -1, 1, 2, 0][Math.floor(r() * 5)]!; return { row, deg: d, len: (rows[i + 1] ?? 16) - row }; });
  const kind = k % 2 ? 'epic' as const : 'long' as const, bars = kind === 'epic' ? 16 : 8;
  return { bars, arc: planArc({ bars, kind, twin, rnd: r, chords: Array.from({ length: bars }, (_, j) => [0, 5, 3, 4][j % 4]!), motif, pitch, lo: 55, hi: CHIP_TOP, harmLo: 47 }) };
});

describe('phrasing per genre', () => {
  it('some genres think long (slow, spacious, melodic, the metal), the busy ones stay tight', () => {
    for (const id of ['ambient-drone', 'dub-techno', 'liquid-dnb', 'chip-metal']) expect(phrasingOf(blendAt(at(id)))).toBe('epic');
    for (const id of ['trip-hop', 'synthwave-darksynth', 'deep-dubstep', 'witch-house', 'chip-deathcore']) expect(phrasingOf(blendAt(at(id)))).toBe('long');
    for (const id of ['techno', 'footwork', 'jungle', 'house-deep-house', 'hyperpop', 'chiptune-keygen-tracker', 'lo-fi-hip-hop', 'uk-garage-2-step']) expect(phrasingOf(blendAt(at(id)))).toBe('short');
    expect(LONG_IDS.length).toBeLessThan(GENRES.length / 3);
    for (const w of Object.values(ARC_WINDOWS)) for (const [s, l] of w) expect(s + l).toBeLessThanOrEqual(16);
  });

  it('phrase lengths: long genres sing in 8-bar and longer lines, short ones in two to four bars', () => {
    const short = spans(run('techno')), long = spans(run('synthwave-darksynth')), epic = spans(run('ambient-drone'));
    expect(median(short)).toBeLessThanOrEqual(4);
    expect(median(long)).toBeGreaterThanOrEqual(8);
    expect(median(epic)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...epic)).toBeGreaterThanOrEqual(16);
  });

  it('motif recurrence: the opening bar\'s rhythm comes back in the period\'s second half', () => {
    for (const { arc } of arcs(40)) {
      const bar = (b: number) => new Set(arc.notes.filter((x) => x.row >= b * 16 && x.row < b * 16 + 12).map((x) => x.row % 16));
      const a = bar(0), b = bar(4);
      expect([...a].every((r) => b.has(r))).toBe(true);
    }
  });

  it('shape: the climax late, mostly steps, leaps resolved, a singable range, rests and a held note in every arc', () => {
    let late = 0, steps = 0, ivs = 0, leaps = 0, resolved = 0;
    const all = arcs(200);
    for (const { arc, bars } of all) {
      const ns = arc.notes, top = Math.max(...ns.map((x) => x.note));
      if (ns.find((x) => x.note === top)!.row >= bars * 8) late++;
      const iv = ns.slice(1).map((x, i) => x.note - ns[i]!.note);
      steps += iv.filter((x) => Math.abs(x) <= 2).length; ivs += iv.length;
      for (let i = 0; i + 1 < iv.length; i++) if (Math.abs(iv[i]!) >= 5 && ns[i + 1]!.voice !== 'run') { leaps++; if (Math.sign(iv[i + 1]!) !== Math.sign(iv[i]!)) resolved++; }
      expect(top - Math.min(...ns.map((x) => x.note))).toBeLessThanOrEqual(21);
      for (const x of ns) { expect(x.note).toBeGreaterThanOrEqual(55); expect(x.note).toBeLessThanOrEqual(CHIP_TOP); }
      expect(ns.some((x) => x.len >= 12)).toBe(true); // a long, held note
      let gaps = 0; for (let i = 0; i + 1 < ns.length; i++) if (ns[i + 1]!.row - (ns[i]!.row + ns[i]!.len) >= 2) gaps++;
      expect(gaps).toBeGreaterThanOrEqual(3); // rests that breathe
      expect(ns.some((x) => x.voice === 'answer')).toBe(true); // call and response
    }
    expect(late / all.length).toBeGreaterThan(0.9);
    expect(steps / ivs).toBeGreaterThan(0.55);
    expect(resolved / leaps).toBeGreaterThan(0.8);
  });

  it('a tie crosses the phrase line: the epic\'s last note holds over the bar into the final bar, and its key-off lands there', () => {
    const { arc } = arcs(2)[1]!;
    const tie = arc.notes.find((x) => x.row % 32 !== 0 && Math.floor(x.row / 32) !== Math.floor((x.row + x.len - 1) / 32) || x.len > 16);
    expect(tie).toBeDefined();
    const from = Math.floor(tie!.row / 32) * 32 + 32;
    expect(sliceArc(arc, from).some((x) => x.row === 0 && x.note === tie!.note)).toBe(false); // not re-struck
    expect(offsIn(arc, from).length + offsIn(arc, from - 32).length).toBeGreaterThan(0);
  });

  it('nothing out of key: every lead, answer, run and harmony note in every long-phrasing genre is in the phrase\'s scale', () => {
    for (const id of LONG_IDS) for (const seed of [1, 2]) for (const p of run(id, seed, 48)) {
      // pipip: the lead channel, and for the twin leads the harmony channel too (stabs and arps there are written on a
      // chord root, so their written note is checked; their 07C fifth and octave are the chord's own)
      const notes = p.lead ? p.lead.notes.filter((x) => !x.arp).map((x) => x.note) : p.rows.flatMap((r) => r.split('|').slice(0, TWIN.has(id) ? 2 : 1).map(noteOf)).filter((n): n is number => n !== null);
      for (const n of notes) {
        expect(`${id} ${p.key} ${n} ${inKey(p, n)}`).toBe(`${id} ${p.key} ${n} true`);
      }
    }
  });

  it('determinism: the same seed writes the same arcs, phrase for phrase; another seed writes others', () => {
    for (const id of ['ambient-drone', 'trip-hop', 'chip-metal', 'chip-deathcore']) {
      const a = run(id, 11, 40), b = run(id, 11, 40), c = run(id, 12, 40);
      expect(a.map((p) => p.rows.join() + JSON.stringify(p.lead ?? null))).toEqual(b.map((p) => p.rows.join() + JSON.stringify(p.lead ?? null)));
      expect(a.map((p) => p.rows.join() + JSON.stringify(p.lead ?? null))).not.toEqual(c.map((p) => p.rows.join() + JSON.stringify(p.lead ?? null)));
    }
  });
});

describe('the chip metal corner (Pulse pit)', () => {
  const metal = run('chip-metal', 5, 32), death = run('chip-deathcore', 5, 32);
  const kicks = (p: Phrase) => p.drums.filter((r) => r.some((h) => h.v === 'kick')).length;
  it('is fast, dark, pipip-led and played by tumut', () => {
    expect(metal.at(-1)!.tempo).toBe(184);
    expect(death.at(-1)!.tempo).toBe(200);
    expect(pickLead(blendAt(at('chip-metal')), 1)).toBeUndefined();
    expect(pickLead(blendAt(at('chip-deathcore')), 1)).toBeUndefined();
    for (const p of [...metal, ...death]) expect(['minor', 'Phrygian', 'Locrian', 'harmonic minor', 'Dorian', 'melodic minor', 'Lydian', 'major', 'Mixolydian'].some((m) => p.key.endsWith(m))).toBe(true);
    expect([...metal, ...death].filter((p) => /Phrygian|Locrian|harmonic/.test(p.key)).length).toBeGreaterThan(32);
    expect(metal.every((p) => p.kit === 'Chip Kit' && p.acid.length === 0)).toBe(true);
  });
  it('drums: double kick and blasts in full sections, half time in the deathcore\'s grooves, sudden stops', () => {
    for (const p of metal.filter((x) => x.section === 'full')) expect(kicks(p)).toBeGreaterThanOrEqual(28);
    for (const p of death.filter((x) => x.section === 'full' && x.index % 4 !== 3)) {
      expect(kicks(p)).toBe(32);
      expect(p.drums.filter((r) => r.some((h) => h.v === 'snare')).length).toBe(16);
    }
    for (const p of death.filter((x) => x.section === 'groove')) expect(kicks(p)).toBeLessThan(16);
    for (const p of [...metal, ...death].filter((x) => x.section === 'build')) expect(p.drums.slice(28).every((r) => !r.length)).toBe(true);
    for (const p of death.filter((x) => x.section === 'break')) expect(p.drums.slice(28).every((r) => !r.length)).toBe(true);
  });
  it('bass: pipip\'s triangle as low as it goes, galloping or chugging; stabs as 07C power chords; squeals in breakdowns', () => {
    const tri = (p: Phrase) => p.rows.map((r) => noteOf(r.split('|')[2]!)).filter((n): n is number => n !== null);
    for (const p of [...metal, ...death]) for (const n of tri(p)) expect(n).toBeLessThanOrEqual(45);
    expect(Math.min(...death.flatMap(tri))).toBeLessThanOrEqual(40);
    const full = metal.find((p) => p.section === 'full')!;
    expect(tri(full).length).toBe(24); // the gallop: three of every four sixteenths
    expect(metal.some((p) => p.rows.some((r) => / 9 .. 07C$/.test(r.split('|')[1]!)))).toBe(true);
    expect([...metal, ...death].filter((p) => p.section === 'break').every((p) => p.rows.some((r) => /130$/.test(r.split('|')[3]!)))).toBe(true);
  });
  it('twin leads a third under, in long arcs with shred runs', () => {
    let pairs = 0, thirds = 0, run16 = 0;
    for (const p of [...metal, ...death]) p.rows.forEach((r, i) => {
      const [a, b] = r.split('|').map(noteOf);
      if (a !== null && b !== null && / [12] /.test(r.split('|')[0]!) && / 2 /.test(r.split('|')[1]!)) { pairs++; if (a - b === 3 || a - b === 4) thirds++; }
      if (i > 0 && a !== null && noteOf(p.rows[i - 1]!.split('|')[0]!) !== null) run16++;
    });
    expect(pairs).toBeGreaterThan(50);
    expect(thirds / pairs).toBeGreaterThan(0.95);
    expect(run16).toBeGreaterThan(16); // sixteenth-note runs
    expect(Math.max(...spans(metal))).toBeGreaterThanOrEqual(16);
  });
  it('the station: Pulse pit, its stops in its own corner, named and drawn from the others', () => {
    const st = STATIONS.find((s) => s.id === 'pulse-pit')!;
    expect(st.title).toBe('Pulse pit');
    const sc = stationSchedule('pulse-pit')!;
    expect(sc.slots.map((x) => blendAt(stopPoint(x.stop)!).weights.filter((w) => w.w > 0.5)[0]?.genre.id ?? 'mix')).toEqual(['chip-metal', 'chip-deathcore', 'mix']);
    expect(GLYPH_DATA.PIXEL['pulse-pit']).toHaveLength(12);
    const others = STATIONS.filter((s) => s.id !== 'pulse-pit').map((s) => s.title);
    expect(suggestNames(['chiptune', 'metal', 'deathcore', 'fast', 'heavy', 'dark'], others)[0]!.title).toBe('Pulse pit');
    expect(suggestGlyphs(['chiptune', 'metal', 'deathcore', 'fast'])).toEqual(expect.arrayContaining(['amen-rinse', 'pixel-pop']));
  });
});

describe('station names and glyphs from what exists', () => {
  const titles = STATIONS.map((s) => s.title);
  it('ideas follow the house style and never reuse a station\'s word', () => {
    const taken = takenWords(titles);
    for (const tags of [['ambient', 'dub'], ['chiptune', 'metal'], ['techno', 'dark'], ['retro', 'heavy', 'fast']]) {
      const ideas = suggestNames(tags, titles);
      expect(ideas.length).toBeGreaterThan(0);
      for (const x of ideas) {
        expect(x.title).toMatch(/^[A-Z][a-z]+ [a-z]+$/);
        expect(x.title.length).toBeLessThanOrEqual(16);
        for (const w of x.title.toLowerCase().split(' ')) expect(taken.has(w)).toBe(false);
        expect(x.id).toBe(x.title.toLowerCase().replace(' ', '-'));
      }
      expect(suggestNames(tags, titles)).toEqual(ideas); // deterministic
    }
    expect(suggestNames(['nothing-known'], titles)).toEqual([]);
  });
  it('glyph ideas are shipped glyphs whose motif shares the tags, best first', () => {
    expect(suggestGlyphs(['chiptune'])[0]).toBe('pixel-pop');
    expect(suggestGlyphs(['dub'])).toEqual(['deep-and-dubby']);
    for (const id of suggestGlyphs(['fast', 'heavy', 'retro', 'glitch'])) expect(GLYPH_DATA.LINE[id]).toBeDefined();
  });
});
