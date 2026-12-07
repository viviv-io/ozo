// The voices layer's checks: the voice map, the genres, sing() cleaning, the CPU caps, the note bookkeeping, and the
// layer inside a real Generator on a fake AudioContext: on Generate's clock for ten simulated minutes, nothing left
// hanging across genre and voice switches, the caps held, sing and chip mode landing on bar lines.
import { describe, expect, test } from 'bun:test';
import { FakeContext } from '../flow/test/fakeAudio';
import { Generator } from '../generator';
import type { GenIndex } from '../genindex';
import { PARAMS as THREE_OSC_PARAMS } from '../../synths/three-osc/params';
import { PARAMS as WAVETABLE_PARAMS } from '../../synths/wavetable/params';
import { PARAMS as VOX_PARAMS } from '../../vox/params';
import { STYLES } from '../../vox/data.gen';
import { stationApi } from './api';
import { CAPS, capStyle, partCap, stackSize } from './caps';
import { creditLine, presetsOf } from './catalog';
import { GENRE_ANCHORS, GENRE_IDS, MAP_GENRES, genreId } from './genres';
import type { EngineFactory, HostEngine, TunePlayer } from './host';
import { PartPlayer } from './schedule';
import { sanitiseWord, wordToSyllables } from './sing';
import { PARTS, type EngineId, type PartId } from './types';
import { VOICE_MAP, mapProblems, voicesFor } from './voiceMap';

const paramIds = (e: EngineId): string[] =>
  e === 'three-osc' ? THREE_OSC_PARAMS.map((p) => p.id) : e === 'wavetable' ? WAVETABLE_PARAMS.map((p) => p.id) : e === 'vox' ? VOX_PARAMS.map((p) => p.id) : [];

describe('the voice map', () => {
  test('every entry names a real genre, an engine that can play the part, and a preset and params it has', () => {
    expect(mapProblems(VOICE_MAP, paramIds)).toEqual([]);
  });
  test('the brief\'s examples: footwork, ambient, keygen', () => {
    const fw = voicesFor('footwork');
    expect(fw.vocal.engine).toBe('vox');
    expect(fw.bass.engine).toBe('three-osc');
    const amb = voicesFor('ambient');
    expect(amb.pad.engine).toBe('wavetable');
    expect(stackSize(STYLES.find((s) => s.id === amb.vocal.preset)!)).toBeGreaterThan(1); // a choir
    const kg = voicesFor('keygen');
    expect([kg.lead.engine, kg.chip.engine, kg.bass.engine]).toEqual(['chip', 'chip', 'chip']);
  });
  test('a genre without an entry takes the default; each part falls back on its own', () => {
    expect(voicesFor(null)).toEqual(VOICE_MAP.default);
    expect(voicesFor('jungle').pad).toEqual(VOICE_MAP.default.pad);
  });
  test('vovov styles are matched to genres by name where one exists', () => {
    const named = (g: string) => voicesFor(g).vocal.preset;
    expect(named('halftime')).toMatch(/^halftime_/);
    expect(named('jungle')).toMatch(/^jungle_/);
    expect(named('future-garage')).toMatch(/^ukg_/);
    expect(named('lofi')).toMatch(/^lofi_/);
    expect(named('trance')).toMatch(/^trance_/);
    expect(named('dnb')).toMatch(/dnb/);
    // every vox preset the map names is one of the 51 styles
    for (const g of [null, ...GENRE_IDS]) for (const p of PARTS) { const s = voicesFor(g)[p]; if (s.engine === 'vox') expect(presetsOf('vox')).toContain(s.preset); }
  });
  test('the credit line names only our engines', () => {
    expect(creditLine({ lead: { engine: 'chip', preset: 'x' }, bass: { engine: 'three-osc', preset: 'y' }, pad: { engine: 'builtin', preset: '' } })).toBe('lead: pipip · bass: 3-Osc');
    expect(creditLine({})).toBe('');
  });
});

describe('the genres', () => {
  test('every new anchor is one bar of 16 steps with a 16-token bass line, tempo in range', () => {
    for (const a of MAP_GENRES) {
      for (const lane of Object.values(a.lanes)) expect(lane!.length).toBe(16);
      expect(a.bassLine.trim().split(/\s+/).length).toBe(16);
      expect(a.params.tempo).toBeGreaterThanOrEqual(40);
      expect(a.params.tempo).toBeLessThanOrEqual(180);
    }
    for (const a of GENRE_ANCHORS) expect(a.kind).toBe('mood');
  });
  test('names and aliases', () => {
    expect(genreId('Footwork')).toBe('footwork');
    expect(genreId('chip')).toBe('keygen');
    expect(genreId('Deep Dubstep')).toBe('deep-dubstep');
    expect(genreId('drum and bass')).toBe('dnb');
    expect(genreId('polka')).toBeNull();
  });
});

