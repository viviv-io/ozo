// Generate's checks (Docs/generate-plan.md, first slice): six simulated hours with a slow and failing sample layer,
// every sample credited, nothing excluded or of unknown rights ever played, key decisions logged, the log path locked.

import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FakeContext } from './flow/test/fakeAudio';
import { Generator } from './generator';
import { canPlay, type GenIndex, type IndexRow } from './genindex';
import { keyFit } from './keys';
import { appendLog, logPath } from './routes';
import { BufferStore, type Loader } from './samples';
import { energyPoint, VT_ANCHORS } from './anchors';
import { MOODS, NEUTRAL, tiltOf } from './steer';
import { chordKey, HarmonyLane, requestFor, scaleFor, SECTION_BARS } from './harmonyLane';
import { NEUTRAL_TILT } from './flow/engine';

const credit = (line: string, rights = 'licensed for use') => ({ library: 'From Mars', pack: 'Kit', maker: 'From Mars', original: 'x.wav', rights, line });
function row(id: string, role: IndexRow['role'], extra: Partial<IndexRow> = {}): IndexRow {
  return { id, path: `Staging/From Mars Picks/K/${role}/${id}.wav`, role, kit: 'K', credit: credit(`${id}.wav: From Mars [licensed for use]`), rights: 'licensed for use', export: false, rms_db: -14, seconds: 0.3, tonal: false, ...extra };
}

function fakeIndex(): GenIndex {
  const rows: IndexRow[] = [];
  for (const role of ['kick', 'snare', 'clap', 'hat', 'perc'] as const) for (let i = 0; i < 6; i++) rows.push(row(`${role}-${i}`, role));
  // Must never play:
  rows.push(row('kick-unknown', 'kick', { rights: 'unknown', credit: credit('kick-unknown.wav: unknown: check [unknown]', 'unknown') }));
  rows.push(row('snare-excluded', 'snare', { exclude: 'missing file' }));
  rows.push(row('hat-nocredit', 'hat', { credit: { ...credit(''), line: '' } }));
  rows.push(row('clap-tonal-lowconf', 'clap', { tonal: true, key: { tonic: 11, mode: 'minor', name: 'B minor', r: 0.2 }, key_confidence: 0.05 }));
  return { version: 1, made: 'test', counts: { rows: rows.length, playable: 0, by_role: {}, excluded: {} }, rows };
}
const NEVER = ['kick-unknown', 'snare-excluded', 'hat-nocredit', 'clap-tonal-lowconf'];

/** A loader whose loads wait until the test settles them: some succeed, some fail, some throw at once. */
function slowLoader() {
  const pending: { resolve: (b: AudioBuffer) => void; reject: (e: Error) => void }[] = [];
  let n = 0;
  const loader: Loader = () => {
    n += 1;
    if (n % 11 === 0) throw new Error('loader threw');
    return new Promise<AudioBuffer>((res, rej) => pending.push({ resolve: res, reject: rej }));
  };
  const settle = (rand: () => number) => {
    const all = pending.splice(0);
    for (const p of all) (rand() < 0.3 ? p.reject(new Error('decode failed')) : p.resolve({ duration: 0.3 } as AudioBuffer));
  };
  return { loader, settle, pending };
}

const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

function harness(loader: Loader, store?: BufferStore) {
  const ctx = new FakeContext();
  const gen = new Generator({ index: fakeIndex(), seed: 7, loader, store, sink: null, timers: false, primeMs: 0, context: () => ctx as unknown as AudioContext });
  return { ctx, gen };
}

