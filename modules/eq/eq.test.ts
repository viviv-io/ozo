// beleb tests: frequency response against analytic biquad curves, the analog match, linear phase, dynamics against a
// known envelope, mid/side and L/R placement, click-free moves, no denormals or NaNs, and CPU per band.
import { describe, expect, it } from 'bun:test';
import {
  type Band, type BelebState, analogMagnitude, autoGainDb, designBand, digitalMagnitude, dynamicGain, makeBand, parseState,
} from './design';
import { BelebDsp } from './dsp';
import { LIN_LATENCY } from './linear';

const SR = 48000;
const BLOCK = 128;

function sine(n: number, hz: number, amp = 0.25): Float32Array {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  return o;
}
function noise(n: number, amp = 0.5, seed = 1): Float32Array {
  const o = new Float32Array(n); let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; o[i] = ((x >>> 0) / 4294967296 * 2 - 1) * amp; }
  return o;
}
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / (x.length || 1)); };
const db = (x: number) => 20 * Math.log10(x);

function make(bands: Band[], over: Partial<BelebState> = {}): BelebDsp {
  const d = new BelebDsp(SR);
  d.load({ version: 1, bands, mode: 'zero', autoGain: false, outDb: 0, ...over });
  d.snap();
  return d;
}
function run(d: BelebDsp, l: Float32Array, r: Float32Array = l.slice(), key?: Float32Array, each?: (block: number) => void) {
  const L = l.slice(), R = r.slice();
  for (let i = 0, b = 0; i < L.length; i += BLOCK, b++) {
    each?.(b);
    const n = Math.min(BLOCK, L.length - i);
    d.process(L.subarray(i, i + n), R.subarray(i, i + n), n, key?.subarray(i, i + n), key?.subarray(i, i + n));
  }
  return { l: L, r: R };
}
/** Gain in dB at hz through the dsp, measured with a sine after it settles. */
function measure(d: BelebDsp, hz: number, ch: 'l' | 'r' = 'l', amp = 0.25): number {
  const n = SR / 2, x = sine(n, hz, amp);
  const skip = d.latency + SR / 8;
  const o = run(d, x)[ch];
  return db(rms(o.subarray(skip)) / rms(x.subarray(skip - d.latency, n - d.latency)));
}

/** RBJ cookbook peaking EQ written out independently, |H| at hz. */
function rbjPeak(f0: number, g: number, q: number, hz: number): number {
  const A = 10 ** (g / 40), w0 = (2 * Math.PI * f0) / SR, al = Math.sin(w0) / (2 * q), cs = Math.cos(w0);
  const b = [1 + al * A, -2 * cs, 1 - al * A], a = [1 + al / A, -2 * cs, 1 - al / A];
  const w = (2 * Math.PI * hz) / SR;
  const re = (c: number[]) => c[0]! + c[1]! * Math.cos(w) + c[2]! * Math.cos(2 * w);
  const im = (c: number[]) => -(c[1]! * Math.sin(w) + c[2]! * Math.sin(2 * w));
  return Math.hypot(re(b), im(b)) / Math.hypot(re(a), im(a));
}