describe('sing() cleaning', () => {
  test('plain words become vovov syllables', () => {
    const r = sanitiseWord('Hello');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.syllables).toEqual(['h:ɛ:l', 'l:o:']);
    expect(wordToSyllables('time')).toEqual(['t:i:m']);
  });
  test('refuses links, numbers, long input and blocked words, also spelled around', () => {
    for (const bad of ['www.spam.com', 'go to http://x', '@someone', '12345', 'a'.repeat(30), 'sh1t', 'shiiiit', 'F U C K', 'f.u.c.k', 'KKK', '']) {
      expect(sanitiseWord(bad).ok).toBe(false);
    }
  });
  test('ordinary words that contain a blocked word\'s letters still pass', () => {
    for (const fine of ['token', 'static', 'glitch', 'bass', 'skill', 'class', 'analog', 'spice', 'raccoon']) expect(sanitiseWord(fine).ok).toBe(true);
  });
  test('at most three words and eight syllables; accents dropped', () => {
    const r = sanitiseWord('one two three four five');
    expect(r.ok && r.words.length).toBe(3);
    const long = sanitiseWord('everybody everywhere everything');
    expect(long.ok && long.syllables.length).toBeLessThanOrEqual(8);
    expect(sanitiseWord('café').ok).toBe(true);
  });
});

describe('the CPU caps', () => {
  test('stream mode never allows more than studio', () => {
    for (const p of PARTS) expect(CAPS.stream.voices[p]).toBeLessThanOrEqual(CAPS.studio.voices[p]);
    expect(CAPS.stream.voxStack).toBeLessThanOrEqual(CAPS.studio.voxStack);
  });
  test('a choir style is cut to the stack cap, the rest left alone', () => {
    for (const st of STYLES) {
      const capped = capStyle(st as never, CAPS.stream.voxStack) as typeof st;
      expect(stackSize(capped)).toBeLessThanOrEqual(Math.max(CAPS.stream.voxStack, 1));
      expect(capped.id).toBe(st.id);
    }
  });
  test('a part never sounds more notes than its cap, and the oldest goes first', () => {
    const calls: string[] = [];
    let held = 0, most = 0;
    const p = new PartPlayer({ noteOnAt: (n, _v, t) => { held++; most = Math.max(most, held); calls.push(`on ${n} ${t}`); }, noteOffAt: (n, t) => { held--; calls.push(`off ${n} ${t}`); } }, 3);
    for (let i = 0; i < 10; i++) p.hold(60 + i, 0.8, i * 0.1);
    expect(most).toBe(3);
    expect(calls[3]).toBe(`off 60 ${3 * 0.1}`);
    p.releaseAll(2);
    expect(held).toBe(0);
  });
  test('queued note-offs go out in time order as the horizon reaches them, never before their note-on', () => {
    const offs: number[] = [];
    const p = new PartPlayer({ noteOnAt() {}, noteOffAt: (_n, t) => offs.push(t) }, 8);
    p.play(60, 1, 0, 2); p.play(62, 1, 0.5, 0.5); p.play(64, 1, 0.2, 5);
    p.pump(1.1);
    expect(offs).toEqual([1]);
    p.pump(10);
    expect(offs).toEqual([1, 2, 5.2]);
    expect(p.pending).toBe(0);
  });
});

// ---------- inside Generate ----------

interface Call { kind: 'on' | 'off'; note: number; t: number }
class FakeEngine implements HostEngine {
  ready = Promise.resolve();
  calls: Call[] = [];
  held = new Map<number, number>();
  most = 0;
  preset = '';
  syllables: string[] | null = null;
  tempo = 0;
  mode = 'poly';
  stack = 0;
  disposed = false;
  constructor(readonly kind: EngineId, readonly part: PartId) {}
  noteOnAt(note: number, _v: number, t: number) { this.calls.push({ kind: 'on', note, t }); this.held.set(note, (this.held.get(note) ?? 0) + 1); this.most = Math.max(this.most, [...this.held.values()].reduce((a, b) => a + b, 0)); }
  noteOffAt(note: number, t: number) { this.calls.push({ kind: 'off', note, t }); const n = (this.held.get(note) ?? 0) - 1; if (n <= 0) this.held.delete(note); else this.held.set(note, n); }
  setPreset(p: string) { this.preset = p; }
  setTempo(b: number) { this.tempo = b; }
  setSyllables(l: string[] | null) { this.syllables = l; }
  setMode(m: 'poly' | 'pattern') { this.mode = m; }
  setStack(n: number) { this.stack = n; }
  level() { return 0.1; }
  voices() { return [...this.held.values()].reduce((a, b) => a + b, 0); }
  dispose() { this.disposed = true; }
}
class FakeTune implements TunePlayer {
  ready = Promise.resolve();
  title = 'Test Tune';
  started: number[] = [];
  stopped: number[] = [];
  n = 0;
  loops() { return this.n; }
  start(at: number) { this.started.push(at); }
  stop(at: number) { this.stopped.push(at); }
  pump() {}
  level() { return 0.2; }
  dispose() {}
}

