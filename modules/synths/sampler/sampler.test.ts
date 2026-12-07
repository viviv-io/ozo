import { describe, expect, it } from 'bun:test';
import { fit } from '../engine/types';
import { autoMap, buildMips, chooseRoot, detectPitch, detectSlices, findZone, noteFromName, playbackRate, sliceBounds, tonicFromKey, velocityPair } from './dsp';
import { SamplerEngine } from './engine';
import { type SourceRow, listable, search, stagedIn, validateKit } from './kit';
import { PARAMS, PRESETS } from './params';
import { SamplerCore } from './processor.js';

const SR = 44100;
const sine = (hz: number, seconds: number, rate = SR, amp = 0.8) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));

/** Renders a stored sample through the worklet core, block by block like the audio thread. */
function render(id: string, points: Partial<{ start: number; end: number; loop: boolean; loopStart: number; loopEnd: number; xfade: number }>, rate: number, frames: number): Float32Array {
  const core = new SamplerCore(SR);
  core.begin({ id, start: 0, end: 1e12, loop: false, loopStart: 0, loopEnd: 0, xfade: 0, ...points });
  const out = new Float32Array(frames);
  for (let at = 0; at < frames; at += 128) {
    const block = new Float32Array(Math.min(128, frames - at));
    core.render([block], rate);
    out.set(block, at);
  }
  return out;
}

/** Frequency from upward zero crossings, interpolated between samples. */
function measureHz(x: Float32Array, rate = SR): number {
  const cross: number[] = [];
  for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 && x[i]! >= 0) cross.push(i - 1 + x[i - 1]! / (x[i - 1]! - x[i]!));
  return ((cross.length - 1) / (cross[cross.length - 1]! - cross[0]!)) * rate;
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

describe('sampler params', () => {
  it('has valid params and presets in range', () => {
    const ids = new Set(PARAMS.map((p) => p.id));
    expect(ids.size).toBe(PARAMS.length);
    for (const p of PARAMS) { expect(p.default).toBe(fit(p, p.default)); if (p.options) expect(p.max).toBe(p.options.length - 1); }
    for (const pr of PRESETS) for (const [k, v] of Object.entries(pr.values)) { const s = PARAMS.find((p) => p.id === k)!; expect(s).toBeDefined(); expect(fit(s, v)).toBe(v); }
    const semis = PARAMS.find((p) => p.id === 'pitch.semis')!;
    expect([semis.min, semis.max]).toEqual([-24, 24]);
  });
});

describe('zone mapping', () => {
  const zones = autoMap([{ sound: 'vt-bss-0002', root: 48 }, { sound: 'vt-bss-0001', root: 36 }, { sound: 'vt-bss-0003', root: 60 }]);
  it('spreads sounds by root, halfway to each neighbour, covering every key once', () => {
    expect(zones.map((z) => [z.sound, z.lo, z.hi])).toEqual([['vt-bss-0001', 0, 42], ['vt-bss-0002', 43, 54], ['vt-bss-0003', 55, 127]]);
    for (let n = 0; n < 128; n++) expect(zones.filter((z) => n >= z.lo && n <= z.hi)).toHaveLength(1);
  });
  it('finds the zone for a key and velocity, and splits a velocity pair', () => {
    expect(findZone(zones, 30, 0.5)?.sound).toBe('vt-bss-0001');
    expect(findZone(zones, 54, 0.5)?.sound).toBe('vt-bss-0002');
    const pair = velocityPair({ lo: 40, hi: 50, root: 45 }, 'vt-one-0001', 'vt-one-0002', 0.6);
    expect(findZone(pair, 45, 0.3)?.sound).toBe('vt-one-0001');
    expect(findZone(pair, 45, 0.6)?.sound).toBe('vt-one-0002');
    expect(findZone(pair, 45, 1)?.sound).toBe('vt-one-0002');
    expect(findZone(pair, 51, 1)).toBeNull();
  });
  it('the engine plans the right sound, root and frames per key', () => {
    const e = new SamplerEngine();
    e.addSample('vt-bss-0001', [sine(110, 0.5)], SR);
    e.addSample('vt-bss-0002', [sine(220, 0.5, 48000)], 48000);
    e.setZones(autoMap([{ sound: 'vt-bss-0001', root: 45 }, { sound: 'vt-bss-0002', root: 57 }]));
    const a = e.plan(45, 0.8, SR)!;
    expect(a.sound).toBe('vt-bss-0001');
    expect(a.rate).toBeCloseTo(1, 9);
    const b = e.plan(69, 0.8, SR)!;
    expect(b.sound).toBe('vt-bss-0002');
    expect(b.rate).toBeCloseTo((48000 / SR) * 2, 9);
    e.setParam('mode', 1); // one-shot: no key tracking
    expect(e.plan(69, 0.8, SR)!.rate).toBeCloseTo(48000 / SR, 9);
    e.setParam('region.start', 0.5);
    expect(e.plan(45, 0.8, SR)!.points.start).toBe(Math.floor(sine(110, 0.5).length * 0.5));
  });
});

