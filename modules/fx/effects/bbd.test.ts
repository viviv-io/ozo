import { describe, expect, it } from 'bun:test';
import { SYNC_LABELS } from '../core';
import { SR, cpuPercent, effectContract, finite, impulse, make, maxSecondDiff, maxed, mean, noise, peak, rms, run, sine } from '../testkit';
import { BBD, BBD_PARAMS, BBD_PRESETS, BBD_STAGES } from './bbd';

effectContract(BBD);

const argmax = (x: Float32Array, from = 0, to = x.length): number => {
  let m = -1, k = from; for (let i = from; i < to; i++) if (Math.abs(x[i]!) > m) { m = Math.abs(x[i]!); k = i; } return k;
};
const energy = (x: Float32Array, from = 0, to = x.length): number => { let s = 0; for (let i = from; i < to; i++) s += x[i]! ** 2; return s; };
const syncIndex = (label: string): number => SYNC_LABELS.indexOf(label) + 1;
const stageIdx = (n: number): number => (BBD_STAGES as readonly number[]).indexOf(n);
/** A clean, single-repeat chip for measurements: no feedback, wobble, hiss or age. */
const clean = { feedback: 0, modDepth: 0, noise: 0, age: 0 };
const db = (x: number): number => 10 * Math.log10(Math.max(1e-30, x));

/** Share of a window's energy above `hz`, from a Hann-windowed FFT (radix 2; the window is zero-padded). */
function shareAbove(x: Float32Array, hz: number): number {
  let n = 1; while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2;
      const tr = re[b]! * wr - im[b]! * wi, ti = re[b]! * wi + im[b]! * wr;
      re[b] = re[a]! - tr; im[b] = im[a]! - ti; re[a]! += tr; im[a]! += ti;
    }
  }
  let hi = 0, all = 0; const cut = Math.round((hz / SR) * n);
  for (let k = 1; k < n / 2; k++) { const p = re[k]! ** 2 + im[k]! ** 2; all += p; if (k >= cut) hi += p; }
  return hi / all;
}

/** Least-squares fit of a sine at `hz`; returns [energy of the fit, energy of the rest]. */
function splitTone(x: Float32Array, hz: number): [number, number] {
  let ss = 0, sc = 0, cc = 0, xs = 0, xc = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 2 * Math.PI * hz * i / SR, s = Math.sin(w), c = Math.cos(w);
    ss += s * s; cc += c * c; sc += s * c; xs += x[i]! * s; xc += x[i]! * c;
  }
  const det = ss * cc - sc * sc, a = (xs * cc - xc * sc) / det, b = (xc * ss - xs * sc) / det;
  let fit = 0, rest = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 2 * Math.PI * hz * i / SR, f = a * Math.sin(w) + b * Math.cos(w);
    fit += f * f; rest += (x[i]! - f) ** 2;
  }
  return [fit, rest];
}

/** Zero crossings per second of a window (upward), a frequency estimate. */
function zcHz(x: Float32Array, from: number, to: number): number {
  let c = 0, first = -1, last = -1;
  for (let i = from + 1; i < to; i++) if (x[i - 1]! < 0 && x[i]! >= 0) { c++; if (first < 0) first = i; last = i; }
  return c > 1 ? ((c - 1) * SR) / (last - first) : 0;
}

// Clock vectors: clock = stages / (2 * time). Drafted by the local model (qwen3:8b); its clocks were right, its
// "nyquist" column was wrong (it gave the host's 24 kHz), so the chip's Nyquist is recomputed here as clock / 2.
const CLOCK_VECTORS = [
  { stages: 512, ms: 5, clock: 51200 }, { stages: 512, ms: 50, clock: 5120 }, { stages: 1024, ms: 50, clock: 10240 },
  { stages: 2048, ms: 500, clock: 2048 }, { stages: 4096, ms: 50, clock: 40960 }, { stages: 4096, ms: 500, clock: 4096 },
];

