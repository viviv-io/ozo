import { describe, expect, it } from 'bun:test';
import { validate } from '../synths/chip/chips';
import { parseRow } from '../synths/chip/format';
import { Sequencer } from '../synths/chip/sequencer';
import { CHIP_TOP, Composer, ROWS, songOf, type Phrase } from './compose';
import { FAMILIES, GENRES, blendAt, dist, lead, travel } from './genres';
import { CHARACTERS, RING, WUB_CUTOFF_MAX, autoMeld, meldAt, meldName, wubParams } from './meld';
import { bands, renderFm } from './offline';
import { SHIPPED, rebuild, withColour, type Moment, type PathPoint } from './moments';
import { atmosAt, colour, traits, type AtmosLevel } from './colour';
import { planState, renderPlan } from './breakRender';
import { SHIPPED_PLAYLISTS, exportPlaylist, importPlaylist, parsePlaylist, stopPoint } from './playlists';
import DEV_LISTS from './playlists.dev.json';
import DATA from './genres.gen.json';

const run = (seed: number, phrases: number, at = { x: 0.5, y: 0.5 }, move?: (i: number) => { x: number; y: number } | null): Phrase[] => {
  const c = new Composer(seed, at);
  c.setBlend(blendAt(at));
  return Array.from({ length: phrases }, (_, i) => { const m = move?.(i); if (m) c.setBlend(blendAt(m)); return c.next(); });
};
const noteOf = (cell: string) => { const n = cell.trim().split(/\s+/)[0]!; const m = /^([A-G])([-#])(\d)$/.exec(n); if (!m) return null; return (Number(m[3]) + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1] as 'C'] + (m[2] === '#' ? 1 : 0); };

describe('genre matrix', () => {
  it('comes from the genre map with names and traits only (nothing private)', () => {
    expect(GENRES.length).toBeGreaterThan(40);
    expect(FAMILIES.length).toBeGreaterThan(10);
    const text = JSON.stringify(DATA);
    for (const w of ['stg-', 'Song', 'Lesson', 'Pool', 'Sub 37', 'bloom', 'where', 'our_tools', 'Live']) expect(text).not.toContain(w);
    for (const g of GENRES) { expect(g.x).toBeGreaterThanOrEqual(0); expect(g.x).toBeLessThanOrEqual(1); expect(g.y).toBeGreaterThanOrEqual(0); expect(g.y).toBeLessThanOrEqual(1); }
  });

  it('blends the genres near the puck, closer ones weighing more, and the nearest when none is near', () => {
    const g = GENRES.find((x) => x.label.startsWith('house'))!;
    const b = blendAt({ x: g.x, y: g.y });
    expect(lead(b).id).toBe(g.id);
    expect(b.weights.reduce((a, x) => a + x.w, 0)).toBeCloseTo(1, 6);
    expect(blendAt({ x: 0.001, y: 0.999 }).weights.length).toBeGreaterThan(0);
  });

  it('auto travel moves smoothly and visits many genres in an hour', () => {
    const seen = new Set<string>();
    let prev = travel(0, 5);
    for (let bar = 0; bar < 1800; bar += 0.5) {
      const p = travel(bar, 5);
      expect(dist(p, prev)).toBeLessThan(0.02);
      prev = p;
      seen.add(lead(blendAt(p)).id);
    }
    expect(seen.size).toBeGreaterThan(12);
  });
});

describe('ozo fm composer', () => {
  it('writes valid pipip patterns everywhere on the map', () => {
    for (const g of GENRES) {
      const ps = run(7, 8, { x: g.x, y: g.y });
      for (let i = 0; i + 1 < ps.length; i += 2) {
        expect(validate(songOf(ps[i]!, ps[i + 1]!))).toEqual([]);
        for (const r of [...ps[i]!.rows, ...ps[i + 1]!.rows]) expect(() => parseRow(r, 4)).not.toThrow();
      }
      for (const p of ps) { expect(p.rows.length).toBe(ROWS); expect(p.drums.length).toBe(ROWS); }
    }
  });

  it('keeps pipip low: lead and arps never above E5, nothing in the 2 kHz range', () => {
    for (const g of GENRES.filter((_, i) => i % 3 === 0)) for (const p of run(3, 16, { x: g.x, y: g.y })) for (const row of p.rows) {
      const [lead, arp] = row.split('|');
      for (const c of [lead!, arp!]) { const n = noteOf(c); if (n !== null) { expect(n).toBeLessThanOrEqual(CHIP_TOP); expect(n).toBeGreaterThanOrEqual(45); } }
      const fx = /0([0-9A-F])([0-9A-F])$/.exec(arp!.trim());
      const n = noteOf(arp!);
      if (fx && n !== null) expect(n + Math.max(parseInt(fx[1]!, 16), parseInt(fx[2]!, 16))).toBeLessThanOrEqual(88); // top arp step under 1.4 kHz
    }
  });

  it('changes feel across the map: tempo, swing, drums, pads and textures all move', () => {
    const at = (label: string) => { const g = GENRES.find((x) => x.label.startsWith(label))!; return { x: g.x, y: g.y }; };
    const amb = run(1, 30, at('ambient / drone')).slice(-10), dnb = run(1, 30, at('rolling DnB')).slice(-10), lofi = run(1, 30, at('lo-fi')).slice(-10), chip = run(1, 30, at('chiptune')).slice(-10);
    expect(Math.max(...amb.map((p) => p.tempo))).toBeLessThan(100);
    expect(Math.min(...dnb.map((p) => p.tempo))).toBeGreaterThan(150);
    expect(lofi.some((p) => p.groove)).toBe(true);
    expect(dnb.some((p) => p.drums.some((r) => r.length))).toBe(true);
    const hits = (ps: Phrase[]) => ps.reduce((a, p) => a + p.drums.reduce((b, r) => b + r.length, 0), 0);
    expect(hits(amb)).toBeLessThan(hits(dnb) / 3); // ambient borrows only a little from its neighbours
    expect(amb.some((p) => p.pad.length)).toBe(true);
    expect(lofi.some((p) => p.texture)).toBe(true);
    expect(chip.every((p) => p.drums.every((r) => !r.length))).toBe(true); // pipip's own noise drums there
  });

  it('blends smoothly: tempo glides at most 6 BPM a phrase while the puck travels', () => {
    const ps = run(11, 600, travel(0, 11), (i) => travel(i * 2, 11));
    for (let i = 1; i < ps.length; i++) expect(Math.abs(ps[i]!.tempo - ps[i - 1]!.tempo)).toBeLessThanOrEqual(6);
    expect(new Set(ps.map((p) => p.genre)).size).toBeGreaterThan(8);
    expect(new Set(ps.map((p) => p.key)).size).toBeGreaterThan(3);
  });

  it('plays through the chip sequencer phrase after phrase', () => {
    const ps = run(5, 4);
    const seq = new Sequencer(songOf(ps[0]!, ps[1]!));
    let ticks = 0;
    while (seq.loops < 1) { seq.next(); ticks++; }
    expect(ticks).toBe(ROWS * 2 * 6);
  });

  it('is the same music for the same seed', () => {
    expect(run(42, 20).map((p) => p.rows.join())).toEqual(run(42, 20).map((p) => p.rows.join()));
  });
});

describe('ozo fm filter meld', () => {
  const s = { cutoff: 0.5, res: 0.5, env: 0.5 };
  it('blends with equal power and changes a voice\'s slope only at zero gain', () => {
    let prev = meldAt(0, s);
    for (let m = 0; m <= RING * 3; m += 0.01) {
      const [x, y] = meldAt(m, s);
      expect(x.gain ** 2 + y.gain ** 2).toBeCloseTo(1, 6);
      if (x.char !== prev[0].char) expect(Math.min(x.gain, prev[0].gain)).toBeLessThan(0.02);
      if (y.char !== prev[1].char) expect(Math.min(y.gain, prev[1].gain)).toBeLessThan(0.02);
      expect(CHARACTERS.indexOf(x.char) % 2).toBe(0);
      prev = [x, y];
    }
  });

  it('wanders through every character, with the cutoff capped well under the harsh band', () => {
    const seen = new Set<string>();
    for (let bar = 0; bar < 200; bar++) seen.add(CHARACTERS[Math.floor(autoMeld(bar, 1234))]!.id);
    expect(seen.size).toBe(RING);
    for (let m = 0; m < RING; m += 0.1) for (const v of meldAt(m, { cutoff: 1, res: 1, env: 1 })) expect(wubParams(v, 1)['filter.cutoff']!).toBeLessThanOrEqual(WUB_CUTOFF_MAX);
    expect(meldName(0.5)).toContain('→');
  });
});

describe('ozo fm is not harsh', () => {
  // A minute through the cores and the page's bus filters: the 8-14 kHz band (and everything above 8 kHz) sits at
  // least 15 dB under 200 Hz-2 kHz, in the chip corner, the acid corner, and a busy breaks corner.
  for (const label of ['chiptune', 'acid lines', 'jungle', 'house / deep house']) {
    it(`${label}: 8-14 kHz at least 15 dB under 200 Hz-2 kHz over a minute`, () => {
      const g = GENRES.find((x) => x.label.startsWith(label))!;
      const r = renderFm(60, { x: g.x, y: g.y }, { sr: 32000 * 1.5 });
      const b = bands(r.mix, r.sr);
      expect(b.hiUnderMid).toBeGreaterThanOrEqual(15);
      expect(b.above8kUnderMid).toBeGreaterThanOrEqual(15);
      expect(b.peak).toBeGreaterThan(0.02);
    }, 60000);
  }
});

describe('kept moments', () => {
  it('replays a moment note for note from its seed and path', () => {
    const seed = 4242, at = travel(0, seed), c = new Composer(seed, at);
    const path: [number, number][] = [], ps: Phrase[] = [];
    for (let k = 0; k < 30; k++) { const p = k < 2 ? at : k === 12 ? { x: 0.2, y: 0.3 } : travel(((k - 1) * ROWS) / 16, seed); c.setBlend(blendAt(p)); path.push([p.x, p.y]); ps.push(c.next()); }
    const m: Moment = { v: 1, id: 't', name: 't', savedAt: '', seed, origin: at, path, sounding: 27, next: 28, rows: 27 * ROWS, meld: null, travel: true, info: { genre: '', blend: '', key: '', tempo: 0, bar: 0, layers: '' } };
    const r = rebuild(m);
    expect(r.sounding).toEqual(ps[27]!);
    expect(r.next).toEqual(ps[28]!);
    // and the composer carries on exactly as the original did
    const [x, y] = path[29]!;
    r.composer.setBlend(blendAt({ x, y }));
    expect(r.composer.next()).toEqual(ps[29]!);
  });

  it('ships the owner\'s liked moment: UK garage 39% · future garage 36% · deep house 25%, F# Lydian, 127 BPM', () => {
    const m = SHIPPED[0]!;
    const p = rebuild(m).sounding;
    expect(p.blend.map((b) => `${Math.round(b.w * 100)}% ${b.label}`).join(' · ')).toBe('39% UK garage / 2-step · 36% future garage · 25% house / deep house');
    expect(p.key).toBe('F# Lydian');
    expect(p.tempo).toBe(127);
    expect(p.padEngine).toBe('wawaw');
    expect(p.pad.length).toBeGreaterThan(0);
    expect(p.drums.some((r) => r.length)).toBe(true);
    expect(m.info.layers).toBe('pipip · wubuw · tumut · wawaw');
  });
});

describe('kept moments (shipped)', () => {
  const byId = (id: string) => SHIPPED.find((m) => m.id === id)!;
  const blendOf = (p: Phrase) => p.blend.map((b) => `${Math.round(b.w * 100)}% ${b.label}`).join(' · ');
  it('Liked 2: hyperpop / future bass rebuilds as kept (B minor, 150 BPM, G · A)', () => {
    const m = byId('liked-2026-12-06-hyperpop'), p = rebuild(m).sounding;
    expect(p.key).toBe('B minor');
    expect(p.tempo).toBe(150);
    expect(p.chords.join(' · ')).toBe('G · A');
    expect(p.genre).toBe(m.info.genre);
  });
  it('Liked 2b: the play-on reaches bar 37 as heard (B minor, 146 BPM, 56% hyperpop)', () => {
    const m = byId('liked-2026-12-06-hyperpop-38'), p = rebuild(m).sounding;
    expect(p.key).toBe('B minor');
    expect(p.tempo).toBe(146);
    expect(blendOf(p)).toBe(m.info.blend);
    expect(m.rows / 16 + 1).toBe(37);
  });
  it('every shipped moment is v1 (no colour) and rebuilds to its saved key and tempo', () => {
    for (const m of SHIPPED) {
      const p = rebuild(m).sounding;
      expect(m.path.every((pt) => pt.length === 2)).toBe(true);
      expect(p.fx).toBeUndefined();
      expect(p.key).toBe(m.info.key);
      expect(p.tempo).toBe(m.info.tempo);
    }
  });
});

describe('colour pass (breaks, atmosphere, warp)', () => {
  const at = (label: string) => { const g = GENRES.find((x) => x.label.startsWith(label))!; return { x: g.x, y: g.y }; };
  const phrases = (label: string, n: number, seed = 11, level: AtmosLevel = 1) => {
    const p = at(label), c = new Composer(seed, p); c.setBlend(blendAt(p));
    return Array.from({ length: n }, () => withColour(c.next(), seed, level));
  };

  it('is deterministic: the same phrase, seed and level give the same colour; it never touches the composer', () => {
    const p = at('jungle'), a = new Composer(5, p), b = new Composer(5, p);
    a.setBlend(blendAt(p)); b.setBlend(blendAt(p));
    for (let i = 0; i < 12; i++) {
      const x = a.next(), y = b.next();
      expect(colour(x, 5, 2)).toEqual(colour(y, 5, 2));
      colour(x, 5, 1);
    }
    expect(a.next()).toEqual(b.next());
  });

  it('a v2 moment (with colour) rebuilds note for note, breaks and atmosphere included', () => {
    const seed = 909, start = at('jungle'), c = new Composer(seed, start);
    const path: PathPoint[] = [], ps: Phrase[] = [];
    for (let k = 0; k < 24; k++) {
      const pt = k < 12 ? start : at('glitch / experimental'), lvl: AtmosLevel = k < 8 ? 1 : 2;
      c.setBlend(blendAt(pt)); path.push([pt.x, pt.y, lvl]); ps.push(withColour(c.next(), seed, lvl));
    }
    const m: Moment = { v: 2, id: 't2', name: 't2', savedAt: '', seed, origin: start, path, sounding: 20, next: 21, rows: 20 * ROWS, meld: null, travel: false, info: { genre: '', blend: '', key: '', tempo: 0, bar: 0, layers: '' } };
    const r = rebuild(m);
    expect(r.sounding).toEqual(ps[20]!);
    expect(r.next).toEqual(ps[21]!);
    expect(ps.some((p) => p.fx?.brk)).toBe(true);
    expect(ps.some((p) => p.fx?.atmos)).toBe(true);
  });

  it('fades breaks in by blend weight with the genre\'s kit: Rush in jungle, Byte in chip, Punch in acid, little in deep house', () => {
    const kit = (label: string) => phrases(label, 6).map((p) => p.fx?.brk?.kit ?? null);
    expect(kit('jungle')).toContain('Model F · Rush (DnB)');
    expect(kit('chiptune')).toContain('Model D · Byte');
    expect(kit('acid lines')).toContain('Model B · Punch');
    const deep = phrases('house / deep house', 6).map((p) => p.fx?.brk?.w ?? 0);
    expect(Math.max(...deep)).toBeLessThan(0.35);
    const wj = phrases('jungle', 4)[0]!.fx!.brk!.w, wa = phrases('acid lines', 4)[0]!.fx!.brk!.w;
    expect(wj).toBeGreaterThan(wa);
  });

  it('re-chops every two phrases, a new source every four, edits at every phrase end', () => {
    const ps = phrases('jungle', 8).map((p) => p.fx!.brk!);
    expect(ps[0]!.chop).toBe(ps[1]!.chop);
    expect(ps[1]!.chop).not.toBe(ps[2]!.chop);
    expect(new Set(ps.slice(0, 4).map((b) => b.source)).size).toBe(1);
    for (const b of ps) expect(b.ends.some((e) => e.cell === 15 && (e.stutter ?? 1) > 1)).toBe(true);
  });

  it('renders a break plan the same every time (the worker and a rebuild hear the same loop)', () => {
    const b = phrases('jungle', 3)[2]!.fx!.brk!;
    const x = renderPlan(b, 24000), y = renderPlan(b, 24000);
    expect(x.left.length).toBeGreaterThan(0);
    expect(Array.from(x.left.slice(0, 4000))).toEqual(Array.from(y.left.slice(0, 4000)));
    expect(planState(b).cells.length).toBe(16);
  });

  it('atmosphere: none never, lots more often than some, more in airy corners; at musical points only', () => {
    const count = (level: AtmosLevel, air: number) => { let n = 0; for (let s = 0; s < 40; s++) for (let i = 0; i < 32; i++) if (atmosAt(s, i, level, air, 0)) n++; return n; };
    expect(count(0, 1)).toBe(0);
    expect(count(2, 0.3)).toBeGreaterThan(count(1, 0.3));
    expect(count(1, 0.9)).toBeGreaterThan(count(1, 0.2));
    for (let i = 0; i < 64; i++) { const a = atmosAt(3, i, 2, 1, 0); if (a) expect([2, 3, 6, 7]).toContain(i % 8); }
  });

  it('atmospheric phrases drop the arp and noise drums, hold the bass long and bring pads and a bed', () => {
    const ps = phrases('future garage', 64, 21, 2).filter((p) => p.fx?.atmos);
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      expect(p.section).toBe('atmos');
      expect(p.rows.every((r) => r.split('|')[1] === '--- . .. ...' && r.split('|')[3] === '--- . .. ...')).toBe(true);
      expect(p.pad.length).toBeGreaterThan(0);
      expect(p.texture).not.toBeNull();
    }
  });

  it('the warp zone mangles: glitch / experimental bass has warp, tape stops or pitch ramps, and smears', () => {
    const ps = phrases('glitch / experimental', 16, 4, 1);
    expect(traits(ps[0]!).warp).toBeGreaterThan(0.6);
    expect(ps.some((p) => p.fx?.brk?.tapeStop || p.fx?.brk?.ends.some((e) => (e.pitch ?? 0) < 0))).toBe(true);
    // and blends from the liked moment toward it: weight rises along the way
    const liked = SHIPPED[1]!, from = liked.path[liked.sounding]!, to = at('glitch / experimental');
    const w = [0, 0.5, 1].map((k) => traits({ blend: blendAt({ x: from[0] + (to.x - from[0]) * k, y: from[1] + (to.y - from[1]) * k }).weights.map((b) => ({ id: b.genre.id, label: '', w: b.w })) }).warp);
    expect(w[2]!).toBeGreaterThan(w[0]!);
  });
});

describe('ozo fm is not harsh with breaks on', () => {
  for (const label of ['jungle', 'acid lines', 'chiptune', 'glitch / experimental']) {
    it(`${label} with breaks and atmosphere: 8-14 kHz at least 15 dB under 200 Hz-2 kHz`, () => {
      const g = GENRES.find((x) => x.label.startsWith(label))!;
      const r = renderFm(40, { x: g.x, y: g.y }, { sr: 48000, colour: 2 });
      expect(r.phrases.some((p) => p.fx?.brk)).toBe(true);
      const b = bands(r.mix, r.sr);
      console.log(`${label}: 8-14k ${b.hiUnderMid.toFixed(1)} dB under mid, >8k ${b.above8kUnderMid.toFixed(1)} dB, peak ${b.peak.toFixed(2)}`);
      expect(b.hiUnderMid).toBeGreaterThanOrEqual(15);
      expect(b.above8kUnderMid).toBeGreaterThanOrEqual(15);
    }, 120000);
  }
});

describe('playlists', () => {
  it('ships the sixteen station playlists, all valid v1, every stop placeable', () => {
    expect(SHIPPED_PLAYLISTS.map((p) => p.id)).toEqual(['garage-nights', 'deep-and-dubby', 'hyper-bloom', 'warp-field', 'amen-rinse', 'footwork-circle', 'slow-tide', 'dust-and-tape', 'sunday-house', 'night-shift', 'broken-glass', 'pixel-pop', 'low-pressure', 'neon-dusk', 'pulse-pit', 'retro-swing', 'square-wall', 'acid-blast', 'chip-parlour', 'byte-jungle', 'dembow-chip', 'vowel-dream', 'theta-hush']);
    for (const p of SHIPPED_PLAYLISTS) {
      expect(parsePlaylist(p)).toEqual(p);
      for (const s of p.stops) expect(stopPoint(s, SHIPPED)).not.toBeNull();
      for (const s of p.stops) if (s.moment) expect(SHIPPED.some((m) => m.id === s.moment)).toBe(true);
    }
  });
  it('round-trips through a file and refuses what is not one', () => {
    const p = SHIPPED_PLAYLISTS[3]!;
    expect(importPlaylist(exportPlaylist(p))).toEqual(p);
    expect(() => parsePlaylist({ v: 2, id: 'x', title: 'x', stops: [{ zone: { x: 0, y: 0 }, bars: 8 }] })).toThrow(/version/);
    expect(() => parsePlaylist({ v: 1, id: 'Bad Id', title: 'x', stops: [{ zone: { x: 0, y: 0 }, bars: 8 }] })).toThrow(/id/);
    expect(() => parsePlaylist({ v: 1, id: 'x', title: 'x', stops: [{ bars: 8 }] })).toThrow(/moment, a zone or genres/);
  });
  it('genre weights place a stop at their weighted middle', () => {
    const a = GENRES.find((g) => g.id === 'dub-techno')!, b = GENRES.find((g) => g.id === 'house-deep-house')!;
    const p = stopPoint({ genres: { 'dub-techno': 1, 'house-deep-house': 1 }, bars: 8 })!;
    expect(p.x).toBeCloseTo((a.x + b.x) / 2, 6);
  });
  it('keeps devOnly playlists out of the shipped list (vovov-test lives in playlists.dev.json)', () => {
    expect(SHIPPED_PLAYLISTS.some((p) => p.devOnly)).toBe(false);
    expect((DEV_LISTS as { playlists: { id: string; stops: { vox?: number }[] }[] }).playlists[0]!.id).toBe('vovov-test');
  });
});

describe('travel steering (playlists and Explore)', () => {
  it('a playlist start lands on its first stop at once; Explore takes the wheel and hands it back', async () => {
    const { FmRadio } = await import('./engine');
    const r = new FmRadio(77);
    r.setTravelTarget(0.2, 0.3, { by: 'playlist', fast: true });
    expect(r.state().puck).toEqual({ x: 0.2, y: 0.3 });
    expect(r.travelLeft('playlist')).toBe(0);
    r.setTravelTarget(0.8, 0.8);
    expect(r.exploring).toBe(true);
    expect(r.travelLeft()!).toBeGreaterThan(0.5);
    r.setTravelTarget(null);
    expect(r.exploring).toBe(false);
    expect(r.travelLeft()).toBe(0);
    r.setTravel(true);
    expect(r.travelLeft()).toBeNull();
  });
});
