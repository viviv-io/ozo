// dusud (granular) checks: the same GranularCore and LiveFeed the worklet runs, rendered offline. Every source here
// is synthesised in the test (sines, a chirp, a harmonic tone, noise); no recorded audio is used.
import { afterEach, describe, expect, it } from 'bun:test';
import { Rng } from '../engine/svf';
import { defaults, fit } from '../engine/types';
import { buildMips } from '../sampler/dsp';
import { BUDGET, GranularCore, KNEE, LEVELS, LiveFeed, STEAL_FRAMES, WINDOWS, dropSource, grainRate, randomSemis, soft, storeSource, windowTable } from './dsp';
import { PARAMS, PRESETS } from './params';

const SR = 48000;
const B = 128;
const SLOW = 120_000;
const DEFAULTS = defaults(PARAMS);
const preset = (name: string) => PRESETS.find((p) => p.name === name)!.values;

const make = (n: number, f: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i));
const sine = (hz: number, secs = 3, rate = SR, amp = 0.8) => make(Math.round(secs * rate), (i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
/** A harmonic tone with a slow swell and some noise: a stand-in for a sung or bowed note. */
function tone(secs = 4, rate = SR): Float32Array {
  const r = new Rng(9);
  return make(Math.round(secs * rate), (i) => {
    const t = i / rate, f = 220;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
    return 0.4 * v * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.3 * t)) + 0.05 * r.next();
  });
}
const noise = (secs = 3) => { const r = new Rng(4); return make(secs * SR, () => 0.7 * r.next()); };
/** A sweep from 200 Hz to 2 kHz: where a grain reads tells what it plays. */
const chirp = (secs = 4) => make(secs * SR, (i) => { const t = i / SR; return 0.7 * Math.sin(2 * Math.PI * (200 * t + ((2000 - 200) / (2 * secs)) * t * t)); });

let ids = 0;
function source(x: Float32Array, rate = SR): string {
  const id = `t${ids++}`;
  storeSource(id, rate, buildMips(x, LEVELS));
  return id;
}

const cores: GranularCore[] = [];
function core(values: Record<string, number>, src: string | null, opts: { note?: number; root?: number; sr?: number; seed?: number } = {}): GranularCore {
  const c = new GranularCore(opts.sr ?? SR, { ...DEFAULTS, ...values }, { note: opts.note ?? 60, root: opts.root ?? 60, seed: opts.seed ?? 3 });
  c.setSource(src);
  cores.push(c);
  return c;
}
afterEach(() => { for (const c of cores) c.dispose(); cores.length = 0; });

function render(c: GranularCore, secs: number, each?: (block: number) => void, sr = SR): { L: Float32Array; R: Float32Array } {
  const n = Math.floor((secs * sr) / B) * B;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i += B, k++) { each?.(k); c.process(L.subarray(i, i + B), R.subarray(i, i + B)); }
  return { L, R };
}
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - a)); };
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
function stats(x: Float32Array, from = 0) {
  let peak = 0, sum = 0, bad = 0, jump = 0;
  for (let i = from; i < x.length; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) { bad++; continue; }
    peak = Math.max(peak, Math.abs(v)); sum += v;
    if (i > from) jump = Math.max(jump, Math.abs(v - x[i - 1]!));
  }
  return { peak, mean: sum / Math.max(1, x.length - from), bad, jump };
}
/** Strongest frequency near `guess` (±60 cents), on a Hann-weighted DFT with a fine grid: returns Hz. */
function peakHz(x: Float32Array, guess: number, from: number, len: number, sr = SR, segs = 1): number {
  let best = 0, bestHz = guess;
  const probe = (hz: number) => {
    let pw = 0;
    const w = (2 * Math.PI * hz) / sr;
    for (let s = 0; s < segs; s++) {
      let re = 0, im = 0;
      const o = from + s * len;
      for (let i = 0; i < len; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len); const v = x[o + i]! * h; re += v * Math.cos(w * i); im += v * Math.sin(w * i); }
      pw += re * re + im * im;
    }
    return pw;
  };
  for (let c = -60; c <= 60; c += 2) { const hz = guess * 2 ** (c / 1200); const p = probe(hz); if (p > best) { best = p; bestHz = hz; } }
  for (let c = -2; c <= 2; c += 0.1) { const hz = bestHz * 2 ** (c / 1200); const p = probe(hz); if (p > best) { best = p; bestHz = hz; } }
  return bestHz;
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
/** The pitch inside grain k of a sparse, synchronous cloud (one grain at a time): interpolated zero crossings
 * over the middle half of the grain, where the window is flat enough not to bias them. */