describe('design', () => {
  it('cookbook bell equals the textbook RBJ formula', () => {
    const c = new Float64Array(20);
    const n = designBand({ type: 'bell', freq: 1000, q: 2, slope: 24 }, 9, SR, 'zero', c);
    for (const hz of [50, 500, 1000, 2000, 12000]) expect(Math.abs(db(digitalMagnitude(c, n, hz, SR)) - db(rbjPeak(1000, 9, 2, hz)))).toBeLessThan(1e-6);
  });

  it('analog match follows the analog curve where the cookbook cramps', () => {
    const c = new Float64Array(20);
    const b = { type: 'bell' as const, freq: 15000, q: 1, slope: 24 as const };
    const nz = designBand(b, 12, SR, 'zero', c);
    const zero = (hz: number) => db(digitalMagnitude(c, nz, hz, SR));
    const ca = new Float64Array(20);
    const na = designBand(b, 12, SR, 'analog', ca);
    const ana = (hz: number) => db(digitalMagnitude(ca, na, hz, SR));
    const ref = (hz: number) => db(analogMagnitude('bell', 15000, 12, 1, 24, hz));
    // At the band's frequency both are exact; between there and Nyquist the analog match is much closer.
    expect(Math.abs(ana(15000) - 12)).toBeLessThan(0.05);
    let errZ = 0, errA = 0;
    for (let hz = 8000; hz <= 22000; hz += 500) { errZ = Math.max(errZ, Math.abs(zero(hz) - ref(hz))); errA = Math.max(errA, Math.abs(ana(hz) - ref(hz))); }
    expect(errA).toBeLessThan(1.5);
    expect(errZ).toBeGreaterThan(3);
    // And at low frequencies they agree with each other and the analog curve.
    for (const hz of [100, 1000]) expect(Math.abs(ana(hz) - ref(hz))).toBeLessThan(0.1);
  });

  it('analog match: shelves, cuts and band types stay within 0.5 dB of analog below 10 kHz', () => {
    const c = new Float64Array(20);
    const cases: [Band['type'], number, number, number][] = [['lowShelf', 200, 9, 0.7071], ['highShelf', 3000, -9, 0.7071], ['lowCut', 80, 0, 0.7071], ['highCut', 6000, 0, 0.7071], ['bell', 400, -6, 4]];
    for (const [type, f, g, q] of cases) {
      const n = designBand({ type, freq: f, q, slope: 24 }, g, SR, 'analog', c);
      for (const hz of [30, 100, 300, 1000, 3000, 9000]) {
        const want = db(analogMagnitude(type, f, g, q, 24, hz));
        if (want < -40) continue;
        expect(Math.abs(db(digitalMagnitude(c, n, hz, SR)) - want)).toBeLessThan(0.5);
      }
    }
  });

  it('cut slopes: 12, 24 and 48 dB/oct an octave and two past the corner', () => {
    for (const slope of [12, 24, 48] as const) {
      const at = (hz: number) => db(analogMagnitude('lowCut', 1000, 0, 0.7071, slope, hz));
      expect(Math.abs(at(1000) + 3.01)).toBeLessThan(0.05);
      expect(Math.abs(at(250) - at(125) - slope)).toBeLessThan(0.3);
    }
  });

  it('parses junk into a sane state, at most 16 bands with unique ids', () => {
    const s = parseState({ bands: Array.from({ length: 20 }, () => ({ id: 3, freq: 'x', gain: 99, type: 'nope' })), mode: 'weird', outDb: -1000 });
    expect(s.bands).toHaveLength(16);
    expect(new Set(s.bands.map((b) => b.id)).size).toBe(16);
    expect(s.bands[0]!.gain).toBe(30);
    expect(s.bands[0]!.type).toBe('bell');
    expect(s.mode).toBe('zero');
    expect(s.outDb).toBe(-36);
    expect(parseState('{').bands).toEqual([]);
  });

  it('gain computer: threshold, ratio, range and soft knee', () => {
    const d = { threshold: -30, ratio: 4, range: -12 };
    expect(dynamicGain(-50, d)).toBe(0);
    expect(dynamicGain(-20, d)).toBeCloseTo(-7.5, 6); // 10 dB over x (1 - 1/4)
    expect(dynamicGain(0, d)).toBe(-12);              // clamped to the range
    expect(dynamicGain(-20, { ...d, range: 12 })).toBeCloseTo(7.5, 6);
    expect(dynamicGain(-30, d)).toBeLessThan(0);      // inside the knee: a little
    expect(dynamicGain(-30, d)).toBeGreaterThan(-1);
  });
});

