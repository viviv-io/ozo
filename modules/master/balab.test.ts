// balab's tests. Portable like the module: they import only the worklet file (the same code the browser runs) and
// Node built-ins, so every site runs them on its own copy.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BalabDsp, MeterDsp, BALAB_VERSION, linToDb } from './balab.worklet.js';

const HERE = import.meta.dir;
const RATES = [44100, 48000];

/** An independent true-peak reference: 16x oversampling with a long (1024-tap) windowed sinc. */
function refTruePeak(x: Float32Array): number {
  const L = 16, N = 1024, c = (N - 1) / 2, h = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const t = (n - c) / L, s = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1)) + 0.08 * Math.cos((4 * Math.PI * n) / (N - 1));
    h[n] = s * w;
  }
  let max = 0;
  for (let i = N / L; i < x.length; i++) {
    for (let p = 0; p < L; p++) {
      let y = 0;
      for (let j = 0; j < N / L; j++) y += h[p + L * j]! * x[i - j]!;
      if (Math.abs(y) > max) max = Math.abs(y);
    }
  }
  return linToDb(max);
}

type Gen = (i: number, fs: number) => [number, number];
function run(fs: number, seconds: number, gen: Gen, o: Record<string, unknown> = {}) {
  const d = new BalabDsp(fs, o); d.metering = o.meter !== false;
  const n = Math.floor(fs * seconds), L = new Float32Array(n), R = new Float32Array(n);
  const iL = new Float32Array(128), iR = new Float32Array(128), oL = new Float32Array(128), oR = new Float32Array(128);
  const t0 = performance.now();
  for (let b = 0; b < n; b += 128) {
    for (let i = 0; i < 128; i++) { const [l, r] = gen(b + i, fs); iL[i] = l; iR[i] = r; }
    d.process([iL, iR], [oL, oR], 128);
    L.set(oL.subarray(0, Math.min(128, n - b)), b); R.set(oR.subarray(0, Math.min(128, n - b)), b);
  }
  const ms = performance.now() - t0;
  return { d, L, R, cpu: ms / 1000 / seconds };
}

let seed = 1;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
// Worst cases: far too hot, inter-sample peaks, heavy bass, transients after silence.
const SOURCES: Record<string, Gen> = {
  'square 110 Hz at +12 dBFS': (i, fs) => { const v = 4 * Math.sign(Math.sin((2 * Math.PI * 110 * i) / fs)); return [v, v]; },
  'fs/4 at 45° (inter-sample), +6 dBFS': (i) => { const v = 2 * Math.sin((Math.PI / 2) * i + Math.PI / 4); return [v, -v]; },
  'saw 7 kHz +6 dBFS': (i, fs) => { const v = 2 * (((7000 * i) / fs) % 1) * 2 - 2; return [v, v]; },
  'kick bursts 50 Hz after silence, +9 dBFS': (i, fs) => { const t = (i / fs) % 0.5, v = t < 0.15 ? 2.8 * Math.sin(2 * Math.PI * 50 * t) * Math.exp(-t * 20) : 0; return [v, v]; },
  'noise at +3 dBFS': () => [1.4 * rnd(), 1.4 * rnd()],
};

describe('balab: no sample over the ceiling', () => {
  for (const fs of RATES) for (const [name, gen] of Object.entries(SOURCES)) {
    test(`${name} at ${fs} Hz: true peak ≤ -1 dBTP (16x reference)`, () => {
      const { d, L, R } = run(fs, 4, gen, { target: -14 });
      const ref = Math.max(refTruePeak(L), refTruePeak(R));
      expect(ref).toBeLessThanOrEqual(-1);
      expect(d.report().tp).toBeLessThanOrEqual(-1);
    });
  }
});