describe('roots', () => {
  it('reads note names and keys', () => {
    expect(noteFromName('C3')).toBe(48);
    expect(noteFromName('A4')).toBe(69);
    expect(noteFromName('F#2')).toBe(42);
    expect(noteFromName('Bb1')).toBe(34);
    expect(noteFromName('Am')).toBeNull();
    expect(tonicFromKey('F#m')).toBe(54);
    expect(tonicFromKey('Ebmin')).toBe(51);
    expect(tonicFromKey('G major')).toBe(55);
    expect(tonicFromKey('170')).toBeNull();
  });
  it('detects the pitch of a steady tone and of a bright one', () => {
    expect(detectPitch(sine(110, 0.6), SR)!.note).toBeCloseTo(45, 1);
    const saw = Float32Array.from({ length: SR }, (_, i) => 0.5 * (((i * 73.42) / SR) % 1) - 0.25);
    expect(Math.round(detectPitch(saw, SR)!.note)).toBe(38);
    const noise = Float32Array.from({ length: SR }, () => Math.random() - 0.5);
    const n = detectPitch(noise, SR);
    expect(n === null || n.clarity < 0.8).toBe(true);
  });
  it('picks catalog note, then a clear detection, then the key tonic, then C3', () => {
    expect(chooseRoot('D2', { note: 60, clarity: 1 })).toEqual({ root: 38, from: 'catalog' });
    expect(chooseRoot('Am', { note: 44.8, clarity: 0.95 })).toEqual({ root: 45, from: 'detected' });
    expect(chooseRoot('Am', { note: 44.8, clarity: 0.6 })).toEqual({ root: 57, from: 'key' });
    expect(chooseRoot('', null)).toEqual({ root: 48, from: 'default' });
  });
});

describe('pitch by resampling', () => {
  SamplerCore.store({ id: 'test:sine220', rate: SR, mips: [buildMips(sine(220, 3))] });
  it.each([[0], [7], [-12], [12], [19], [24], [-24]])('a 220 Hz sine shifted %i st lands within half a cent', (st) => {
    const rate = playbackRate({ note: 60 + st, root: 60, srcRate: SR, outRate: SR });
    const out = render('test:sine220', { loop: false }, rate, Math.round(SR * 0.4));
    const got = measureHz(out.subarray(256, out.length - 512));
    expect(Math.abs(cents(got, 220 * 2 ** (st / 12)))).toBeLessThan(0.5);
  });
  it('plays a 48 kHz file in tune at 44.1 kHz', () => {
    SamplerCore.store({ id: 'test:48k', rate: 48000, mips: [buildMips(sine(440, 1, 48000))] });
    const out = render('test:48k', {}, playbackRate({ note: 69, root: 69, srcRate: 48000, outRate: SR }), 8000);
    expect(Math.abs(cents(measureHz(out.subarray(200, 7000)), 440))).toBeLessThan(0.5);
  });
  it('mip levels remove what would alias: a 15 kHz tone is gone one level down', () => {
    const m = buildMips(sine(15000, 0.2));
    const rms = (x: Float32Array) => Math.sqrt(x.subarray(200, x.length - 200).reduce((a, v) => a + v * v, 0) / (x.length - 400));
    expect(20 * Math.log10(rms(m[1]!) / rms(m[0]!))).toBeLessThan(-40);
    // and a 3 kHz tone passes
    const p = buildMips(sine(3000, 0.2));
    expect(Math.abs(20 * Math.log10(rms(p[1]!) / rms(p[0]!)))).toBeLessThan(0.1);
  });
});

describe('loops', () => {
  // 97.3 Hz never fits a loop length in whole cycles, so a bare jump back would click.
  const x = sine(97.3, 2);
  SamplerCore.store({ id: 'test:loop', rate: SR, mips: [buildMips(x)] });
  const maxStep = (y: Float32Array) => { let m = 0; for (let i = 1; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - y[i - 1]!)); return m; };
  const smooth = 2 * Math.PI * 97.3 / SR * 0.8; // the sine's own largest step

  it('cross-fades across the loop point with no jump', () => {
    const y = render('test:loop', { start: 0, end: x.length, loop: true, loopStart: 20000, loopEnd: 41234, xfade: 2000 }, 1, SR * 3);
    expect(maxStep(y)).toBeLessThan(smooth * 1.6);
    expect(Math.max(...y.subarray(SR * 2))).toBeGreaterThan(0.5); // still sounding after several passes
  });
  it('without a cross-fade the same loop clicks (so the test means something)', () => {
    const y = render('test:loop', { start: 0, end: x.length, loop: true, loopStart: 20000, loopEnd: 41234, xfade: 0 }, 1, SR);
    expect(maxStep(y)).toBeGreaterThan(smooth * 3);
  });
  it('keeps the fade inside the sound and stops at the end without a loop', () => {
    const y = render('test:loop', { start: 100, end: 2000, loop: false }, 1, 4000);
    expect(Math.abs(y[0]!)).toBeLessThan(0.01); // faded in from a cut start
    expect(y.subarray(1950)).toEqual(new Float32Array(2050));
  });
  it('a pitched-up loop is also smooth', () => {
    const y = render('test:loop', { start: 0, end: x.length, loop: true, loopStart: 20000, loopEnd: 41234, xfade: 2000 }, 2 ** (12 / 12), SR * 2);
    expect(maxStep(y)).toBeLessThan(smooth * 2 * 1.6);
  });
});