describe('processing', () => {
  it('flat with no bands; output gain is exact', () => {
    expect(Math.abs(measure(make([]), 1000))).toBeLessThan(0.01);
    expect(Math.abs(measure(make([], { outDb: -6 }), 1000) + 6)).toBeLessThan(0.01);
  });

  it('measured response matches the analytic biquad curve (zero latency and analog match)', () => {
    const bands = [makeBand(0, 'bell', 1000, 8), { ...makeBand(1, 'lowCut', 60), slope: 24 as const }, makeBand(2, 'highShelf', 6000, -5)];
    for (const mode of ['zero', 'analog'] as const) {
      const d = make(bands, { mode });
      for (const hz of [40, 100, 700, 1000, 3000, 9000, 16000]) {
        let want = 0;
        const c = new Float64Array(20);
        for (const b of bands) { const n = designBand(b, b.gain, SR, mode, c); want += db(digitalMagnitude(c, n, hz, SR)); }
        expect(Math.abs(measure(d, hz) - want)).toBeLessThan(0.1);
        d.reset();
      }
    }
  });

  it('linear phase: the analog curve, a symmetric impulse, and the stated latency', () => {
    const bands = [makeBand(0, 'bell', 1000, 8), makeBand(1, 'highShelf', 8000, -6)];
    const d = make(bands, { mode: 'linear' });
    expect(d.latency).toBe(LIN_LATENCY);
    for (const hz of [200, 1000, 4000, 12000]) expect(Math.abs(measure(d, hz) - (db(analogMagnitude('bell', 1000, 8, 1, 24, hz)) + db(analogMagnitude('highShelf', 8000, -6, 0.7071, 24, hz))))).toBeLessThan(0.3);
    const d2 = make(bands, { mode: 'linear' });
    const imp = new Float32Array(LIN_LATENCY * 3); imp[0] = 1;
    const out = run(d2, imp).l;
    let peakAt = 0;
    for (let i = 0; i < out.length; i++) if (Math.abs(out[i]!) > Math.abs(out[peakAt]!)) peakAt = i;
    expect(peakAt).toBe(LIN_LATENCY);
    for (let k = 1; k < 1500; k += 37) expect(Math.abs(out[LIN_LATENCY + k]! - out[LIN_LATENCY - k]!)).toBeLessThan(1e-5);
  });

  it('placement: a left band leaves the right alone; mid and side bands act on M and S only', () => {
    const left = make([{ ...makeBand(0, 'bell', 1000, 12), place: 'left' }]);
    expect(measure(left, 1000, 'l')).toBeGreaterThan(11.5);
    left.reset();
    expect(Math.abs(measure(left, 1000, 'r'))).toBeLessThan(0.05);
    // A mono (mid only) signal through a side band is untouched; through a mid band it is boosted.
    const side = make([{ ...makeBand(0, 'bell', 1000, 12), place: 'side' }]);
    expect(Math.abs(measure(side, 1000))).toBeLessThan(0.05);
    const mid = make([{ ...makeBand(0, 'bell', 1000, 12), place: 'mid' }]);
    expect(Math.abs(measure(mid, 1000) - 12)).toBeLessThan(0.1);
    // A pure side signal (r = -l) through the side band is boosted on both channels, still out of phase.
    const s2 = make([{ ...makeBand(0, 'bell', 1000, 12), place: 'side' }]);
    const x = sine(SR / 2, 1000); const neg = x.map((v) => -v);
    const o = run(s2, x, neg);
    expect(Math.abs(db(rms(o.l.subarray(SR / 8)) / rms(x.subarray(SR / 8))) - 12)).toBeLessThan(0.1);
    expect(Math.abs(o.l[SR / 4]! + o.r[SR / 4]!)).toBeLessThan(1e-5);
  });

  it('linear phase with mid/side matches the zero-latency result in magnitude', () => {
    const bands = [{ ...makeBand(0, 'bell', 2000, 9), place: 'side' as const }, { ...makeBand(1, 'lowShelf', 150, 4), place: 'mid' as const }];
    const x = sine(SR, 2000), neg = x.map((v) => -v * 0.5);
    const a = run(make(bands, { mode: 'zero' }), x, neg), b = run(make(bands, { mode: 'linear' }), x, neg);
    const from = SR / 2;
    expect(Math.abs(db(rms(a.l.subarray(from)) / rms(b.l.subarray(from))))).toBeLessThan(0.3);
    expect(Math.abs(db(rms(a.r.subarray(from)) / rms(b.r.subarray(from))))).toBeLessThan(0.3);
  });

  it('dynamics: settles where the gain computer says and moves with the attack time constant', () => {
    // Threshold -30 dBFS, ratio 4, range -12. A 1 kHz tone at -40 then -15 dBFS (15 over: 11.25 dB of cut).
    const band: Band = { ...makeBand(0, 'bell', 1000, 0), dyn: { on: true, threshold: -30, ratio: 4, range: -12, attack: 20, release: 200, source: 'self' } };
    const d = make([band]);
    const quiet = sine(SR / 2, 1000, 10 ** (-40 / 20)), loud = sine(SR, 1000, 10 ** (-15 / 20));
    run(d, quiet);
    expect(Math.abs(d.meter.dyn[0]!)).toBeLessThan(0.05);
    // Step to loud and sample the dynamic gain every block.
    const trace: number[] = [];
    run(d, loud, loud.slice(), undefined, () => trace.push(d.meter.dyn[0]!));
    const want = dynamicGain(-15, band.dyn);
    expect(want).toBeCloseTo(-11.25, 3);
    expect(Math.abs(trace[trace.length - 1]! - want)).toBeLessThan(0.3);
    // The measured output level agrees with the meter (the meter is the gain actually applied).
    const o = run(d, loud.subarray(0, SR / 4)).l;
    expect(Math.abs(db(rms(o) / rms(loud.subarray(0, SR / 4))) - d.meter.dyn[0]!)).toBeLessThan(0.3);
    // 63% of the way at about the attack time (detector's 5 ms RMS adds a little).
    const t63 = trace.findIndex((g) => g <= want * 0.63) * BLOCK / SR * 1000;
    expect(t63).toBeGreaterThan(10);
    expect(t63).toBeLessThan(45);
    // Back to quiet: releases to 0.
    run(d, sine(SR * 2, 1000, 10 ** (-40 / 20)));
    expect(Math.abs(d.meter.dyn[0]!)).toBeLessThan(0.1);
  });

  it('dynamics: the band only hears its own frequency; an external key drives it instead', () => {
    const band: Band = { ...makeBand(0, 'bell', 4000, 0), q: 2, dyn: { on: true, threshold: -30, ratio: 10, range: -9, attack: 5, release: 100, source: 'self' } };
    const d = make([band]);
    run(d, sine(SR, 100, 0.5)); // loud, but far from 4 kHz
    expect(Math.abs(d.meter.dyn[0]!)).toBeLessThan(0.3);
    const ext = make([{ ...band, freq: 100, dyn: { ...band.dyn, source: 'external' } }]);
    run(ext, sine(SR, 100, 0.01), undefined, sine(SR, 100, 0.5)); // quiet input, loud key at the band's frequency
    expect(ext.meter.dyn[0]!).toBeLessThan(-8.5);
  });

  it('upward range lifts when loud', () => {
    const d = make([{ ...makeBand(0, 'highShelf', 3000, 0), dyn: { on: true, threshold: -40, ratio: 2, range: 6, attack: 5, release: 100, source: 'self' } }]);
    run(d, sine(SR, 8000, 0.3));
    expect(d.meter.dyn[0]!).toBeGreaterThan(5.5);
  });

  it('click-free: sweeping gain, frequency and Q and toggling a band never steps the signal', () => {
    const x = sine(SR * 2, 700, 0.5);
    // The reference: the loudest steady state the run passes through (+18 dB bell at 1 kHz), held still.
    const held = run(make([makeBand(0, 'bell', 1000, 18)]), x).l;
    const maxD2 = (y: Float32Array) => { let m = 0; for (let i = 2; i < y.length; i++) m = Math.max(m, Math.abs(y[i]! - 2 * y[i - 1]! + y[i - 2]!)); return m; };
    const d = make([makeBand(0, 'bell', 1000, 0)]);
    const moved = run(d, x, undefined, undefined, (b) => {
      if (b === 100) d.setBand({ ...makeBand(0, 'bell', 1000, 18) });
      if (b === 200) d.setBand({ ...makeBand(0, 'bell', 300, 18), q: 6 });
      if (b === 300) d.setBand({ ...makeBand(0, 'bell', 300, 18), q: 6, on: false });
      if (b === 400) d.setBand({ ...makeBand(0, 'lowCut', 300, 0) });
      if (b === 500) d.setMode('linear');
      if (b === 600) d.setMode('analog');
    }).l;
    expect(maxD2(moved)).toBeLessThan(maxD2(held) * 1.5);
  });

  it('no NaNs or denormals: 16 bands at extremes on loud noise, then silence decays to exact zero', () => {
    const bands = Array.from({ length: 16 }, (_, i) => ({ ...makeBand(i, (['bell', 'lowShelf', 'highShelf', 'lowCut', 'highCut', 'notch', 'bandPass', 'tilt'] as const)[i % 8], 20 * 2 ** (i * 0.65), i % 2 ? 30 : -30), q: i % 3 ? 40 : 0.025, slope: 48 as const, place: (['stereo', 'mid', 'side', 'left', 'right'] as const)[i % 5], dyn: { on: true, threshold: -80, ratio: 100, range: i % 2 ? 30 : -30, attack: 0.1, release: 5, source: 'self' as const } }));
    for (const mode of ['zero', 'analog', 'linear'] as const) {
      const d = make(bands, { mode });
      const o = run(d, noise(SR * 2, 0.9, 3), noise(SR * 2, 0.9, 4));
      expect(o.l.every(Number.isFinite) && o.r.every(Number.isFinite)).toBe(true);
      const tail = run(d, new Float32Array(SR * 6));
      const end = tail.l.subarray(tail.l.length - 4800);
      expect(end.every((v) => v === 0 || Math.abs(v) > 1e-30)).toBe(true); // no subnormal floats
      expect(Math.max(...end.map(Math.abs))).toBeLessThan(1e-6);
    }
  }, 60_000);

  it('auto-gain cancels a broad boost for pink noise', () => {
    const s: BelebState = { version: 1, bands: [makeBand(0, 'bell', 1000, 6)], mode: 'zero', autoGain: true, outDb: 0 };
    s.bands[0]!.q = 0.3;
    const g = autoGainDb(s, SR);
    expect(g).toBeLessThan(-2);
    expect(g).toBeGreaterThan(-6);
    expect(autoGainDb({ ...s, bands: [] }, SR)).toBeCloseTo(0, 6);
  });
});