function fakeFactory() {
  const engines: FakeEngine[] = [];
  const tunes: FakeTune[] = [];
  const f: EngineFactory = {
    engine(kind, _c, _d, o) { const e = new FakeEngine(kind, o.part); engines.push(e); return e; },
    tune() { const t = new FakeTune(); tunes.push(t); return t; },
    tunes: () => ['Test Tune'],
  };
  return { engines, tunes, factory: () => Promise.resolve(f) };
}

const emptyIndex: GenIndex = { version: 1, made: 'test', counts: { rows: 0, playable: 0, by_role: {}, excluded: {} }, rows: [] };
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

async function harness(capMode: 'studio' | 'stream' = 'studio') {
  const ctx = new FakeContext();
  const fx = fakeFactory();
  const gen = new Generator({ index: emptyIndex, seed: 5, sink: null, timers: false, primeMs: 0, context: () => ctx as unknown as AudioContext, voiceFactory: fx.factory, capMode });
  const bars: { bar: number; time: number; barSeconds: number }[] = [];
  gen.voices.onBar((b) => bars.push({ bar: b.bar, time: b.time, barSeconds: b.barSeconds }));
  await gen.play();
  const run = async (from: number, to: number, step = 0.05) => {
    for (let t = from; t < to; t += step) { ctx.currentTime = t; gen.flow.pumpNow(); if (Math.round(t / step) % 20 === 0) await flush(); }
  };
  return { ctx, gen, fx, bars, run };
}