function grainHz(x: Float32Array, k: number, interval: number, size: number, sr = SR): number {
  const a = Math.round(k * interval + size * 0.25), b = Math.round(k * interval + size * 0.75);
  let first = -1, last = -1, n = 0;
  for (let i = a + 1; i < b; i++) {
    const p = x[i - 1]!, q = x[i]!;
    if (p < 0 && q >= 0) { const t = i - 1 + p / (p - q); if (first < 0) first = t; else n++; last = t; }
  }
  return (n * sr) / (last - first);
}
/** Sparse synchronous grains: 4 a second, 200 ms each, no spray, so each grain can be measured alone. */
const SPARSE = { density: 4, size: 200, spray: 0, jitter: 0, spread: 0 };

/** Zero-crossing rate in Hz over a stretch (a rough "what pitch is sounding"). */
function zcHz(x: Float32Array, a: number, b: number, sr = SR): number {
  let n = 0;
  for (let i = a + 1; i < b; i++) if (x[i - 1]! < 0 && x[i]! >= 0) n++;
  return (n * sr) / (b - a);
}

describe('dusud windows and maths', () => {
  it('every window starts and ends at 0 and peaks at 1', () => {
    for (let s = 0; s < WINDOWS.length; s++) {
      const w = windowTable(s);
      expect(w[0]).toBe(0);
      expect(w[w.length - 1]).toBe(0);
      expect(Math.max(...w)).toBeCloseTo(1, 2);
      for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
    }
    // The percussive one is front-loaded, its mirror back-loaded.
    const p = windowTable(4), r = windowTable(5);
    expect(p.indexOf(Math.max(...p))).toBeLessThan(80);
    expect(r.indexOf(Math.max(...r))).toBeGreaterThan(940);
  });

  it('soft ceiling never reaches 1 and leaves quiet signals alone', () => {
    expect(soft(0.5)).toBe(0.5);
    expect(soft(KNEE)).toBe(KNEE);
    for (const x of [0.95, 1, 2, 10, 1e6]) { expect(soft(x)).toBeLessThan(1); expect(soft(-x)).toBeGreaterThan(-1); }
  });

  it('random pitch kinds stay in range and on their steps', () => {
    for (let k = 0; k < 200; k++) {
      const u = k / 200;
      expect(Math.abs(randomSemis(0, 5, u))).toBeLessThanOrEqual(5);
      expect([-24, -12, 0, 12, 24]).toContain(randomSemis(1, 24, u));
      expect([0, 12]).toContain(randomSemis(2, 12, u));
      expect([0, 7, 12, 19, 24]).toContain(randomSemis(3, 24, u));
    }
    expect(randomSemis(0, 0, 0.9)).toBe(0);
    expect(grainRate(48000, 48000, 12)).toBeCloseTo(2, 9);
    expect(grainRate(48000, 44100, 0)).toBeCloseTo(48000 / 44100, 9);
    expect(grainRate(48000, 48000, 60)).toBe(16);
  });
});

describe('dusud presets', () => {
  it('has 8 original presets plus Init, each with a why, every value in range', () => {
    expect(PRESETS.length).toBe(9);
    const ids2 = new Set(PARAMS.map((p) => p.id));
    for (const p of PRESETS) {
      expect(p.why.length).toBeGreaterThan(30);
      for (const [id, v] of Object.entries(p.values)) {
        expect(ids2.has(id)).toBe(true);
        expect(fit(PARAMS.find((s) => s.id === id)!, v)).toBeCloseTo(v, 6);
      }
    }
  });
});

