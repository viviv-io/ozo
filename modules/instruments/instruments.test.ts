// The Instruments registry, the note host (engine switching never leaves a note hanging), MIDI mapping, the preview
// phrase, saved settings, the Keys route, and pipip on the keys. Fake engines record what they were told.
import { describe, expect, it } from 'bun:test';
import { BendGroup } from '../synths/engine/bend';
import { ChipKeysCore, TICK } from '../synths/chip-keys/core';
import { PARAMS as CHIP_PARAMS, PRESETS as CHIP_PRESETS } from '../synths/chip-keys/params';
import { defaults } from '../synths/engine/types';
import { InstrumentHost, balanceGains } from './host';
import { bendSemis, mapMidi } from './midi';
import { PhrasePlayer, phraseEvents, phraseSeconds, type Timers } from './phrase';
import { PREFS_KEY, defaultPrefs, loadPrefs, savePrefs } from './prefs';
import { INSTRUMENTS, registryProblems } from './registry';
import { EngineRoute } from './route';
import type { Playable } from './types';

/** A fake engine: logs note-ons and offs, keeps what is sounding. */
function fake(id: string, presets = ['A', 'B']) {
  const log: string[] = [];
  const on = new Set<number>();
  let volume = 1, bend = 0;
  const e: Playable & { log: string[]; on: Set<number>; vol: () => number; bendNow: () => number } = {
    id, name: id, params: [], presets: presets.map((name) => ({ name, values: {} })), ready: Promise.resolve(), analyser: null,
    start: () => ({}) as AudioContext,
    noteOn: (n) => { log.push(`on ${n}`); on.add(n); },
    noteOff: (n) => { log.push(`off ${n}`); on.delete(n); },
    allOff: () => { log.push('alloff'); on.clear(); },
    setParam: () => {}, getParam: () => 0, loadPreset: () => {},
    setVolume: (v) => { volume = v; },
    pitchBend: (s) => { bend = s; },
    log, on, vol: () => volume, bendNow: () => bend,
  };
  return e;
}

/** Timers you step by hand. */
function clock(): Timers & { advance(ms: number): void } {
  let now = 0, next = 0;
  const q = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn, ms) => { const id = next++; q.set(id, { at: now + ms, fn }); return id; },
    clear: (id) => { q.delete(id as number); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...q.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        q.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = end;
    },
  };
}

describe('registry', () => {
  it('lists every engine with unique ids, public names and phrases', () => {
    expect(INSTRUMENTS.map((i) => i.id)).toEqual(['three-osc', 'wavetable', 'vox', 'pipip', 'fm', 'additive', 'drums', 'physical', 'sampler', 'vocoder', 'texture', 'sub37', 'granular', 'catcher', 'macro-osc', 'resonator', 'nature']);
    expect(INSTRUMENTS.map((i) => i.name)).toEqual(['wawaw', 'tabat', 'vovov', 'pipip', 'ziriz', 'humuh', 'tumut', 'gonog', 'lupul', 'robor', 'sasas', 'wubuw', 'dusud', 'nemen', 'polop', 'rinir', 'nature']);
    expect(registryProblems(INSTRUMENTS, {})).toEqual([]);
  });

  it('features only presets each engine really has', async () => {
    const engines: Record<string, Playable> = {};
    // vovov's worklet comes in through Vite (?worker&url), which bun can't load: its presets are the styles.
    const { STYLES } = await import('../vox/data.gen');
    // sasas's and dusud's worklets too, and robor loads vovov and sasas as carriers: their presets come from their params modules.
    const { PRESETS: TEXTURE } = await import('../synths/texture/params');
    const { PRESETS: VOCODER } = await import('../synths/vocoder/params');
    const { PRESETS: GRANULAR } = await import('../synths/granular/params');
    // nemen hosts lupul and dusud and loads its ring worklet through Vite too.
    const { PRESETS: CATCHER } = await import('../synths/catcher/params');
    // the nature bed's worklet too.
    const { PRESETS: NATURE } = await import('../synths/nature/params');
    for (const d of INSTRUMENTS) {
      engines[d.id] = d.id === 'vox' ? fake('vox', STYLES.map((s) => s.id))
        : d.id === 'texture' ? fake('texture', TEXTURE.map((p) => p.name))
        : d.id === 'vocoder' ? fake('vocoder', VOCODER.map((p) => p.name))
        : d.id === 'granular' ? fake('granular', GRANULAR.map((p) => p.name))
        : d.id === 'catcher' ? fake('catcher', CATCHER.map((p) => p.name))
        : d.id === 'nature' ? fake('nature', NATURE.map((p) => p.name)) : await d.load();
    }
    expect(registryProblems(INSTRUMENTS, engines)).toEqual([]);
    for (const d of INSTRUMENTS) { const e = engines[d.id]!; for (const p of d.featured) expect(() => e.loadPreset(p)).not.toThrow(); }
  });

  it('catches a bad entry', () => {
    const bad = { ...INSTRUMENTS[0]!, id: 'Bad Id', featured: ['Nope'], octave: 9 };
    const problems = registryProblems([bad, bad], { 'Bad Id': fake('x') });
    expect(problems.some((p) => p.includes('duplicate'))).toBe(true);
    expect(problems.some((p) => p.includes('lower-case'))).toBe(true);
    expect(problems.some((p) => p.includes('no preset "Nope"'))).toBe(true);
    expect(problems.some((p) => p.includes('octave'))).toBe(true);
  });
});