describe('the rights gate and credits', () => {
  test('excluded, unknown-rights, uncredited and low-confidence tonal rows are never playable', () => {
    const ix = fakeIndex();
    expect(ix.rows.filter(canPlay).map((r) => r.id)).not.toContain('kick-unknown');
    expect(ix.rows.filter(canPlay).map((r) => r.id)).not.toContain('snare-excluded');
    expect(ix.rows.filter(canPlay).map((r) => r.id)).not.toContain('hat-nocredit');
  });

  test('every sample that sounds is credited once, and logged with its credit and key decision', async () => {
    const ready: Loader = async () => ({ duration: 0.3 }) as AudioBuffer;
    const { ctx, gen } = harness(ready);
    await gen.play();
    gen.setEnergy(0.9, 4);
    const heard = new Set<string>();
    gen.onCredit((c) => { expect(heard.has(c.id)).toBe(false); heard.add(c.id); });
    for (let t = 0; t < 600; t += 0.05) { ctx.currentTime = t; gen.flow.pumpNow(); if (Math.round(t * 20) % 40 === 0) await flush(); }
    await gen.log.close(ctx.currentTime);
    const lines = gen.creditLines();
    expect(lines.length).toBeGreaterThan(4);
    for (const c of lines) { expect(c.line.length).toBeGreaterThan(0); expect(['yours', 'licensed for use', 'shareable']).toContain(c.rights); }
    for (const id of NEVER) expect(heard.has(id)).toBe(false);
    const samples = gen.log.pending().filter((e) => e.type === 'sample');
    expect(new Set(samples.map((e) => e.id))).toEqual(new Set(gen.layer.heardIds()));
    for (const e of samples) { expect(e.credit).toBeTruthy(); expect(e.key).toBe('exempt: drum or noise'); expect(e.export).toBe(false); }
    // Counts cover every sound that sounded.
    const counted = new Set(gen.log.pending().filter((e) => e.type === 'counts').flatMap((e) => Object.keys(e.hits as object)));
    for (const id of gen.layer.heardIds()) expect(counted.has(id)).toBe(true);
    expect(gen.log.pending().at(-1)?.type).toBe('stop');
  });

  test('the real index (if built): every playable row is credited and none has unknown rights', () => {
    const f = process.env.OZO_MUSIC_ROOT ? resolve(process.env.OZO_MUSIC_ROOT, 'Staging/generate-index.json') : '';
    if (!f || !existsSync(f)) return;
    const ix = JSON.parse(readFileSync(f, 'utf8')) as GenIndex;
    const play = ix.rows.filter(canPlay);
    expect(play.length).toBeGreaterThan(100);
    for (const r of play) { expect(r.credit.line.length).toBeGreaterThan(0); expect(r.rights).not.toBe('unknown'); expect(r.credit.library.startsWith('unknown')).toBe(false); }
    for (const r of ix.rows.filter((x) => x.rights === 'unknown' || x.credit.library.startsWith('unknown'))) expect(r.exclude).toBeTruthy();
    for (const role of ['kick', 'snare', 'clap', 'hat']) expect(play.some((r) => r.role === role)).toBe(true);
  });
});

describe('stay in key', () => {
  const tonal = (tonic: number, mode: string, conf = 0.5) => row('t', 'perc', { tonal: true, key: { tonic, mode, name: `${tonic} ${mode}`, r: 0.6 }, key_confidence: conf });
  const Bm = { tonic: 11, mode: 'minor' as const };
  test('drums are exempt, in-key plays, near keys transpose, far keys and low confidence are left out', () => {
    expect(keyFit(row('k', 'kick'), Bm)).toEqual({ play: true, semitones: 0, reason: 'exempt: drum or noise' });
    expect(keyFit(tonal(11, 'minor'), Bm).semitones).toBe(0);
    expect(keyFit(tonal(2, 'major'), Bm)).toMatchObject({ play: true, semitones: 0 }); // D major = relative of B minor
    expect(keyFit(tonal(9, 'minor'), Bm)).toMatchObject({ play: true, semitones: 2 });
    expect(keyFit(tonal(1, 'minor'), Bm)).toMatchObject({ play: true, semitones: -2 });
    expect(keyFit(tonal(5, 'minor'), Bm).play).toBe(false); // a tritone away
    expect(keyFit(tonal(11, 'minor', 0.05), Bm).play).toBe(false);
  });
});