describe('dusud safety', () => {
  it('every preset, on a tone and on noise, low to high: no NaN, no DC, under the ceiling, not silent', () => {
    const srcs = [source(tone()), source(noise())];
    for (const p of PRESETS) {
      for (const s of srcs) {
        for (const note of [36, 60, 84]) {
          const c = core(p.values, s, { note });
          const { L, R } = render(c, 1.5);
          for (const x of [L, R]) {
            const st = stats(x);
            expect(st.bad).toBe(0);
            expect(st.peak).toBeLessThan(1);
            expect(Math.abs(st.mean)).toBeLessThan(0.002);
          }
          expect(rms(L, SR / 2) + rms(R, SR / 2)).toBeGreaterThan(0.005);
          c.dispose();
        }
      }
    }
  }, SLOW);

  it('every param at its min and max stays finite and under the ceiling', () => {
    const s = source(tone(2));
    let runs = 0;
    for (const spec of PARAMS) {
      if (spec.id.startsWith('amp.') || spec.id.startsWith('filt') || spec.id.startsWith('filter.')) continue;
      for (const v of [spec.min, spec.max]) {
        for (const note of [0, 127]) {
          const c = core({ [spec.id]: v, 'pitch.rand': 24, spray: 1000 }, s, { note });
          const { L, R } = render(c, 0.4);
          const a = stats(L), b = stats(R);
          expect(a.bad + b.bad).toBe(0);
          expect(Math.max(a.peak, b.peak)).toBeLessThan(1);
          c.dispose();
          runs++;
        }
      }
    }
    expect(runs).toBeGreaterThan(50);
  }, SLOW);

  it('no source yet: silence, not an error', () => {
    const c = core({}, null);
    const { L } = render(c, 0.2);
    expect(stats(L).peak).toBe(0);
  });
});

describe('dusud pitch', () => {
  it('pitch shift is accurate within 0.5 cent from -24 to +24 st (and fine tune adds its cents)', () => {
    const s = source(sine(440, 4));
    for (const st of [-24, -12, -7, 0, 5, 7, 12, 19, 24]) {
      const c = core({ ...SPARSE, 'pitch.semis': st, pos: 0.2 }, s);
      const { L } = render(c, 1);
      const want = 440 * 2 ** (st / 12);
      for (const k of [1, 2, 3]) expect(Math.abs(cents(grainHz(L, k, SR / 4, 0.2 * SR), want))).toBeLessThan(0.5);
      c.dispose();
    }
    const f = core({ ...SPARSE, 'pitch.fine': 37 }, s);
    expect(cents(grainHz(render(f, 1).L, 2, SR / 4, 0.2 * SR), 440)).toBeCloseTo(37, 0);
  }, SLOW);

  it('a dense, sprayed cloud centres on the shifted pitch too', () => {
    const s = source(sine(440, 4));
    const c = core({ 'pitch.semis': 7, size: 120, density: 40, spray: 400, jitter: 1, spread: 0 }, s);
    const want = 440 * 2 ** (7 / 12);
    // Random phases make one long DFT noisy: average the power of eight quarter-second stretches instead.
    const { L } = render(c, 2.6);
    expect(Math.abs(cents(peakHz(L, want, SR / 2, 12000, SR, 8), want))).toBeLessThan(3);
  }, SLOW);

  it('keyboard mode tracks the key from the root; off, every key plays the set pitch', () => {
    const s = source(sine(220, 3));
    for (const note of [48, 67, 72, 84]) {
      const c = core(SPARSE, s, { note, root: 60 });
      const want = 220 * 2 ** ((note - 60) / 12);
      expect(Math.abs(cents(grainHz(render(c, 1).L, 2, SR / 4, 0.2 * SR), want))).toBeLessThan(0.5);
      c.dispose();
    }
    const off = core({ ...SPARSE, 'key.track': 0 }, s, { note: 84, root: 60 });
    expect(Math.abs(cents(grainHz(render(off, 1).L, 2, SR / 4, 0.2 * SR), 220))).toBeLessThan(0.5);
  }, SLOW);

  it('plays in tune when the file and the output run at different rates (48 kHz file, 44.1 kHz out)', () => {
    const s = source(sine(330, 3, 48000), 48000);
    const c = core({ ...SPARSE, 'pitch.semis': 7 }, s, { sr: 44100 });
    const want = 330 * 2 ** (7 / 12);
    expect(Math.abs(cents(grainHz(render(c, 1, undefined, 44100).L, 2, 44100 / 4, 0.2 * 44100, 44100), want))).toBeLessThan(0.5);
  }, SLOW);

  it('pitching up does not alias: a 9 kHz sine at +24 st is filtered out, a 1 kHz one comes through', () => {
    const hi = source(sine(9000, 2)), lo = source(sine(1000, 2));
    const v = { 'pitch.semis': 24, size: 80, density: 30, spray: 0, spread: 0 };
    const a = rms(render(core(v, hi), 1).L, SR / 2), b = rms(render(core(v, lo), 1).L, SR / 2);
    // Without mip levels, 36 kHz would fold back to 12 kHz at full level.
    expect(db(a / b)).toBeLessThan(-40);
  }, SLOW);

  it('per-grain random pitch spreads the energy (Octaves lands on the octaves)', () => {
    const s = source(sine(440, 3));
    const c = core({ 'pitch.rand': 12, 'pitch.randMode': 1, size: 100, density: 40, spray: 0, spread: 0 }, s);
    const { L } = render(c, 1.5);
    const level = (hz: number) => { let re = 0, im = 0; const w = (2 * Math.PI * hz) / SR; for (let i = SR / 2; i < L.length; i++) { re += L[i]! * Math.cos(w * i); im += L[i]! * Math.sin(w * i); } return Math.hypot(re, im); };
    const at = [220, 440, 880].map(level), off = level(660);
    for (const x of at) expect(x).toBeGreaterThan(off * 5);
  }, SLOW);
});