describe('cpu', () => {
  it('per band, zero latency and linear (printed for the README)', () => {
    const pct = (bands: Band[], mode: 'zero' | 'analog' | 'linear') => {
      const d = make(bands, { mode });
      const L = noise(BLOCK, 0.3, 5), R = noise(BLOCK, 0.3, 6);
      for (let i = 0; i < 300; i++) d.process(L, R, BLOCK);
      const blocks = Math.ceil((2 * SR) / BLOCK), t0 = performance.now();
      for (let i = 0; i < blocks; i++) d.process(L, R, BLOCK);
      return ((performance.now() - t0) / 2000) * 100;
    };
    const one = [makeBand(0, 'bell', 1000, 6)];
    const sixteen = Array.from({ length: 16 }, (_, i) => makeBand(i, 'bell', 50 * 1.4 ** i, 3));
    const dyn16 = sixteen.map((b) => ({ ...b, dyn: { ...b.dyn, on: true, threshold: -40 } }));
    const r = {
      empty: pct([], 'zero'), oneBell: pct(one, 'zero'), sixteen: pct(sixteen, 'zero'), sixteenDyn: pct(dyn16, 'zero'),
      sixteenDynAnalog: pct(dyn16, 'analog'), linear16: pct(sixteen, 'linear'), linear16Dyn: pct(dyn16, 'linear'),
    };
    console.log('beleb CPU % of one core at 48 kHz:', Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.toFixed(2)])));
    expect(r.sixteenDyn).toBeLessThan(25); // generous: the machine is often loaded
  }, 60_000);
});