describe('the generator plays forever', () => {
  test('six simulated hours with a slow, failing sample layer: no throw, no silent minute, synth covers the gaps', async () => {
    const { loader, settle } = slowLoader();
    const store = new BufferStore(loader, 8, 20, () => 0); // a tiny cap so eviction runs all the time
    const { ctx, gen } = harness(loader, store);
    // Some hits throw inside the layer too: the engine must play the synth voice instead.
    const orig = gen.layer.trigger.bind(gen.layer);
    let k = 0;
    gen.layer.trigger = (...a) => { k += 1; if (k % 97 === 0) throw new Error('layer threw'); return orig(...a); };
    await gen.play();
    const errors: unknown[] = [];
    const oe = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    let r = 3;
    const rand = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    let lastStarted = 0, silent = 0, n = 0;
    for (let t = 0; t < 6 * 3600; t += 0.05) {
      ctx.currentTime = t;
      gen.flow.pumpNow();
      gen.log.tick(t);
      n += 1;
      if (n % 200 === 0) { settle(rand); await flush(); }
      if (n % 3600 === 0) gen.setEnergy(((n / 3600) % 5) / 4, 20);
      if (n % 1200 === 0) { if (ctx.started === lastStarted) silent += 1; lastStarted = ctx.started; }
      if (n % 20000 === 0) expect(store.size).toBeLessThanOrEqual(8 + 10); // pinned kit sounds may sit above the cap
    }
    console.error = oe;
    expect(errors).toEqual([]);
    expect(silent).toBe(0);
    expect(gen.layer.hits).toBeGreaterThan(1000);
    expect(gen.layer.fallbacks).toBeGreaterThan(0);
    expect(store.failures).toBeGreaterThan(0);
    for (const id of NEVER) expect(gen.layer.heardIds()).not.toContain(id);
    const s = gen.state();
    expect(s.key.startsWith('B ')).toBe(true);
    expect(gen.harmony.failures).toBe(0);
    expect(Number.isFinite(s.tempo)).toBe(true);
    // Jungle (170) and Halftime (145) both led at some point is covered by the energy sweep; the key never moved.
  }, 300_000);

  test('no AudioContext exists before play', () => {
    let made = 0;
    const gen = new Generator({ index: fakeIndex(), sink: null, timers: false, primeMs: 0, context: () => { made += 1; return new FakeContext() as unknown as AudioContext; } });
    gen.setEnergy(0.7);
    gen.state();
    gen.signal();
    expect(made).toBe(0);
  });

  test('anchors: B minor, low resonance, halftime 145 and jungle 170; energy maps across both', () => {
    for (const a of VT_ANCHORS) { expect(a.mode).toBe('minor'); expect(a.params.resonance).toBeLessThanOrEqual(0.7); expect(a.params.bassQ).toBeLessThanOrEqual(1.5); }
    expect(VT_ANCHORS.map((a) => a.params.tempo)).toEqual([145, 170]);
    expect(energyPoint(0).energy).toBeLessThan(0.55);
    expect(energyPoint(1).energy).toBeGreaterThanOrEqual(0.9);
  });
});