describe('dusud level, freeze and the cap', () => {
  it('density changes level smoothly: each doubling moves it by less than 4.5 dB, and a live sweep never jumps', () => {
    const s = source(noise());
    const levels: number[] = [];
    for (const d of [2, 4, 8, 16, 32, 64, 128, 200]) {
      const { L, R } = render(core({ density: d, size: 80, spray: 300, jitter: 0.5 }, s), 1.5);
      levels.push(db(rms(L, SR / 2) + rms(R, SR / 2)));
    }
    for (let i = 1; i < levels.length; i++) expect(Math.abs(levels[i]! - levels[i - 1]!)).toBeLessThan(4.5);
    // Sweep density from 4 to 200 over 3 s: once grains overlap (past about 20 a second, at 1.5 s), 150 ms frames
    // never step by more than 3 dB and the whole climb to 200 stays within 6 dB (grain-by-grain chance is the rest).
    const c = core({ density: 4, size: 80, spray: 300, jitter: 0.5 }, s);
    const total = Math.floor((3 * SR) / B);
    const { L } = render(c, 3, (k) => c.set('density', 4 * (50 ** (k / total))));
    const fr = 7200, frames: number[] = [];
    for (let i = 1.5 * SR; i + fr <= L.length; i += fr) frames.push(db(rms(L, i, i + fr)));
    for (let i = 1; i < frames.length; i++) expect(Math.abs(frames[i]! - frames[i - 1]!)).toBeLessThan(3);
    expect(Math.max(...frames) - Math.min(...frames)).toBeLessThan(6);
  }, SLOW);

  it('freeze holds a file: with Scan on, the pitch climbs the chirp; frozen, it stays put', () => {
    const s = source(chirp(4));
    const v = { pos: 0.1, scan: 1, size: 60, density: 40, spray: 0, jitter: 0, spread: 0 };
    const moving = render(core(v, s), 2.5).L;
    const held = render(core({ ...v, freeze: 1 }, s), 2.5).L;
    const early = (x: Float32Array) => zcHz(x, SR / 4, SR / 2), late = (x: Float32Array) => zcHz(x, 2 * SR, 2.5 * SR);
    expect(late(moving) / early(moving)).toBeGreaterThan(1.5);
    expect(Math.abs(late(held) / early(held) - 1)).toBeLessThan(0.05);
  }, SLOW);

  it('freeze holds the live ring: frozen on a 440 Hz input, a new 1 kHz input is not heard', () => {
    const feed = new LiveFeed(SR, `live${ids++}`);
    const c = core({ ...SPARSE, pos: 0.05 }, feed.source.id);
    let hz = 440, ph = 0;
    const blk = new Float32Array(B);
    const each = (k: number) => {
      if (k === Math.floor((1.5 * SR) / B)) { feed.frozen = true; hz = 1000; c.set('freeze', 1); }
      for (let j = 0; j < B; j++) { blk[j] = 0.7 * Math.sin(ph); ph += (2 * Math.PI * hz) / SR; }
      feed.write(blk);
    };
    const { L } = render(c, 3.5, each);
    for (const k of [10, 11, 12, 13]) expect(Math.abs(cents(grainHz(L, k, SR / 4, 0.2 * SR), 440))).toBeLessThan(1);
    feed.dispose();
  }, SLOW);

  it('reads a live input in tune, pitched up, without catching the writer', () => {
    const feed = new LiveFeed(SR, `live${ids++}`);
    const c = core({ ...SPARSE, pos: 0, 'pitch.semis': 12 }, feed.source.id);
    let ph = 0;
    const blk = new Float32Array(B);
    const { L } = render(c, 3, () => { for (let j = 0; j < B; j++) { blk[j] = 0.7 * Math.sin(ph); ph += (2 * Math.PI * 330) / SR; } feed.write(blk); });
    for (const k of [6, 7, 8, 9, 10]) expect(Math.abs(cents(grainHz(L, k, SR / 4, 0.2 * SR), 660))).toBeLessThan(0.5);
    const st = stats(L, SR);
    expect(st.bad).toBe(0);
    // Hitting unwritten or overwritten frames would show as jumps; a 660 Hz tone at this level moves < 0.1 a sample.
    expect(st.jump).toBeLessThan(0.1);
    feed.dispose();
  }, SLOW);

  it('caps grains per voice and across voices, and stolen grains fade instead of clicking', () => {
    const s = source(sine(60, 3, SR, 0.9));
    const c = core({ density: 200, size: 1000, 'grains.max': 8, spray: 0, jitter: 0, spread: 0 }, s);
    let most = 0;
    const { L } = render(c, 2, () => { most = Math.max(most, c.active); });
    expect(most).toBeLessThanOrEqual(8 + Math.ceil((STEAL_FRAMES / SR) * 200) + 2);
    expect(c.stolen).toBeGreaterThan(100);
    // A grain cut dead would jump by about its level (~0.3 here); the fades keep every step small.
    expect(stats(L, SR / 2).jump).toBeLessThan(0.03);
    c.dispose();
    // Across voices: never past the shared budget (plus the few still fading).
    const many = Array.from({ length: 8 }, (_, i) => core({ density: 200, size: 1000, 'grains.max': 64 }, s, { seed: i + 1 }));
    const blk = [new Float32Array(B), new Float32Array(B)];
    let top = 0;
    for (let k = 0; k < 300; k++) { for (const m of many) m.process(blk[0]!, blk[1]!); top = Math.max(top, BUDGET.active); }
    expect(top).toBeLessThanOrEqual(BUDGET.max + 16);
    for (const m of many) m.dispose();
    expect(BUDGET.active).toBe(0);
  }, SLOW);

  it('a long run stays stable: 60 s of the busiest preset neither grows nor fades, and gives its grains back', () => {
    const s = source(tone(4));
    const c = core({ ...preset('Shimmer'), scan: 0.3 }, s);
    const { L, R } = render(c, 60);
    const a = stats(L), b = stats(R);
    expect(a.bad + b.bad).toBe(0);
    expect(Math.max(a.peak, b.peak)).toBeLessThan(1);
    const first = db(rms(L, 5 * SR, 15 * SR)), last = db(rms(L, 50 * SR, 60 * SR));
    expect(Math.abs(last - first)).toBeLessThan(3);
    expect(Math.abs(a.mean)).toBeLessThan(0.001);
    c.dispose();
    expect(BUDGET.active).toBe(0);
  }, SLOW);
});

describe('dusud CPU', () => {
  it('measures the cost of one voice (printed; must be well under real time)', () => {
    const s = source(tone(4));
    const out: string[] = [];
    for (const [name, v] of [['Init', preset('Init')], ['Cloud Pad', preset('Cloud Pad')], ['Shimmer', preset('Shimmer')], ['Max grains 64', { density: 200, size: 400, 'grains.max': 64, 'pitch.rand': 12 }]] as const) {
      const c = core(v, s, { note: 67 });
      render(c, 0.5);
      const t0 = performance.now();
      render(c, 10);
      const ms = performance.now() - t0;
      const pct = (ms / 10000) * 100;
      out.push(`${name}: ${pct.toFixed(2)}% of one core (${c.active} grains)`);
      expect(pct).toBeLessThan(25);
      c.dispose();
    }
    console.log(`dusud CPU per voice (bun, 48 kHz):\n  ${out.join('\n  ')}`);
  }, SLOW);
});

afterEach(() => { for (let i = 0; i < ids; i++) dropSource(`t${i}`); });