describe('slices', () => {
  it('finds each hit of a synthetic loop within a few milliseconds', () => {
    const truth = [0, 11025, 22050, 27563, 33075, 38588, 55125, 66150];
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
    const x = Float32Array.from({ length: SR * 2 }, () => rnd() * 0.002);
    for (const [k, t] of truth.entries()) {
      for (let i = 0; i < 4000 && t + i < x.length; i++) x[t + i]! += Math.exp(-i / 600) * (k % 2 ? rnd() * 1.4 : Math.sin(i * 0.09) * 0.9);
    }
    const s = detectSlices(x, SR, 0.5);
    expect(s).toHaveLength(truth.length);
    for (const [i, t] of truth.entries()) expect(Math.abs(s[i]! - t)).toBeLessThanOrEqual(400);
    expect(sliceBounds(s, s.length - 1, x.length)![1]).toBe(x.length);
    expect(sliceBounds(s, s.length, x.length)).toBeNull();
  });
  it('a steady tone has no slices past the first', () => {
    expect(detectSlices(sine(200, 1), SR, 0.8)).toEqual([0]);
  });
  it('maps slices to keys from First key', () => {
    const e = new SamplerEngine();
    const x = new Float32Array(SR);
    e.addSample('vt-brk-0001', [x], SR);
    e.setSlices('vt-brk-0001', [0, 10000, 20000, 30000]);
    e.setSliceSound('vt-brk-0001');
    e.setParam('mode', 2);
    expect(e.plan(36, 1, SR)!.points).toMatchObject({ start: 0, end: 10000 });
    expect(e.plan(39, 1, SR)!.points).toMatchObject({ start: 30000, end: SR });
    expect(e.plan(40, 1, SR)).toBeNull();
    expect(e.plan(36, 1, SR)!.rate).toBeCloseTo(1, 9);
  });
});

describe('pool list and kits', () => {
  const row = (id: string, pool: string, status: string, tags: string[] = []): SourceRow => ({ id, pool, status, name: id, kind: 'brk', tags, bpm: 170, key: '', seconds: 1 });
  const rows = [row('vt-brk-0001', 'pool', 'approved', ['dark', 'eerie']), row('stg-0001', 'staging', 'waiting'), row('stg-0002', 'staging', 'rejected'), row('lib:x.wav', 'library', '')];
  it('lists only approved Pool items by default', () => {
    expect(listable(rows).map((r) => r.id)).toEqual(['vt-brk-0001']);
    expect(listable(rows)[0]!.approved).toBe(true);
  });
  it('adds waiting staged items, marked not approved, only when asked; never rejected or library ones', () => {
    const l = listable(rows, true);
    expect(l.map((r) => [r.id, r.approved])).toEqual([['vt-brk-0001', true], ['stg-0001', false]]);
  });
  it('reads moods from tags and searches', () => {
    const l = listable(rows, false, new Set(['eerie']));
    expect(l[0]!.moods).toEqual(['eerie']);
    expect(search(l, 'brk dark')).toHaveLength(1);
    expect(search(l, '', '', ['eerie', 'dark'])).toHaveLength(1);
    expect(search(l, 'vocal')).toHaveLength(0);
  });
  const kit = { format: 'ozo-sampler-kit', version: 1, name: 'Night kit', saved: '2026-12-06', sounds: [{ id: 'vt-brk-0001', root: 48, rootFrom: 'detected', slices: [0, 100] }], zones: [{ sound: 'vt-brk-0001', lo: 0, hi: 127, root: 48, velLo: 0, velHi: 1 }], sliceSound: null, params: { 'loop.on': 1 } };
  it('accepts a kit of ids and settings', () => {
    expect(validateKit(kit).name).toBe('Night kit');
    expect(stagedIn(validateKit({ ...kit, zones: [{ ...kit.zones[0], sound: 'stg-0001' }] }))).toEqual(['stg-0001']);
  });
  it('refuses audio, paths, unknown fields and bad ids', () => {
    expect(() => validateKit({ ...kit, audio: 'UklGR' })).toThrow();
    expect(() => validateKit({ ...kit, sounds: [{ id: '../../etc/passwd', root: 1 }] })).toThrow();
    expect(() => validateKit({ ...kit, sounds: [{ id: 'vt-brk-0001', root: 'x' }] })).toThrow();
    expect(() => validateKit({ ...kit, zones: [{ ...kit.zones[0], sound: 'Pool/Breaks/a.wav' }] })).toThrow();
    expect(validateKit({ ...kit, name: '../../x/y' }).name).toBe('xy');
  });
});