describe('engine switching', () => {
  it('releases a held note on the old engine and carries it to the new one', () => {
    const h = new InstrumentHost(), a = fake('a'), b = fake('b');
    h.setEngines([a]);
    h.noteOn(60, 0.9);
    h.setEngines([b]);
    expect(a.on.size).toBe(0);
    expect(a.log).toEqual(['on 60', 'off 60']);
    expect([...b.on]).toEqual([60]);
    h.noteOff(60);
    expect(b.on.size).toBe(0);
    expect(h.open(a)).toEqual([]);
    expect(h.open(b)).toEqual([]);
  });

  it('leaves nothing hanging when switching under the pedal, then lifting it', () => {
    const h = new InstrumentHost(), a = fake('a'), b = fake('b');
    h.setEngines([a]);
    h.sustain(true);
    h.noteOn(60); h.noteOn(64); h.noteOff(60); h.noteOff(64);
    expect(a.on.size).toBe(2);
    h.setEngines([b]);
    expect(a.on.size).toBe(0);
    expect([...b.on].sort()).toEqual([60, 64]);
    h.sustain(false);
    expect(b.on.size).toBe(0);
  });

  it('plays a layer on both engines with an equal-power balance, and drops a layer cleanly', () => {
    const h = new InstrumentHost(), a = fake('a'), b = fake('b');
    h.setEngines([a, b]);
    h.setVolume(1);
    h.setBalance(0);
    expect(a.vol()).toBeCloseTo(Math.SQRT1_2);
    expect(b.vol()).toBeCloseTo(Math.SQRT1_2);
    h.setBalance(-1);
    expect(a.vol()).toBeCloseTo(1); expect(b.vol()).toBeCloseTo(0);
    h.noteOn(48);
    expect(a.on.has(48) && b.on.has(48)).toBe(true);
    h.setEngines([a]);
    expect(b.on.size).toBe(0);
    expect(a.vol()).toBeCloseTo(1);
    h.noteOff(48);
    expect(a.on.size).toBe(0);
    expect(balanceGains(1)[0]).toBeCloseTo(0);
  });

  it('bends every engine, hands the bend to an arriving one, and panics everything off', () => {
    const h = new InstrumentHost(), a = fake('a'), b = fake('b');
    h.setEngines([a]);
    h.pitchBend(1.5);
    expect(a.bendNow()).toBe(1.5);
    h.setEngines([a, b]);
    expect(b.bendNow()).toBe(1.5);
    h.noteOn(60); h.noteOn(62);
    h.panic();
    expect(a.on.size + b.on.size).toBe(0);
    expect(h.notes).toEqual([]);
  });
});

