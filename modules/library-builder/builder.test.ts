// bilib tests: planning is deterministic by seed, the tagging maths measure what they should, the pack's layout and
// zip are right, and nothing third-party (engines, polop's excluded models, never-distribute paths) can get in.
// CPU: the Mac is busy, so renders here are tiny synthetic buffers; the real engines are checked in the browser.
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { KITS } from '../synths/drums/kits';
import { PRESETS as MACRO_PRESETS } from '../synths/macro-osc/params';
import { MODELS } from '../synths/macro-osc/processor.js';
import { PRESETS as TEXTURE_PRESETS } from '../synths/texture/params';
import { CHIP_VOICES } from '../generate/voices/catalog';
import { centroid, lufs, measure, onsets, pitch, sortItems, tagsFrom } from './measure';
import { checkNames } from './names';
import { blocked, crc32, makeKit, packFiles, parseNeverDistribute, zip } from './pack';
import { EXCLUDED_POLOP_MODELS, GENRES, OWN_ENGINES, POLOP_OK, chord, degree, planLibrary, sizeTotal, specId, variations, voicesFor } from './plan';
import { build, foldLoop, loopFrames, nobonFx } from './post';
import type { BuildOptions, BuiltItem, ItemSpec } from './types';

const SR = 48000;
const sine = (hz: number, s: number, amp = 0.5, fs = SR) => { const x = new Float32Array(Math.round(s * fs)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / fs); return x; };
const st = (x: Float32Array) => ({ left: x, right: x.slice(), sampleRate: SR });
const OPTS: BuildOptions = { genres: ['techno', 'liquid-dnb'], root: 9, scale: 'minor', tempo: [120, 140], size: 'small', seed: 1234 };
const STYLES = ['future_bass_bright_chops', 'choir_pad_dark_ooh', 'liquid_dnb_airy_ooh', 'liquid_dnb_rolling_na', 'house_deep_vowel_loop', 'robot_vocoder_chords', 'ambient_slow_vowel_bloom', 'lofi_soft_mm_hum'];

describe('plan: deterministic by seed', () => {
  test('same options and seed give the same specs; another seed differs', () => {
    const a = planLibrary(OPTS, STYLES), b = planLibrary(OPTS, STYLES), c = planLibrary({ ...OPTS, seed: 99 }, STYLES);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.map((s) => s.id)).not.toEqual(c.map((s) => s.id));
    expect(a.length).toBe(sizeTotal('small', 2));
  });
  test('ids are unique and come from the recipe', () => {
    const a = planLibrary({ ...OPTS, size: 'medium' }, STYLES);
    expect(new Set(a.map((s) => s.id)).size).toBe(a.length);
    for (const s of a.slice(0, 20)) expect(specId(s)).toBe(s.id);
  });
  test('loops are bar-exact at a tempo inside the range', () => {
    for (const s of planLibrary(OPTS, STYLES).filter((x) => x.finish === 'loop')) {
      expect(s.tempo! >= 120 && s.tempo! <= 140).toBe(true);
      expect(s.seconds).toBeCloseTo((s.bars! * 240) / s.tempo!, 9);
      for (const n of s.notes) expect(n.t).toBeLessThan(s.seconds);
    }
  });
  test('pitched items sit in the key', () => {
    const scale = [0, 2, 3, 5, 7, 8, 10].map((x) => (x + 9) % 12);
    for (const s of planLibrary(OPTS, STYLES).filter((x) => ['bass', 'lead', 'stab', 'loop'].includes(x.category)))
      for (const n of s.notes) expect(scale).toContain(n.note % 12);
    expect(degree(57, 'minor', 7)).toBe(69);
    expect(chord(57, 'minor', 0)).toEqual([57, 60, 64]);
  });
  test('variations: new seeds, same engine and preset, parent recorded, deterministic', () => {
    const s = planLibrary(OPTS, STYLES).find((x) => x.category === 'drum-loop')!;
    const v1 = variations(s, 3), v2 = variations(s, 3);
    expect(JSON.stringify(v1)).toBe(JSON.stringify(v2));
    expect(new Set(v1.map((v) => v.seed)).size).toBe(3);
    for (const v of v1) { expect(v.parent).toBe(s.id); expect(v.engine).toBe(s.engine); expect(v.id).not.toBe(s.id); }
  });
});

