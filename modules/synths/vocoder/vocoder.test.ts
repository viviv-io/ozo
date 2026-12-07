// Vocoder checks: the same VocoderCore the worklet runs (vovov and pipip's core inside it), rendered at 48 kHz.
import { describe, expect, it } from 'bun:test';
import { Rng, Svf } from '../engine/svf';
import { defaults, fit, fromUnit, toUnit } from '../engine/types';
import { VocoderCore } from './dsp';
import { PARAMS, PRESETS } from './params';

const SR = 48000;
const CEIL = 10 ** (-1 / 20);
const B = 128;

function core(values: Record<string, number> = {}): VocoderCore {
  const c = new VocoderCore(SR);
  c.set({ ...defaults(PARAMS), ...values });
  return c;
}
type Feed = (i: number) => number;
function render(c: VocoderCore, seconds: number, opts: { car?: Feed; mod?: Feed } = {}): { L: Float32Array; R: Float32Array } {
  const n = Math.floor((seconds * SR) / B) * B;
  const L = new Float32Array(n), R = new Float32Array(n);
  const car = new Float32Array(B), mod = new Float32Array(B);
  for (let i = 0; i < n; i += B) {
    for (let j = 0; j < B; j++) { car[j] = opts.car?.(i + j) ?? 0; mod[j] = opts.mod?.(i + j) ?? 0; }
    c.process(L.subarray(i, i + B), R.subarray(i, i + B), opts.car ? [car] : [], opts.mod ? [mod] : []);
  }
  return { L, R };
}
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
/** Share of energy above `hz` (a one-pole split is enough to compare two renders). */
function topShare(x: Float32Array, hz: number, from: number): number {
  const f = new Svf(SR, hz, 0.707);
  let hi = 0, all = 0;
  for (let i = 0; i < x.length; i++) { f.tick(x[i]!); if (i >= from) { hi += f.hp * f.hp; all += x[i]! * x[i]!; } }
  return hi / Math.max(1e-12, all);
}
const chord = (c: VocoderCore) => { c.noteOn(48); c.noteOn(55); c.noteOn(60); };

describe('vocoder params and presets', () => {
  it('stay in range, with the five presets asked for', () => {
    expect(new Set(PARAMS.map((p) => p.id)).size).toBe(PARAMS.length);
    for (const p of PARAMS) {
      expect(p.min).toBeLessThan(p.max);
      expect(fit(p, p.default)).toBeCloseTo(p.default, 6);
      if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
      if (p.curve === 'log') expect(fromUnit(p, toUnit(p, p.default))).toBeCloseTo(p.default, 4);
    }
    for (const name of ['Robot choir', 'Talk-bass', 'Whisper pad', 'Chip voice', 'Frozen vowel drone']) expect(PRESETS.find((p) => p.name === name), name).toBeDefined();
    for (const preset of PRESETS) {
      for (const [id, v] of Object.entries(preset.values)) {
        const p = PARAMS.find((x) => x.id === id);
        expect(p, `${preset.name}: ${id}`).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(p!.min);
        expect(v).toBeLessThanOrEqual(p!.max);
      }
    }
  });
});