describe('MIDI mapping', () => {
  it('reads the pitch wheel: centre 0, full up +range, full down -range', () => {
    expect(bendSemis(0, 0x40)).toBe(0);
    expect(bendSemis(0x7f, 0x7f)).toBeCloseTo(2);
    expect(bendSemis(0, 0)).toBe(-2);
    expect(bendSemis(0x7f, 0x7f, 12)).toBeCloseTo(12);
    expect(mapMidi([0xe3, 0, 0x60])).toEqual({ kind: 'bend', semis: bendSemis(0, 0x60), channel: 3 });
  });

  it('keeps keys, velocity, the pedal and all-notes-off from the shared parser', () => {
    expect(mapMidi([0x90, 60, 100])).toEqual({ kind: 'on', note: 60, velocity: 100, channel: 0 });
    expect(mapMidi([0x90, 60, 0])).toMatchObject({ kind: 'off', note: 60 });
    expect(mapMidi([0x80, 61, 40])).toMatchObject({ kind: 'off', note: 61 });
    expect(mapMidi([0xb0, 64, 127])).toMatchObject({ kind: 'sustain', down: true });
    expect(mapMidi([0xb0, 123, 0])).toMatchObject({ kind: 'all-off' });
    expect(mapMidi([0xf8])).toBeNull();
  });
});

describe('preview phrase', () => {
  it('turns beats into seconds with offs before ons', () => {
    const ev = phraseEvents({ bpm: 120, notes: [{ at: 0, dur: 1, note: 60 }, { at: 1, dur: 1, note: 60 }] });
    expect(ev.map((e) => `${e.t} ${e.kind}`)).toEqual(['0 on', '0.5 off', '0.5 on', '1 off']);
    expect(phraseSeconds({ bpm: 120, notes: [{ at: 0, dur: 1, note: 60 }] })).toBe(0.5);
  });

  it('every registry phrase plays to the end with nothing left sounding', () => {
    for (const d of INSTRUMENTS) {
      const c = clock(), e = fake(d.id), p = new PhrasePlayer(c);
      let ended = false;
      p.play(e, d.phrase, () => { ended = true; });
      c.advance(phraseSeconds(d.phrase) * 1000 + 100);
      expect(ended).toBe(true);
      expect(e.on.size).toBe(0);
    }
  });

  it('stopping mid-phrase releases what sounds and starts nothing more', () => {
    const c = clock(), e = fake('x'), p = new PhrasePlayer(c);
    p.play(e, INSTRUMENTS[1]!.phrase);
    c.advance(100);
    expect(e.on.size).toBe(3);
    p.stop();
    expect(e.on.size).toBe(0);
    const n = e.log.length;
    c.advance(10_000);
    expect(e.log.length).toBe(n);
    expect(p.playing).toBe(false);
  });
});

describe('saved settings', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };
  it('round-trips the engine, presets, layer and octaves', () => {
    const s = mem();
    savePrefs({ ...defaultPrefs(), engine: 'vox', layer: 'wavetable', balance: -0.4, presets: { vox: 'choir_pad_dark_ooh' }, octaves: { vox: 3 } }, s);
    const p = loadPrefs(s);
    expect(p).toMatchObject({ engine: 'vox', layer: 'wavetable', balance: -0.4, presets: { vox: 'choir_pad_dark_ooh' }, octaves: { vox: 3 } });
  });
  it('falls back on anything unknown or broken', () => {
    const s = mem();
    s.setItem(PREFS_KEY, JSON.stringify({ engine: 'gone', layer: 'gone', volume: 7, presets: { gone: 'x', vox: 3 }, octaves: { vox: 99 } }));
    expect(loadPrefs(s)).toEqual({ ...defaultPrefs(), volume: 1 });
    s.setItem(PREFS_KEY, '{not json');
    expect(loadPrefs(s)).toEqual(defaultPrefs());
    s.setItem(PREFS_KEY, JSON.stringify({ engine: 'vox', layer: 'vox' }));
    expect(loadPrefs(s).layer).toBe('');
  });
});

describe('Keys route', () => {
  it('counts overlapping copies of a note and releases on the last', () => {
    const c = clock(), r = new EngineRoute(c), e = fake('e');
    r.set(e);
    r.schedule(60, 0, 1, 0.8);
    r.schedule(60, 0.5, 1, 0.8);
    c.advance(600);
    expect(r.open).toEqual([60]);
    c.advance(500);
    expect(e.on.has(60)).toBe(true);
    c.advance(600);
    expect(e.on.size).toBe(0);
    expect(r.open).toEqual([]);
  });
  it('switching engines releases held and pending notes on the old one', () => {
    const c = clock(), r = new EngineRoute(c), a = fake('a'), b = fake('b');
    r.set(a);
    r.noteOn(60, 0.8);
    r.schedule(64, 0.2, 1, 0.8);
    r.set(b);
    expect(a.on.size).toBe(0);
    c.advance(5000);
    expect(a.on.size).toBe(0);
    expect(b.on.size).toBe(0);
  });
});