describe('no third-party content', () => {
  const all = GENRES.flatMap((g) => planLibrary({ ...OPTS, genres: [g.id], size: 'large' }, STYLES));
  test('only ozo engines, never the sampler or granular (they play other sounds)', () => {
    for (const s of all) { expect(OWN_ENGINES[s.engine]).toBeDefined(); expect(['sampler', 'granular', 'vocoder']).not.toContain(s.engine); }
  });
  test('every preset named exists in its engine', () => {
    const fromParams = (f: string) => [...readFileSync(resolve(import.meta.dir, `../synths/${f}/params.ts`), 'utf8').matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
    const known: Record<string, string[]> = {
      drums: KITS.map((k) => k.name), texture: TEXTURE_PRESETS.map((p) => p.name), chip: CHIP_VOICES.map((p) => p.name), 'macro-osc': MACRO_PRESETS.map((p) => p.name),
      'three-osc': fromParams('three-osc'), wavetable: fromParams('wavetable'), fm: fromParams('fm'), additive: fromParams('additive'), physical: fromParams('physical'), sub37: fromParams('sub37'), resonator: fromParams('resonator'),
      vox: STYLES,
    };
    for (const s of all) expect(known[s.engine], `${s.engine}`).toContain(s.preset);
  });
  test("polop: no six-op FM (DX7-derived) or Speech model in any generated item", () => {
    for (const name of POLOP_OK) {
      const p = MACRO_PRESETS.find((x) => x.name === name)!;
      expect(EXCLUDED_POLOP_MODELS).not.toContain(MODELS[p.values.model ?? 8] as never);
    }
    for (const s of all.filter((x) => x.engine === 'macro-osc')) expect(POLOP_OK as readonly string[]).toContain(s.preset);
  });
  test('no robot vocoder styles stand in for robor', () => {
    for (const s of all.filter((x) => x.engine === 'vox')) expect(s.preset.startsWith('robot_')).toBe(false);
  });
  test('every genre plans every category', () => {
    for (const g of GENRES) for (const role of ['bass', 'lead', 'stab', 'texture'] as const) expect(voicesFor(g, role).length).toBeGreaterThan(0);
  });
  test('never-distribute globs block paths, and a pack never matches them', () => {
    const globs = parseNeverDistribute('**/Maker - *.adg  # x\n~/Splice/**  # y\n');
    expect(blocked('Racks/Maker - Growl.adg', globs)).toBe(true);
    expect(blocked('Splice/sounds/kick.wav', globs)).toBe(true);
    expect(blocked('ozo starter/Drums/One-shots/techno kick abc.wav', globs)).toBe(false);
  });
});

describe('tagging maths', () => {
  test('LUFS: a full-scale 997 Hz sine in both channels is about 0 LUFS; -20 dB is -20', () => {
    expect(lufs(st(sine(997, 1, 1)))).toBeCloseTo(0, 0);
    expect(lufs(st(sine(997, 1, 0.1)))).toBeCloseTo(-20, 0);
    expect(lufs(st(new Float32Array(SR)))).toBe(-70);
  });
  test('pitch finds the fundamental and gives up on noise', () => {
    expect(pitch(sine(110, 0.5), SR).hz!).toBeCloseTo(110, 0);
    expect(pitch(sine(440, 0.5), SR).hz!).toBeCloseTo(440, 0);
    let a = 1; const noise = new Float32Array(SR / 2).map(() => { a = (a * 16807) % 2147483647; return a / 2147483647 - 0.5; });
    expect(pitch(noise, SR).hz).toBeNull();
  });
  test('brightness: centroid near the tone, higher for a higher tone', () => {
    const lo = centroid(sine(200, 0.5), SR), hi = centroid(sine(5000, 0.5), SR);
    expect(Math.abs(hi - 5000)).toBeLessThan(400);
    expect(hi).toBeGreaterThan(lo * 5);
  });
  test('onsets: four clicks are four onsets', () => {
    const x = new Float32Array(SR * 2);
    for (const t of [0.1, 0.6, 1.1, 1.6]) for (let i = 0; i < 2400; i++) x[Math.round(t * SR) + i] = 0.8 * Math.exp(-i / 300) * Math.sin(i * 0.3);
    expect(onsets(x, SR)).toBe(4);
  });
  test('tags follow the numbers, and the sort puts low pitches first', () => {
    const sub = measure(st(sine(50, 1, 0.8))), bright = measure(st(sine(6000, 0.3, 0.2)));
    expect(tagsFrom(sub)).toEqual(expect.arrayContaining(['tonal', 'sub', 'dark', 'note-G']));
    expect(tagsFrom(bright)).toEqual(expect.arrayContaining(['bright', 'short']));
    const mk = (m: typeof sub) => ({ spec: { category: 'bass' as const }, measure: m });
    expect(sortItems([mk(bright), mk(sub)])[0]!.measure).toBe(sub);
  });
});

describe('finishing', () => {
  test('loops fold to exact bars, tail onto the start', () => {
    const n = loopFrames(2, 120, SR);
    expect(n).toBe(SR * 4);
    const x = new Float32Array(n + 10); x[n + 3] = 0.5;
    const f = foldLoop(st(x), n);
    expect(f.left.length).toBe(n); expect(f.left[3]).toBeCloseTo(0.5);
  });
  test('nobon riser over kerek is deterministic and swells', () => {
    let a = 7; const noise = new Float32Array(SR).map(() => { a = (a * 16807) % 2147483647; return (a / 2147483647 - 0.5) * 0.5; });
    const r1 = nobonFx(st(noise), 'riser', 120), r2 = nobonFx(st(noise), 'riser', 120);
    expect(r1.left).toEqual(r2.left);
    const e = (x: Float32Array, s: number, t: number) => x.slice(s, t).reduce((p, v) => p + v * v, 0);
    expect(e(r1.left, SR - 4800, SR)).toBeGreaterThan(e(r1.left, 0, 4800));
  });
  test('build: same raw audio and spec give the same WAV hash; sidecar carries the recipe and no sources', async () => {
    const spec = planLibrary(OPTS, STYLES).find((s) => s.category === 'bass')!;
    const raw = st(sine(110, 1, 0.3));
    const a = await build(raw, spec, '2026-12-06T00:00:00Z'), b = await build(raw, spec, '2026-12-07T00:00:00Z');
    expect(a.hash).toBe(b.hash);
    expect(a.sidecar.provenance.sources).toEqual([]);
    expect(a.sidecar.provenance.spec).toEqual(spec);
    expect(a.sidecar.seed).toBe(spec.seed);
    expect(a.mid).not.toBeNull();
    expect(a.measure.peakDb).toBeCloseTo(-1, 0);
  });
});

describe('pack export', () => {
  const items = async (): Promise<BuiltItem[]> => {
    const all = planLibrary({ ...OPTS, genres: ['techno'] }, STYLES);
    const specs = [...all.filter((s) => s.category === 'drum-hit').slice(0, 3), ...all.filter((s) => s.category === 'bass').slice(0, 1), ...all.filter((s) => s.category === 'drum-loop').slice(0, 1)];
    return Promise.all(specs.map((s: ItemSpec, i) => build(st(sine(80 + i * 40, 0.3, 0.3)), s, '2026-12-06T00:00:00Z')));
  };
  const meta = { title: 'ozo starter techno A minor', key: 'A minor', genres: ['techno'], tempo: [120, 140] as [number, number], seed: 1234, size: 'small', createdAt: '2026-12-06T00:00:00Z' };
  test('layout: category folders, wav+json per item, mid where played, readme, licence, manifest, kits', async () => {
    const b = await items();
    const kit = makeKit('techno kit', b.filter((x) => x.spec.category === 'drum-hit'));
    const files = packFiles(b, [kit], meta);
    const paths = files.map((f) => f.path);
    expect(paths.every((p) => p.startsWith('ozo starter techno A minor/'))).toBe(true);
    expect(paths).toContain('ozo starter techno A minor/README.md');
    expect(paths).toContain('ozo starter techno A minor/LICENCE.txt');
    expect(paths).toContain('ozo starter techno A minor/manifest.json');
    expect(paths.filter((p) => p.endsWith('.wav')).length).toBe(b.length);
    expect(paths.filter((p) => p.endsWith('.json') && !p.endsWith('manifest.json') && !p.endsWith('kit.json')).length).toBe(b.length);
    expect(paths.some((p) => p.includes('/Drums/One-shots/'))).toBe(true);
    expect(paths.some((p) => p.includes('/Drums/Loops/') && p.endsWith('.mid'))).toBe(true);
    expect(paths.some((p) => p.endsWith('/Kits/techno kit/kit.json'))).toBe(true);
    expect(kit.slots.map((s) => s.note)).toEqual([...new Set(kit.slots.map((s) => s.note))]);
    const lic = new TextDecoder().decode(files.find((f) => f.path.endsWith('LICENCE.txt'))!.bytes);
    expect(lic).toContain('royalty free');
  });
  test('zip: same pack zips to the same bytes, and unzip reads it back intact', async () => {
    const files = packFiles(await items(), [], meta);
    const z1 = zip(files), z2 = zip(files);
    expect(crc32(z1)).toBe(crc32(z2));
    const dir = mkdtempSync(join(tmpdir(), 'bilib-'));
    try {
      writeFileSync(join(dir, 'p.zip'), z1);
      const r = Bun.spawnSync(['unzip', '-tq', join(dir, 'p.zip')]);
      expect(r.exitCode).toBe(0);
      const l = Bun.spawnSync(['unzip', '-Z1', join(dir, 'p.zip')]).stdout.toString().trim().split('\n');
      expect(l).toEqual(files.map((f) => f.path));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('model names are checked', () => {
  test('keeps short plain names for known ids; drops brands, numbers, repeats and unknown ids', () => {
    const raw = '<think>x</think> {"names": {"a": "Dusty Night Thump", "b": "roland snare hit", "c": "dusty night thump", "d": "one", "z": "ghost id name"}}';
    expect(checkNames(raw, ['a', 'b', 'c', 'd'])).toEqual({ a: 'dusty night thump' });
    expect(checkNames('not json', ['a'])).toEqual({});
  });
});
