// Texture engine checks: the same TextureCore the worklet runs, rendered offline at 48 kHz.
import { describe, expect, it } from 'bun:test';
import { defaults, fit, fromUnit, toUnit } from '../engine/types';
import { TextureCore } from './dsp';
import { PARAMS, PRESETS } from './params';

const SR = 48000;
const CEIL = 10 ** (-1 / 20);
const BLOCK = 128;

function core(values: Record<string, number> = {}, seed = 1): TextureCore {
  const c = new TextureCore(SR, seed);
  c.set({ ...defaults(PARAMS), ...values });
  return c;
}
const only = (v: Record<string, number>) => ({ 'noise.pink': 0, 'keys.level': 0, 'motion.drift': 0, ...v });

function render(c: TextureCore, seconds: number): { L: Float32Array; R: Float32Array } {
  const n = Math.floor((seconds * SR) / BLOCK) * BLOCK;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += BLOCK) c.process(L.subarray(i, i + BLOCK), R.subarray(i, i + BLOCK));
  return { L, R };
}
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
/** Magnitude of one frequency (a single DFT bin) over x. */
function tone(x: Float32Array, hz: number, from = 0): number {
  let re = 0, im = 0;
  for (let i = from; i < x.length; i++) { const p = (2 * Math.PI * hz * i) / SR; re += x[i]! * Math.cos(p); im += x[i]! * Math.sin(p); }
  return Math.hypot(re, im) / (x.length - from);
}

describe('texture params and presets', () => {
  it('stay in range, with original presets including the seven asked for', () => {
    const ids = new Set(PARAMS.map((p) => p.id));
    expect(ids.size).toBe(PARAMS.length);
    for (const p of PARAMS) {
      expect(p.min).toBeLessThan(p.max);
      expect(fit(p, p.default)).toBeCloseTo(p.default, 6);
      if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
      if (p.curve === 'log') expect(fromUnit(p, toUnit(p, p.default))).toBeCloseTo(p.default, 4);
    }
    for (const name of ['Night wind', 'Light rain', 'Worn record', 'Empty room', 'Tape bed', 'Ocean-ish wash', 'Static storm']) {
      expect(PRESETS.find((p) => p.name === name), name).toBeDefined();
    }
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

describe('texture output', () => {
  it('every preset: no NaN, no DC, under the -1 dBFS ceiling, and audible', () => {
    for (const p of PRESETS) {
      const c = core(p.values);
      c.setRun(true);
      c.noteOn(57); c.noteOn(64);
      const { L, R } = render(c, 3);
      let sum = 0, peak = 0;
      for (let i = 0; i < L.length; i++) {
        expect(Number.isFinite(L[i]!) && Number.isFinite(R[i]!)).toBe(true);
        sum += L[i]! + R[i]!;
        peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
      }
      expect(Math.abs(sum / (2 * L.length)), p.name).toBeLessThan(0.005);
      expect(peak, p.name).toBeLessThanOrEqual(CEIL + 1e-6);
      expect(db(rms(L, SR)), p.name).toBeGreaterThan(-45);
    }
  }, 120_000);

  it('stays at the same level over five minutes (no drift, no creep)', () => {
    for (const name of ['Tape bed', 'Empty room']) {
      const c = core(PRESETS.find((p) => p.name === name)!.values, 7);
      c.setRun(true);
      const { L } = render(c, 300);
      const first = db(rms(L, 10 * SR, 70 * SR)), last = db(rms(L, 240 * SR, 300 * SR));
      expect(Math.abs(first - last), name).toBeLessThan(1);
    }
  }, 120_000);

  it('starts and stops the bed without a click and is silent after', () => {
    const c = core({ 'noise.pink': 0.8, 'keys.level': 0 });
    c.setRun(true);
    render(c, 1);
    c.setRun(false);
    const { L } = render(c, 1);
    // block levels fall smoothly: never a jump up, and gone within 0.6 s
    let prev = Infinity;
    for (let i = 0; i + BLOCK * 4 <= 0.4 * SR; i += BLOCK * 4) {
      const r = db(rms(L, i, i + BLOCK * 4));
      if (r > -50) expect(r).toBeLessThan(prev + 1.5);
      prev = r;
    }
    expect(rms(L, Math.floor(0.6 * SR))).toBeLessThan(1e-4);
    // and the start ramps in: the first block is far below the settled level
    const d = core({ 'noise.pink': 0.8, 'keys.level': 0 });
    d.setRun(true);
    const s = render(d, 0.5).L;
    expect(db(rms(s, 0, BLOCK))).toBeLessThan(db(rms(s, SR * 0.3, SR * 0.45)) - 12);
  });

  it('releases a key from wherever its envelope is (released mid-attack: no jump)', () => {
    const c = core(only({ 'keys.level': 1, 'keys.attack': 1, 'keys.release': 0.5, 'keys.res': 30 }));
    c.noteOn(69);
    const a = render(c, 0.3).L;
    const before = rms(a, a.length - BLOCK * 8);
    c.noteOff(69);
    const b = render(c, 1.5).L;
    expect(rms(b, 0, BLOCK * 8)).toBeLessThan(before * 1.3);
    expect(rms(b, b.length - SR * 0.2)).toBeLessThan(before * 0.01);
  });

  it('keys play pitched noise at the key', () => {
    const c = core(only({ 'keys.level': 1, 'keys.res': 80, 'keys.attack': 0.01 }));
    c.noteOn(69);
    const { L } = render(c, 1);
    const at = tone(L, 440, SR / 4), off = Math.max(tone(L, 392, SR / 4), tone(L, 494, SR / 4));
    expect(at / off).toBeGreaterThan(5);
  });

  it('hum has the 50 Hz or the 60 Hz mains series', () => {
    for (const [mains, f, other] of [[0, 100, 120], [1, 120, 100]] as const) {
      const c = core(only({ 'hum.level': 1, 'hum.mains': mains, 'out.width': 1 }));
      c.setRun(true);
      const { L } = render(c, 1);
      expect(tone(L, f, SR / 2) / tone(L, other, SR / 2)).toBeGreaterThan(20);
    }
  });

  it('noise is decorrelated across the sides at full width and mono at zero width', () => {
    const corr = (w: number) => {
      const c = core({ 'noise.pink': 0.8, 'keys.level': 0, 'motion.drift': 0, 'out.width': w });
      c.setRun(true);
      const { L, R } = render(c, 1);
      let lr = 0, ll = 0, rr = 0;
      for (let i = SR / 2; i < L.length; i++) { lr += L[i]! * R[i]!; ll += L[i]! * L[i]!; rr += R[i]! * R[i]!; }
      return lr / Math.sqrt(ll * rr);
    };
    expect(Math.abs(corr(1))).toBeLessThan(0.15);
    expect(corr(0)).toBeGreaterThan(0.999);
  }, 30_000);

  it('each generator makes sound on its own', () => {
    for (const g of ['wind', 'rain', 'vinyl', 'room', 'tape', 'sub', 'hum']) {
      const c = core(only({ [`${g}.level`]: 1 }));
      c.setRun(true);
      const { L, R } = render(c, 2);
      expect(db(rms(L, SR) + rms(R, SR)), g).toBeGreaterThan(-50);
    }
  }, 60_000);
});
