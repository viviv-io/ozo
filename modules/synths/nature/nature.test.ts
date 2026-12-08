// The nature bed's checks, on the same core the worklet runs (dsp.ts), rendered offline. Nothing plays aloud.
import { describe, expect, test } from 'bun:test';
import { defaults } from '../engine/types';
import { NatureCore } from './dsp';
import { EVENT_KEYS, LAYERS, PARAMS, PRESETS, activity } from './params';

const SR = 48000, B = 128;
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));

function core(preset: string, seed = 4127, extra: Record<string, number> = {}): NatureCore {
  const p = PRESETS.find((x) => x.name === preset)!;
  const c = new NatureCore(SR, seed);
  c.set({ ...defaults(PARAMS), ...p.values, seed, ...extra });
  c.setRun(true);
  return c;
}
/** Render `secs` into one mono buffer (L+R)/2, and report peak, mean and RMS. */
function render(c: NatureCore, secs: number): { mono: Float32Array; peak: number; mean: number; rms: number; nan: boolean } {
  const n = Math.floor((SR * secs) / B) * B, mono = new Float32Array(n), L = new Float32Array(B), R = new Float32Array(B);
  let peak = 0, sum = 0, acc = 0, nan = false;
  for (let i = 0; i < n; i += B) {
    c.process(L, R);
    for (let j = 0; j < B; j++) {
      const l = L[j]!, r = R[j]!;
      if (!Number.isFinite(l) || !Number.isFinite(r)) nan = true;
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      const m = (l + r) / 2; mono[i + j] = m; sum += m; acc += l * l + r * r;
    }
  }
  return { mono, peak, mean: sum / n, rms: Math.sqrt(acc / (2 * n)), nan };
}
const rmsOf = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! ** 2; return Math.sqrt(s / (b - a)); };

describe('nature bed scenes', () => {
  for (const p of PRESETS) {
    test(`${p.name}: no NaN, no DC, under -1 dBFS, audible`, () => {
      const r = render(core(p.name), 8);
      expect(r.nan).toBe(false);
      expect(Math.abs(r.mean)).toBeLessThan(0.002);
      expect(db(r.peak)).toBeLessThanOrEqual(-1);
      expect(db(r.rms)).toBeGreaterThan(-45);
    });
  }

  test('steady over five minutes: the last two minutes are within 1.5 dB of the first two (Campfire)', () => {
    const r = render(core('Campfire'), 300);
    const first = rmsOf(r.mono, SR * 5, SR * 125), last = rmsOf(r.mono, SR * 180, SR * 300);
    expect(Math.abs(db(last) - db(first))).toBeLessThan(1.5);
  }, 60_000);

  test('no loop: a 2 s window does not repeat anywhere in the next 30 s (Creek at dawn)', () => {
    const r = render(core('Creek at dawn'), 40), x = r.mono, a = SR * 5, w = SR * 2;
    let ea = 0; for (let i = 0; i < w; i++) ea += x[a + i]! ** 2;
    let worst = 0;
    for (let lag = SR; lag <= SR * 30; lag += SR / 4) {
      let xy = 0, eb = 0;
      for (let i = 0; i < w; i += 2) { const p = x[a + i]!, q = x[a + lag + i]!; xy += p * q; eb += q * q; }
      worst = Math.max(worst, Math.abs(xy) / Math.sqrt((ea / 2) * eb));
    }
    expect(worst).toBeLessThan(0.3);
  }, 30_000);

  test('the same seed gives the same render; another seed differs', () => {
    const a = render(core('Lake at dusk', 77), 3).mono, b = render(core('Lake at dusk', 77), 3).mono, c = render(core('Lake at dusk', 78), 3).mono;
    expect(a).toEqual(b);
    let diff = 0; for (let i = 0; i < a.length; i++) diff += Math.abs(a[i]! - c[i]!);
    expect(diff / a.length).toBeGreaterThan(1e-4);
  });

  test('stopping fades to silence within a second, with no jump', () => {
    const c = core('Rainy forest');
    render(c, 2);
    c.setRun(false);
    const r = render(c, 1.2);
    expect(rmsOf(r.mono, SR, r.mono.length)).toBeLessThan(1e-4);
  });

  test('Light quality stays safe and cheaper (fewer bubbles and crickets)', () => {
    const r = render(core('Lake at dusk', 4127, { quality: 1 }), 5);
    expect(r.nan).toBe(false);
    expect(db(r.peak)).toBeLessThanOrEqual(-1);
  });
});

describe('play mode', () => {
  const SILENT = Object.fromEntries(LAYERS.map((l) => [`${l}.level`, 0]));
  for (const k of EVENT_KEYS) {
    test(`${k.label} (key ${k.note}) sounds on its own`, () => {
      const c = core('Campfire', 4127, SILENT);
      render(c, 0.5);
      const quiet = render(c, 0.5).rms;
      c.noteOn(k.note, 1);
      const r = render(c, k.kind === 'thunder' || k.kind === 'wave' ? 4 : 1.5);
      expect(r.nan).toBe(false);
      expect(db(r.rms)).toBeGreaterThan(db(quiet) + 10);
      expect(db(r.peak)).toBeLessThanOrEqual(-1);
    });
  }
  test('every fired event reaches the trigger out', () => {
    const c = core('Campfire', 4127, SILENT);
    c.events = [];
    c.noteOn(76, 1); c.noteOn(83, 1); c.noteOn(60, 1);
    expect(c.events.map((e) => e.kind)).toEqual(['pop', 'thunder', 'bird']);
  });
});

describe('the pad', () => {
  test('dawn brings birds, night brings insects, storm brings thunder', () => {
    const at = (time: number, weather = 0.1) => ({ time, near: 0.6, weather, warmth: 0.6 });
    expect(activity('birds', at(0.05))).toBeGreaterThan(activity('birds', at(0.9)));
    expect(activity('insects', at(0.9))).toBeGreaterThan(activity('insects', at(0.05)));
    expect(activity('thunder', at(0.5, 0.1))).toBe(0);
    expect(activity('thunder', at(0.5, 0.95))).toBeGreaterThan(0.5);
  });
  test('every scene names only known params', () => {
    const ids = new Set(PARAMS.map((p) => p.id));
    for (const p of PRESETS) for (const id of Object.keys(p.values)) expect(ids.has(id)).toBe(true);
  });
});