describe('bbd', () => {
  it('clock vectors: the chip Nyquist (clock / 2) falls as time grows', () => {
    for (const v of CLOCK_VECTORS) expect(v.stages / (2 * v.ms / 1000)).toBeCloseTo(v.clock, 6);
    const ny = CLOCK_VECTORS.filter((v) => v.stages === 4096).map((v) => v.clock / 2);
    expect(ny[0]!).toBeGreaterThan(ny[1]!);
  });

  it('the echo arrives within 1% of the set time (5, 100, 600 ms, and 1/8 at 120 BPM)', () => {
    const cases: [number, number][] = [[5, 512], [5, 1024], [100, 1024], [100, 4096], [600, 2048], [600, 4096]];
    for (const [ms, st] of cases) {
      const out = run(make(BBD, { ...clean, time: ms, stages: stageIdx(st) }), impulse(SR));
      const got = argmax(out.l) / 48;
      console.log(`  time ${ms} ms, ${st} stages: echo peak at ${got.toFixed(2)} ms (${((got / ms - 1) * 100).toFixed(2)}%)`);
      expect(Math.abs(got / ms - 1)).toBeLessThanOrEqual(0.01);
    }
    const d = make(BBD, { ...clean, sync: syncIndex('1/8') });
    d.setTempo!(120); d.snap!();
    const got = argmax(run(d, impulse(SR)).l);
    console.log(`  1/8 at 120 BPM: ${got} samples (expected 12000)`);
    expect(Math.abs(got / 12000 - 1)).toBeLessThanOrEqual(0.01);
  });

  it('longer times are darker (energy above 5 kHz, 50 ms vs 500 ms)', () => {
    const burst = noise(SR * 2, 0.3, 5); burst.fill(0, SR / 20);
    const frac = (ms: number): number => {
      const out = run(make(BBD, { ...clean, time: ms, stages: stageIdx(4096) }), burst).l;
      const at = Math.round(ms * 48), echo = out.subarray(at - 200, at + SR / 20 + 2000);
      return shareAbove(echo, 5000);
    };
    const short = frac(50), long = frac(500);
    console.log(`  share above 5 kHz: 50 ms ${db(short).toFixed(1)} dB, 500 ms ${db(long).toFixed(1)} dB`);
    expect(short).toBeGreaterThan(30 * long);
  });

  it('more stages at a fixed time keep more highs (100 ms, 512 vs 4096 stages)', () => {
    const burst = noise(SR, 0.3, 6); burst.fill(0, SR / 20);
    const frac = (st: number): number => {
      const out = run(make(BBD, { ...clean, time: 100, stages: stageIdx(st) }), burst).l;
      const echo = out.subarray(4600, 4800 + SR / 20 + 2000);
      return shareAbove(echo, 2000);
    };
    const few = frac(512), many = frac(4096);
    console.log(`  share above 2 kHz at 100 ms: 512 stages ${db(few).toFixed(1)} dB, 4096 stages ${db(many).toFixed(1)} dB`);
    expect(many).toBeGreaterThan(10 * few);
  });

  it('moving the time bends the pitch without zipper steps', () => {
    const d = make(BBD, { ...clean, time: 20, stages: stageIdx(512) });
    const x = sine(SR * 2, 500, 0.4);
    const out = run(d, x, undefined, (b) => { if (b === Math.round(SR / 128)) d.setParam('time', 40); }).l;
    const steady = zcHz(out, SR / 2, SR - 100);
    // While the clock slows the delay grows, so the echo plays flat.
    const during = zcHz(out, SR + 1200, SR + 1200 + 2400);
    const after = zcHz(out, SR + SR / 2, SR * 2);
    console.log(`  pitch: steady ${steady.toFixed(1)} Hz, during the glide ${during.toFixed(1)} Hz, after ${after.toFixed(1)} Hz`);
    expect(Math.abs(steady - 500)).toBeLessThan(3);
    expect(during).toBeLessThan(490);
    expect(Math.abs(after - 500)).toBeLessThan(3);
    const held = maxSecondDiff(out.subarray(SR / 2, SR)), moving = maxSecondDiff(out.subarray(SR, SR * 2));
    console.log(`  second difference: held ${held.toFixed(4)}, moving ${moving.toFixed(4)}`);
    expect(moving).toBeLessThan(held * 1.3);
  });

  it('the compander lowers the hiss floor and keeps the level of the echo', () => {
    const tone = sine(SR * 3, 300, 0.25); tone.fill(0, SR); // one second of tone, then silence
    const measure = (cm: number) => {
      const out = run(make(BBD, { feedback: 0, modDepth: 0, noise: 1, age: 0.5, time: 100, stages: stageIdx(4096), compander: cm }), tone).l;
      return { echo: rms(out.subarray(SR / 2, SR)), floor: rms(out.subarray(SR * 2, SR * 3)) };
    };
    const on = measure(1), off = measure(0);
    console.log(`  echo ${db(on.echo ** 2).toFixed(1)} dB on, ${db(off.echo ** 2).toFixed(1)} dB off; floor ${db(on.floor ** 2).toFixed(1)} dB on, ${db(off.floor ** 2).toFixed(1)} dB off`);
    expect(Math.abs(db(on.echo ** 2) - db(off.echo ** 2))).toBeLessThan(2);
    expect(db(off.floor ** 2) - db(on.floor ** 2)).toBeGreaterThan(20);
  });

  it('the expander restores dynamics: output follows input within 2 dB across 40 dB of level', () => {
    const gains: number[] = [];
    for (const lv of [-6, -20, -46]) {
      const amp = 10 ** (lv / 20);
      const out = run(make(BBD, { ...clean, time: 50, stages: stageIdx(2048) }), sine(SR, 300, amp)).l;
      gains.push(db(rms(out.subarray(SR / 2)) ** 2) - db((amp * amp) / 2));
    }
    console.log(`  echo minus input: ${gains.map((g) => g.toFixed(2)).join(', ')} dB (at -6, -20, -46 dB)`);
    for (const g of gains) expect(Math.abs(g - gains[0]!)).toBeLessThan(2);
    expect(Math.abs(gains[0]!)).toBeLessThan(2);
  });

  it('self-oscillates at max feedback, stays under 2 for 10 s, and dies once feedback drops', () => {
    const d = make(BBD, { time: 250, feedback: 1.2 });
    const burst = noise(SR * 10, 0.5, 9); burst.fill(0, SR / 10);
    const out = run(d, burst, burst.slice());
    const p = Math.max(peak(out.l), peak(out.r)), still = rms(out.l.subarray(SR * 9));
    console.log(`  runaway: peak ${p.toFixed(3)}, rms in the last second ${still.toFixed(3)}`);
    expect(finite(out.l) && finite(out.r)).toBe(true);
    expect(p).toBeLessThan(2);
    expect(still).toBeGreaterThan(0.05);
    d.setParam('feedback', 0.3);
    const tail = run(d, new Float32Array(SR * 6)).l;
    console.log(`  after feedback 0.3: rms of the last second ${rms(tail.subarray(SR * 5)).toExponential(2)}`);
    expect(rms(tail.subarray(SR * 5))).toBeLessThan(0.002);
  });

  it('no NaN and no DC with loud noise at default settings', () => {
    const out = run(make(BBD), noise(SR * 3, 0.9, 12), noise(SR * 3, 0.9, 13));
    expect(finite(out.l) && finite(out.r)).toBe(true);
    expect(Math.abs(mean(out.l.subarray(SR)))).toBeLessThan(0.01);
  });

  it('aliasing: a high sine folds back at long times, not at short ones (measured)', () => {
    const hz = 2000;
    const alias = (ms: number, st: number): number => {
      const out = run(make(BBD, { ...clean, time: ms, stages: stageIdx(st) }), sine(SR * 2, hz, 0.5)).l;
      const [fit, rest] = splitTone(out.subarray(SR, SR * 2), hz);
      return rest / (fit + rest);
    };
    const short = alias(10, 1024), long = alias(300, 4096);
    console.log(`  alias + distortion share for a 2 kHz sine: 10 ms on 1024 stages ${db(short).toFixed(1)} dB, 300 ms on 4096 stages ${db(long).toFixed(1)} dB`);
    expect(long).toBeGreaterThan(10 * short);
  });

  it('ping-pong alternates sides', () => {
    // A short burst, not an impulse: a compander treats a lone click as near-silence.
    const burst = noise(SR, 0.5, 31); burst.fill(0, 480);
    const out = run(make(BBD, { time: 100, feedback: 0.7, pingpong: 1, modDepth: 0, noise: 0, age: 0, stages: stageIdx(4096) }), burst);
    const t = 4800, w = 700;
    const eL = (k: number) => energy(out.l, k * t - 100, k * t + w), eR = (k: number) => energy(out.r, k * t - 100, k * t + w);
    expect(eL(1)).toBeGreaterThan(100 * eR(1));
    expect(eR(2)).toBeGreaterThan(100 * eL(2));
    expect(eL(3)).toBeGreaterThan(100 * eR(3));
    expect(eR(4)).toBeGreaterThan(100 * eL(4));
  });

  it('modulation moves the echo (chorus wobble)', () => {
    const x = sine(SR, 440, 0.5);
    const still = run(make(BBD, { ...clean, time: 8, stages: 1 }), x).l;
    const wob = run(make(BBD, { ...clean, time: 8, stages: 1, modDepth: 0.6, modRate: 1 }), x).l;
    let diff = 0; for (let i = SR / 2; i < SR; i++) diff += (still[i]! - wob[i]!) ** 2;
    expect(Math.sqrt(diff / (SR / 2))).toBeGreaterThan(0.05);
  });

  it('changing stages mid-sine does not click', () => {
    const d = make(BBD, { ...clean, time: 50, stages: stageIdx(2048) });
    const out = run(d, sine(SR * 2, 220, 0.4), undefined, (b) => { if (b === 400) d.setParam('stages', stageIdx(4096)); }).l;
    expect(finite(out)).toBe(true);
    expect(maxSecondDiff(out, SR / 2)).toBeLessThan(0.02);
  });

  it('presets are all in range, distinct, and run bounded', () => {
    const names = new Set<string>();
    for (const p of BBD_PRESETS) {
      names.add(p.name);
      expect(p.why.length).toBeGreaterThan(20);
      for (const [id, v] of Object.entries(p.values)) {
        const spec = BBD_PARAMS.find((s) => s.id === id);
        expect(spec).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(spec!.min); expect(v).toBeLessThanOrEqual(spec!.max);
      }
      const out = run(make(BBD, p.values), noise(SR * 3, 0.5, 21), noise(SR * 3, 0.5, 22));
      expect(finite(out.l) && finite(out.r)).toBe(true);
      expect(Math.max(peak(out.l), peak(out.r))).toBeLessThan(2);
    }
    expect(names.size).toBe(BBD_PRESETS.length);
  });

  it('reset clears the line', () => {
    const d = make(BBD, { time: 100, feedback: 0.8, noise: 0 });
    run(d, noise(SR, 0.5));
    d.reset();
    expect(peak(run(d, new Float32Array(SR)).l)).toBeLessThan(1e-6);
  });

  it('reports CPU', () => {
    const def = cpuPercent(BBD), max = cpuPercent(BBD, maxed(BBD));
    // Process CPU time too (less affected by other loads than wall-clock).
    const cpuTime = (values: Record<string, number>): number => {
      const d = make(BBD, values), L = noise(128, 0.3, 3), R = noise(128, 0.3, 4), blocks = Math.ceil((2 * SR) / 128);
      for (let b = 0; b < 200; b++) d.process(L, R, 128);
      const t0 = process.cpuUsage(); for (let b = 0; b < blocks; b++) d.process(L, R, 128); const t = process.cpuUsage(t0);
      return ((t.user + t.system) / 1000 / 2000) * 100;
    };
    const short = cpuPercent(BBD, { time: 3, stages: stageIdx(4096) });
    console.log(`CPU bbd (wall): ${def.toFixed(2)}% default, ${max.toFixed(2)}% max, ${short.toFixed(2)}% fastest clock; process CPU: ${cpuTime({}).toFixed(2)}% default, ${cpuTime(maxed(BBD)).toFixed(2)}% max`);
    expect(Number.isFinite(max)).toBe(true);
  });
});