describe('pipip on the keys', () => {
  const core = (preset?: string) => {
    const k = new ChipKeysCore(4);
    k.values = { ...defaults(CHIP_PARAMS), ...(CHIP_PRESETS.find((p) => p.name === preset)?.values ?? {}) };
    return k;
  };
  it('sounds a key at its pitch on the chip volume steps, then frees the channel after release', () => {
    const k = core('Square Lead');
    k.noteOn(69, 1, 0);
    const t = k.tick(0.1);
    expect(t[0]!.f).toBeCloseTo(440, 3);
    expect(t[0]!.trig).toBe(true);
    expect(t[0]!.duty).toBe(0.25);
    expect(Math.round(t[0]!.v * 15)).toBeCloseTo(t[0]!.v * 15, 6);
    expect(k.tick(0.2)[0]!.trig).toBe(false);
    k.noteOff(69, 0.3);
    k.tick(0.3 + 2);
    expect(k.active).toBe(0);
    expect(k.tick(3).every((c) => c.v === 0)).toBe(true);
  });
  it('arpeggiates a held key per tick and bends it', () => {
    const k = core('Arp Chords');
    k.noteOn(60, 1, 0);
    const steps = [0, 1, 2].map((i) => Math.round(12 * Math.log2(k.tick(i * TICK + 0.001)[0]!.f / 261.6255653)));
    expect(steps).toEqual([0, 4, 7]);
    k.bend = 2;
    expect(k.tick(3 * TICK + 0.001)[0]!.f).toBeCloseTo(261.6255653 * 2 ** (2 / 12), 2);
  });
  it('uses the chip and crush controls for output, and every preset is in range', () => {
    const k = core('Wave Bass');
    expect(k.output()).toEqual({ bits: 8, rate: 0 });
    k.values['crush.bits'] = 4; k.values['crush.rate'] = 3;
    expect(k.output()).toEqual({ bits: 4, rate: 11025 });
    for (const p of CHIP_PRESETS) for (const [id, v] of Object.entries(p.values)) {
      const s = CHIP_PARAMS.find((x) => x.id === id)!;
      expect(s).toBeDefined();
      expect(v).toBeGreaterThanOrEqual(s.min); expect(v).toBeLessThanOrEqual(s.max);
    }
  });
});

describe('pitch wheel group', () => {
  it('moves every following voice and forgets stopped ones', () => {
    const g = new BendGroup();
    const got: number[] = [];
    const stop = g.follow((s) => got.push(s));
    g.set(30, 0);
    expect(got).toEqual([24]);
    stop();
    g.set(1, 0);
    expect(got).toEqual([24]);
    expect(g.size).toBe(0);
    expect(g.semis).toBe(1);
  });
});

describe('pad section prefs', () => {
  it('defaults: below, folded, C1 (36), keys off; a saved choice comes back and bad values fall back', async () => {
    const { defaultPads, loadPrefs, savePrefs, PREFS_KEY } = await import('./prefs');
    expect(defaultPads()).toEqual({ position: 'below', collapsed: true, base: 36, keys: false });
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const p = loadPrefs(store);
    savePrefs({ ...p, pads: { position: 'right', collapsed: false, base: 48, keys: true } }, store);
    expect(loadPrefs(store).pads).toEqual({ position: 'right', collapsed: false, base: 48, keys: true });
    mem.set(PREFS_KEY, JSON.stringify({ pads: { position: 'left', collapsed: 'yes', base: 3, keys: 1 } }));
    expect(loadPrefs(store).pads).toEqual(defaultPads());
  });

  it('pads from C1 on tumut hit the kit: all 16 play a voice', async () => {
    const { padNotes } = await import('maia-ui');
    const { gmVoice } = await import('../synths/drums/gm');
    const notes = padNotes(4, 4, 36);
    expect(notes.every((n) => gmVoice(n))).toBe(true);
    expect(gmVoice(36)).toBe('kick');
  });
});