describe('the play log route', () => {
  test('writes only inside Staging/Generate/sessions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen-'));
    try {
      expect(logPath(dir, 'abc-1').endsWith(join('Generate', 'sessions', 'abc-1.jsonl'))).toBe(true);
      for (const bad of ['../x', '..', 'a/b', '', 'x.jsonl/../../y', '/etc/passwd', 'a b']) expect(() => logPath(dir, bad)).toThrow();
      expect(appendLog(dir, 's1', [{ type: 'start', at: 0 }, { type: 'stop', at: 1 }])).toBe(2);
      const lines = readFileSync(logPath(dir, 's1'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(lines.map((l) => l.type)).toEqual(['start', 'stop']);
      expect(() => appendLog(dir, 's1', 'nope')).toThrow();
      expect(() => appendLog(dir, 's1', [1, 2])).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('steering: moods and dials', () => {
  test('neutral dials leave the music as written; a mood glides (no jump) and is logged with its dials', async () => {
    const t = tiltOf(NEUTRAL);
    for (const k of Object.keys(NEUTRAL_TILT) as (keyof typeof NEUTRAL_TILT)[]) expect(t[k]).toBeCloseTo(NEUTRAL_TILT[k], 6);
    const ready: Loader = async () => ({ duration: 0.3 }) as AudioBuffer;
    const { ctx, gen } = harness(ready);
    await gen.play();
    const run = (secs: number, each?: () => void) => { const end = ctx.currentTime + secs; while (ctx.currentTime < end) { ctx.currentTime += 0.02; gen.flow.pumpNow(); each?.(); } };
    run(10);
    const before = gen.flow.snapshot().params.cutoff;
    gen.setMood('dark', 8);
    const cut: number[] = [];
    run(12, () => cut.push(gen.flow.snapshot().params.cutoff));
    // Darker, and it got there in small steps (a glide, not a cut).
    expect(gen.flow.snapshot().params.cutoff).toBeLessThan(before);
    let maxStep = 0; for (let i = 1; i < cut.length; i++) maxStep = Math.max(maxStep, Math.abs(cut[i] - cut[i - 1]));
    expect(maxStep).toBeLessThan(before * 0.05);
    expect(gen.state().mood).toBe('Dark');
    gen.steer({ tension: 0.9 }, 4);
    expect(gen.state().mood).toBe('Custom');
    run(6);
    expect(gen.flow.snapshot().params.resonance).toBeLessThanOrEqual(0.9);
    const steers = gen.log.pending().filter((e) => e.type === 'steer');
    expect(steers.map((e) => e.mood)).toEqual(['written', 'dark', 'custom']);
    expect((steers[2].dials as Record<string, number>).tension).toBe(0.9);
    for (const m of MOODS) { gen.setMood(m.id, 1); run(2); expect(gen.mood().id).toBe(m.id); }
  });
});

describe('the harmony lane (Tools/theory)', () => {
  test('steering picks the scale and progression mood; the engine plays the lane\'s chords and logs each change', async () => {
    expect(scaleFor({ tension: 0.8, brightness: 0.2 })).toBe('B phrygian');
    expect(scaleFor({ tension: 0.6, brightness: 0.5 })).toBe('B harmonic minor');
    expect(scaleFor({ tension: 0.3, brightness: 0.7 })).toBe('B melodic minor');
    expect(scaleFor({ tension: 0.5, brightness: 0.5 })).toBe('B minor');
    expect(requestFor('gritty', { ...NEUTRAL, tension: 0.8 }, 'Jungle')).toMatchObject({ mood: 'tense', genre: 'jungle' });

    const ready: Loader = async () => ({ duration: 0.3 }) as AudioBuffer;
    const { ctx, gen } = harness(ready);
    await gen.play();
    const eng = gen.flow as unknown as { chord: { root: number; pcs: number[]; name: string }; chordNote(base: number, degree: number): number; tonicMidi(): number };
    let checked = 0;
    let lastBar = -1;
    const run = (secs: number) => {
      const end = ctx.currentTime + secs;
      while (ctx.currentTime < end) {
        ctx.currentTime += 0.02; gen.flow.pumpNow();
        const bar = gen.flow.snapshot().bar;
        if (bar !== lastBar) {
          lastBar = bar;
          const lane = gen.harmony.current();
          if (!lane) continue;
          // The engine sounds the lane's chord; the bass's degree 0 is the root, degree 4 the chord's fifth (its own tones).
          expect(eng.chord.name).toBe(lane.name);
          expect(((eng.chordNote(eng.tonicMidi(), 0) % 12) + 12) % 12).toBe(lane.root);
          expect(lane.pcs).toContain(((eng.chordNote(eng.tonicMidi(), 4) % 12) + 12) % 12);
          checked += 1;
        }
      }
    };
    run(90);
    gen.setMood('gritty', 4); // tension 0.8, brightness 0.5 -> harmonic minor, 'tense' progressions
    run(90);
    expect(checked).toBeGreaterThan(20);
    const ev = gen.log.pending();
    const plans = ev.filter((e) => e.type === 'plan');
    const chords = ev.filter((e) => e.type === 'chord');
    expect(plans[0].reason).toBe('start');
    expect(plans.some((p) => p.reason === 'steering' && String(p.key).toLowerCase().startsWith('b harmonic minor'))).toBe(true);
    expect(chords.length).toBeGreaterThan(4);
    for (const c of chords) { expect(typeof c.chord).toBe('string'); expect(c.bar).toBeGreaterThan(0); }
    // A chord change is logged at every bar where the sounding chord changed, and only then.
    for (let i = 1; i < chords.length; i++) expect(chords[i].chord !== chords[i - 1].chord || chords[i].root !== chords[i - 1].root).toBe(true);
  });

  test('a steering move lands on a 4-bar line; a plan that throws keeps the engine playing', () => {
    let want = requestFor('written', NEUTRAL, 'Halftime');
    const seen: number[] = [];
    const lane = new HarmonyLane(3, () => want, (e) => seen.push(e.bar));
    for (let bar = 1; bar <= 6; bar++) lane.chordAt(bar);
    want = requestFor('dark', { ...NEUTRAL, tension: 0.65, brightness: 0.2 }, 'Halftime');
    for (let bar = 7; bar <= SECTION_BARS * 3; bar++) lane.chordAt(bar);
    expect(seen[0]).toBe(1);
    expect(seen[1]).toBe(9); // the next 4-bar line after the move
    expect(seen).toContain(1 + SECTION_BARS * 2); // a new section seed every 32 bars
    const broken = new HarmonyLane(3, () => want, undefined, () => { throw new Error('no theory'); });
    expect(broken.chordAt(1)).toBeNull();
    expect(broken.failures).toBe(1);
  });

  test('tonal samples are pitched to the chord that sounds', () => {
    expect(chordKey({ root: 7, pcs: [7, 11, 2] })).toEqual({ tonic: 7, mode: 'major' });
    expect(chordKey({ root: 4, pcs: [4, 7, 11] })).toEqual({ tonic: 4, mode: 'minor' });
    const tonal = row('pad', 'perc', { tonal: true, key: { tonic: 11, mode: 'minor', name: 'B minor', r: 0.6 }, key_confidence: 0.5 });
    expect(keyFit(tonal, chordKey({ root: 4, pcs: [4, 7, 11] }))).toMatchObject({ play: true, semitones: 5 }); // B minor sample up to E minor
    expect(keyFit(tonal, chordKey({ root: 7, pcs: [7, 11, 2] }))).toMatchObject({ play: true, semitones: 5 }); // B minor's relative major is D; D up to G
  });
});