describe('vocoder output', () => {
  it('every preset with vovov talking: no NaN, no DC, under -1 dBFS, and audible', () => {
    for (const p of PRESETS) {
      const c = core(p.values);
      chord(c);
      const { L, R } = render(c, 2.5);
      let sum = 0, peak = 0;
      for (let i = 0; i < L.length; i++) {
        expect(Number.isFinite(L[i]!) && Number.isFinite(R[i]!)).toBe(true);
        sum += L[i]! + R[i]!;
        peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
      }
      expect(Math.abs(sum / (2 * L.length)), p.name).toBeLessThan(0.005);
      expect(peak, p.name).toBeLessThanOrEqual(CEIL + 1e-6);
      expect(db(rms(L, SR)), p.name).toBeGreaterThan(-40);
    }
  }, 300_000);

  it('passes nothing while the talker is silent (the carrier alone never leaks)', () => {
    const c = core({ 'mod.source': 1 });
    chord(c);
    const { L } = render(c, 1, { mod: () => 0 });
    expect(db(rms(L, SR / 2))).toBeLessThan(-90);
  });

  it('formant shift and band shift move the sound up', () => {
    const share = (v: Record<string, number>) => {
      const c = core({ 'voc.unvoiced': 0, 'voc.sibilance': 0, ...v });
      chord(c);
      return topShare(render(c, 1.5).L, 1500, SR / 2);
    };
    const base = share({});
    expect(share({ 'voc.formant': 9 })).toBeGreaterThan(base * 1.3);
    expect(share({ 'voc.shift': 5 })).toBeGreaterThan(base * 1.3);
  }, 120_000);

  it('freeze holds the vowel after the talker stops', () => {
    const tail = (freeze: number) => {
      const c = core({ 'mod.notes': 1, 'car.release': 3 });
      chord(c);
      render(c, 1);
      c.set({ 'voc.freeze': freeze });
      // the talker stops; the carrier keeps going (held through a fresh key)
      c.set({ 'mod.source': 1 });
      return db(rms(render(c, 1.5, { mod: () => 0 }).L, SR));
    };
    expect(tail(1)).toBeGreaterThan(-40);
    expect(tail(0)).toBeLessThan(-80);
  }, 60_000);

  it('Catch a vowel freezes on its own once vovov has sounded', () => {
    const c = core(PRESETS.find((p) => p.name === 'Frozen vowel drone')!.values);
    c.noteOn(48);
    render(c, 1.5);
    expect(c.frozen).toBe(true);
  }, 60_000);

  it('unvoiced sounds (an s from the talker) bring noise into the carrier', () => {
    const hiss = (unvoiced: number) => {
      const c = core({ 'mod.source': 1, 'voc.unvoiced': unvoiced, 'voc.sibilance': 0, 'car.source': 0 });
      chord(c);
      const rng = new Rng(9), hp = new Svf(SR, 6000, 0.7);
      return rms(render(c, 1, { mod: () => { hp.tick(rng.next()); return hp.hp * 0.3; } }).L, SR / 2);
    };
    expect(db(hiss(1))).toBeGreaterThan(db(hiss(0)) + 6);
  }, 60_000);

  it('an engine carrier on the input is shaped like a built-in one', () => {
    const c = core({ 'car.source': 4 });
    chord(c);
    let ph = 0;
    const { L } = render(c, 1.5, { car: () => { ph = (ph + 110 / SR) % 1; return (2 * ph - 1) * 0.2; } });
    expect(db(rms(L, SR / 2))).toBeGreaterThan(-40);
  }, 60_000);

  it('stops without a click: levels only fall after all notes off, then silence', () => {
    const c = core({ 'car.release': 0.2, 'voc.release': 60 });
    chord(c);
    render(c, 1.2);
    c.allOff();
    const { L } = render(c, 1.5);
    let prev = Infinity;
    for (let i = 0; i + B * 4 <= 0.5 * SR; i += B * 4) {
      const r = db(rms(L, i, i + B * 4));
      if (r > -60) expect(r).toBeLessThan(prev + 1.5);
      prev = r;
    }
    expect(db(rms(L, SR))).toBeLessThan(-70);
  }, 60_000);

  it('the pipip carrier sounds and its release falls in volume steps to silence', () => {
    const c = core({ 'car.source': 3, 'car.release': 0.15 });
    chord(c);
    expect(db(rms(render(c, 1).L, SR / 2))).toBeGreaterThan(-40);
    for (const k of [48, 55, 60]) c.noteOff(k);
    expect(db(rms(render(c, 1.5).L, SR))).toBeLessThan(-70);
  }, 60_000);
});

describe('vocoder carriers', () => {
  it('has an engine for every carrier past the built-in ones (carriers.ts reads them by label)', async () => {
    const { CARRIER_LABELS, BUILTIN_CARRIERS } = await import('./params');
    const src = await Bun.file(new URL('./carriers.ts', import.meta.url)).text();
    for (const label of CARRIER_LABELS.slice(BUILTIN_CARRIERS)) expect(src.includes(`'${label}': {`), label).toBe(true);
  });
});