describe('voices inside Generate', () => {
  test('built-in stays the default: no engine is made until a part is switched', async () => {
    const h = await harness();
    await h.run(0, 20);
    expect(h.fx.engines.length).toBe(0);
    expect(h.gen.state().voices).toBe('');
  });

  test('ten simulated minutes on our voices: every note sits on Generate\'s clock, nothing drifts or hangs', async () => {
    const h = await harness();
    h.gen.setGenre('halftime');
    h.gen.voices.setMode('all', 'ours');
    await h.run(0, 600);
    const by = (p: PartId) => h.fx.engines.filter((e) => e.part === p);
    for (const p of ['bass', 'pad', 'lead', 'vocal'] as PartId[]) expect(by(p).length).toBeGreaterThan(0);
    const barTimes = new Set(h.bars.map((b) => b.time));
    // Pads start on bar lines, exactly (same number, no rounding or accumulated error).
    const padOns = by('pad').flatMap((e) => e.calls.filter((c) => c.kind === 'on').map((c) => c.t));
    expect(padOns.length).toBeGreaterThan(50);
    for (const t of padOns) expect(barTimes.has(t)).toBe(true);
    // The vocal is re-struck on the phrase lines (every 4 bars), so its pattern can't wander off the grid.
    const vocalOns = by('vocal').flatMap((e) => e.calls.filter((c) => c.kind === 'on').map((c) => c.t));
    for (const t of vocalOns) expect(barTimes.has(t)).toBe(true);
    // Bars follow each other by their own length all the way: ten minutes of bar lines with no gap or overlap.
    for (let i = 1; i < h.bars.length; i++) expect(Math.abs(h.bars[i]!.time - h.bars[i - 1]!.time - h.bars[i - 1]!.barSeconds)).toBeLessThan(0.05);
    expect(h.bars[h.bars.length - 1]!.time).toBeGreaterThan(590);
    expect(h.gen.state().voices).toContain('bass: 3-Osc');
    // Every note that started has an off, at or after its start.
    h.gen.voices.setMode('all', 'builtin');
    await h.run(600, 610);
    for (const e of h.fx.engines) {
      expect(e.held.size).toBe(0);
      const onAt = new Map<number, number[]>();
      for (const c of e.calls) {
        if (c.kind === 'on') onAt.set(c.note, [...(onAt.get(c.note) ?? []), c.t]);
        else { const starts = onAt.get(c.note)!; expect(starts.length).toBeGreaterThan(0); expect(c.t).toBeGreaterThanOrEqual(starts.shift()!); }
      }
    }
  });

  test('genre switches every 30 s: old voices release by the bar line they hand over on, none left holding', async () => {
    const h = await harness();
    h.gen.voices.setMode('all', 'ours');
    const genres = ['footwork', 'ambient', 'keygen', 'jungle', 'neurofunk', 'cinematic', 'future-garage', 'dnb'];
    for (let i = 0; i < 16; i++) {
      h.gen.setGenre(genres[i % genres.length]!);
      await h.run(i * 30, (i + 1) * 30);
    }
    const replaced = h.fx.engines.filter((e) => e.disposed || h.fx.engines.indexOf(e) < h.fx.engines.length - 5);
    expect(replaced.length).toBeGreaterThan(10);
    // Engines no longer current hold nothing.
    const current = new Set(h.gen.voices.state().parts.filter((p) => p.playing).map((p) => p.part));
    const lastOf = new Map<PartId, FakeEngine>();
    for (const e of h.fx.engines) lastOf.set(e.part, e);
    for (const e of h.fx.engines) if (lastOf.get(e.part) !== e || !current.has(e.part)) expect(e.held.size).toBe(0);
    // Keygen put pipip on the chip part, which arpeggiates.
    const chip = h.fx.engines.filter((e) => e.part === 'chip');
    expect(chip.length).toBeGreaterThan(0);
    expect(chip.some((e) => e.calls.length > 20)).toBe(true);
  });

  test('stream caps hold under load and vovov stacks are capped', async () => {
    const h = await harness('stream');
    h.gen.setGenre('cinematic');
    h.gen.steer({ density: 1 }, 0);
    h.gen.voices.setMode('all', 'ours');
    await h.run(0, 120);
    for (const e of h.fx.engines) expect(e.most).toBeLessThanOrEqual(partCap('stream', e.part, e.kind));
    for (const e of h.fx.engines.filter((x) => x.kind === 'vox')) expect(e.stack).toBe(CAPS.stream.voxStack);
  });

  test('sing() lands on the next phrase line, sings one phrase, then the style\'s own syllables come back', async () => {
    const h = await harness();
    h.gen.voices.setMode('vocal', 'ours');
    await h.run(0, 10);
    const r = stationApi(h.gen).sing('hello');
    expect(r.ok).toBe(true);
    expect(stationApi(h.gen).sing('sh1t').ok).toBe(false);
    await h.run(10, 40);
    const vocal = h.fx.engines.find((e) => e.part === 'vocal')!;
    const s = h.gen.voices.state().sing;
    expect(s === null || s.fromBar % 4 === 1).toBe(true);
    await h.run(40, 60);
    expect(vocal.syllables).toBeNull();
  });

  test('sing() with the vocal part built-in brings in a vovov voice just for the phrase', async () => {
    const h = await harness();
    await h.run(0, 5);
    stationApi(h.gen).sing('static');
    await h.run(5, 40);
    const v = h.fx.engines.filter((e) => e.kind === 'vox');
    expect(v.length).toBe(1);
    expect(v[0]!.syllables).toEqual(sanitiseWord('static').ok ? (sanitiseWord('static') as { syllables: string[] }).syllables : []);
    expect(v[0]!.held.size).toBe(0);
    expect(h.gen.voices.state().sing).toBeNull();
  });

  test('chip mode: the tune starts on a bar line with Generate ducked, and stops on one', async () => {
    const h = await harness();
    await h.run(0, 4);
    stationApi(h.gen).chipMode(true, 'Test Tune');
    await h.run(4, 20);
    const t = h.fx.tunes[0]!;
    expect(t.started.length).toBe(1);
    expect(h.bars.some((b) => b.time === t.started[0])).toBe(true);
    expect(h.gen.voices.state().credit).toContain('tune: pipip');
    stationApi(h.gen).chipMode(false);
    await h.run(20, 30);
    expect(t.stopped.length).toBe(1);
    expect(h.bars.some((b) => b.time === t.stopped[0])).toBe(true);
  });

  test('the station API: genre, voices, poll, sections and state', async () => {
    const h = await harness();
    const api = stationApi(h.gen);
    expect(api.setGenre('polka').ok).toBe(false);
    expect(api.setGenre('Footwork').ok).toBe(true);
    expect(h.gen.state().genre).toBe('footwork');
    expect(api.setVoice('vocal', 'three-osc').ok).toBe(false);
    expect(api.setVoice('lead', 'chip', 'nes pulse 25').ok).toBe(true);
    expect(api.leadOptions().map((o) => o.id)).toEqual(['builtin', '3osc', 'wavetable', 'pipip', 'vovov']);
    expect(api.setLead('wavetable').ok).toBe(true);
    for (const r of [api.drop(), api.build(4), api.breakdown(4), api.slowmo(2), api.double(2), api.rewind(), api.bpm(150), api.key('F# phrygian')]) expect(r.ok).toBe(true);
    expect(api.bpm(500).ok).toBe(false);
    expect(api.key('H minor').ok).toBe(false);
    await h.run(0, 60);
    const st = api.state();
    expect(st.genre).toBe('footwork');
    expect(st.lead.current).toBe('wavetable');
    expect(st.credit).toContain('lead: Wavetable');
    expect(h.gen.key).toBe('F# phrygian');
  });
});