describe('balab: loudness follower', () => {
  for (const fs of RATES) for (const [start, target] of [[-30, -16], [-18, -16], [-4, -16], [-24, -14], [-6, -14]] as const) {
    test(`noise at ${start} LUFS settles on ${target} ±1 LU at ${fs} Hz`, () => {
      const amp = 10 ** ((start + 0.691 - 3) / 20) * Math.sqrt(3); // uniform noise, two channels
      const { d } = run(fs, 30, () => [amp * rnd(), amp * rnd()], { target });
      const s = d.report().s;
      expect(Math.abs(s - target)).toBeLessThanOrEqual(1);
    });
  }
  test('never pumps: the gain moves at most 1 dB/s up and 3 dB/s down', () => {
    const d = new BalabDsp(48000, { target: -16 });
    const i = new Float32Array(128), o1 = new Float32Array(128), o2 = new Float32Array(128);
    let prev = d.gainDb, worstUp = 0, worstDown = 0;
    for (let b = 0; b < 48000 * 20 / 128; b++) {
      const loud = b % 3000 < 1500 ? 0.5 : 0.02; // 8 s loud / 8 s quiet
      for (let k = 0; k < 128; k++) i[k] = loud * rnd();
      d.process([i, i], [o1, o2], 128);
      if (b % 375 === 0) { const dg = d.gainDb - prev; worstUp = Math.max(worstUp, dg); worstDown = Math.min(worstDown, dg); prev = d.gainDb; }
    }
    expect(worstUp).toBeLessThanOrEqual(1.01);
    expect(worstDown).toBeGreaterThanOrEqual(-3.01);
  });
  test('silence leaves the gain alone', () => {
    const { d } = run(48000, 10, () => [0, 0], { target: -16, trim: -3 });
    expect(d.gainDb).toBe(-3);
  });
});

describe('balab: clean starts and stops', () => {
  for (const fs of RATES) test(`a faded sine in and out adds no clicks at ${fs} Hz`, () => {
    const { d } = run(fs, 6, (i, fs) => {
      const t = i / fs, env = Math.min(1, t / 0.05, Math.max(0, (5 - t) / 0.05));
      const v = env * 0.9 * Math.sin((2 * Math.PI * 220 * i) / fs); return [v, v];
    });
    expect(d.report().clicks).toBe(0);
    expect(d.report().clips).toBe(0);
  });
});

describe('balab: meter', () => {
  test('997 Hz sine at -20 dBFS in both channels reads -20 LUFS', () => {
    const m = new MeterDsp(48000), n = 48000 * 5, x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.1 * Math.sin((2 * Math.PI * 997 * i) / 48000);
    m.process([x, x], n);
    expect(Math.abs(m.report().i + 20)).toBeLessThan(0.05);
  });
  test('fs/4 at 45° reads 0 dBTP (sample peak -3 dBFS)', () => {
    const m = new MeterDsp(48000), n = 48000, x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin((Math.PI / 2) * i + Math.PI / 4);
    m.process([x], n);
    expect(Math.abs(m.report().tp)).toBeLessThan(0.2);
  });
});

describe('balab: light on CPU', () => {
  test('the master worklet uses under 5% of one core (here, at 48 kHz)', () => {
    const { cpu } = run(48000, 20, () => [0.6 * rnd(), 0.6 * rnd()], { target: -14, meter: false });
    console.log(`balab CPU: ${(cpu * 100).toFixed(2)}% of one core at 48 kHz (${(cpu * 128 / 48).toFixed(4)} ms of work per 2.67 ms block)`);
    expect(cpu).toBeLessThan(0.05);
  });
});

describe('balab: this copy matches balab.sums', () => {
  test('every file hashes as listed (copies are byte-identical; edit in ozo and run its sync)', () => {
    const sums = readFileSync(join(HERE, 'balab.sums'), 'utf8').trim().split('\n').filter((l) => !l.startsWith('#'));
    expect(sums.length).toBeGreaterThan(3);
    for (const line of sums) {
      const [hash, file] = line.split(/\s+/);
      const got = createHash('sha256').update(readFileSync(join(HERE, file!))).digest('hex');
      expect(`${file} ${got}`).toBe(`${file} ${hash}`);
    }
    expect(readFileSync(join(HERE, 'balab.sums'), 'utf8')).toContain(BALAB_VERSION);
  });
});
