import { describe, expect, it } from 'bun:test';
import { fit } from '../../synths/engine/types';
import { BLOCK, SR, effectContract, finite, make, maxSecondDiff, maxed, mean, noise, peak, rms, run, sine } from '../testkit';
import { corr, tone, zeroCrossHz } from './crushmeasure';
import { LOOPER, LOOPER_PRESETS, LooperDsp } from './looper';
import { barsToSamples } from './stretch';

effectContract(LOOPER);

/** No wear, no wobble, no hiss, loop only (monitor off): what the measurements want unless they say otherwise. */
const CLEAN = { wow: 0, flutter: 0, hiss: 0, age: 0, decay: 1, monitor: 0 };

function dsp(values: Record<string, number>, bpm = 120): LooperDsp {
  const d = new LooperDsp(SR);
  d.setTempo(bpm);
  for (const p of LOOPER.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap();
  return d;
}

/** Feed `x`, catch the last `bars` option, then return the dsp (the catch lands on the next block). */
function caught(x: Float32Array, values: Record<string, number>, bpm = 240): LooperDsp {
  const d = dsp({ ...CLEAN, bars: 0, ...values }, bpm);
  run(d, x);
  d.setParam('catch', 1);
  return d;
}
const silence = (s: number): Float32Array => new Float32Array(Math.round(s * SR));

describe('looper', () => {
  it('presets use real params with values in range', () => {
    expect(LOOPER_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const pr of LOOPER_PRESETS) for (const [id, v] of Object.entries(pr.values)) {
      const p = LOOPER.params.find((q) => q.id === id)!;
      expect(p).toBeDefined(); expect(fit(p, v)).toBe(v);
    }
  });

  it('catch takes exactly the last N bars (120 and 174 BPM, every bar option) and plays them', () => {
    for (const bpm of [120, 174]) for (const [idx, bars] of [[0, 1], [1, 2], [2, 4], [3, 8]] as const) {
      const d = dsp({ ...CLEAN, bars: idx }, bpm);
      const want = barsToSamples(bars, bpm, SR);
      run(d, noise(want + SR, 0.3, 3));
      d.setParam('catch', 1);
      run(d, silence(BLOCK / SR));
      expect(Math.abs(d.loopLength - want)).toBeLessThanOrEqual(1);
    }
    // Content: the loop is the input of the last bar (1 bar at 240 BPM = 1 s), played from its start.
    const x = noise(SR * 3, 0.3, 4);
    const d = caught(x, {});
    const y = run(d, silence(0.9)).l;
    expect(corr(y.subarray(1000, SR * 0.8), x.subarray(SR * 2 + 1000, SR * 2.8))).toBeGreaterThan(0.999);
  });

  it('the loop point is click-free (a sine whose period does not divide the loop)', () => {
    const x = sine(SR * 3, 441.3, 0.5); // period 108.77 samples; the loop is 48000
    const d = caught(x, {});
    const y = run(d, silence(3.2)).l;
    const L = d.loopLength;
    // Second difference around each wrap (and the catch fade-in) against the sine's own (0.5 * (2 pi f / sr)^2).
    const own = 0.5 * ((2 * Math.PI * 441.3) / SR) ** 2;
    for (const w of [L, 2 * L, 3 * L]) {
      const d2 = maxSecondDiff(y.subarray(w - 2000, w + 2000));
      expect(d2).toBeLessThan(own * 1.6);
    }
    expect(maxSecondDiff(y.subarray(2, 2000))).toBeLessThan(own * 1.6);
    console.log(`  wrap: max second difference ${(maxSecondDiff(y.subarray(L - 2000, L + 2000)) / own).toFixed(2)}x the sine's own`);
  });

  it('speed 2 doubles the pitch in Tape mode and keeps it in Keep pitch mode', () => {
    const tape = caught(sine(SR * 2, 300, 0.5), { speed: 2 });
    const yt = run(tape, silence(2)).l;
    expect(Math.abs(zeroCrossHz(yt.subarray(SR / 4)) / 600 - 1)).toBeLessThan(0.02);
    const keep = caught(sine(SR * 2, 300, 0.5), { speed: 2, keepPitch: 1 });
    const yk = run(keep, silence(2)).l;
    expect(Math.abs(zeroCrossHz(yk.subarray(SR / 4)) / 300 - 1)).toBeLessThan(0.02);
    // And Keep pitch at 2x still moves through the loop twice as fast.
    const L = keep.loopLength, off = (keep.playHead - ((2 * 2 * SR) % L) + L) % L;
    expect(Math.min(off, L - off)).toBeLessThan(SR * 0.05);
  });

  it('reverse plays the loop time-reversed', () => {
    const x = noise(SR * 2, 0.3, 6);
    const d = caught(x, { reverse: 1 });
    const y = run(d, silence(0.8)).l;
    // The head starts at the end and walks back: y[k] = loop[L - 1 - k] = x[x.length - 1 - k].
    const want = new Float32Array(SR * 0.7);
    for (let k = 0; k < want.length; k++) want[k] = x[x.length - 1 - k]!;
    const c = corr(y.subarray(1000, 1000 + want.length - 2000), want.subarray(1000, want.length - 1000));
    expect(c).toBeGreaterThan(0.99);
  });

  it('tape stop glides to silence with no step, and spins back up', () => {
    const d = caught(sine(SR * 2, 300, 0.5), { stopTime: 0.5 });
    const before = run(d, silence(0.5)).l;
    d.setParam('stop', 1);
    const stopping = run(d, silence(0.8)).l;
    const ownD2 = maxSecondDiff(before.subarray(1000));
    expect(maxSecondDiff(stopping)).toBeLessThan(ownD2 * 1.1);
    expect(peak(stopping.subarray(Math.round(0.55 * SR)))).toBeLessThan(1e-3);
    // The pitch fell on the way down (fewer crossings in the second quarter than the first).
    expect(zeroCrossHz(stopping.subarray(SR * 0.25, SR * 0.4))).toBeLessThan(zeroCrossHz(stopping.subarray(0, SR * 0.1)) * 0.8);
    d.setParam('stop', 0);
    const back = run(d, silence(1)).l;
    expect(maxSecondDiff(back)).toBeLessThan(ownD2 * 1.1);
    expect(Math.abs(rms(back.subarray(SR * 0.6)) / rms(before.subarray(1000)) - 1)).toBeLessThan(0.05);
    expect(Math.abs(zeroCrossHz(back.subarray(SR * 0.6)) / 300 - 1)).toBeLessThan(0.02);
  });

  it('decay is geometric per pass and the loop dies below -60 dB in the expected passes', () => {
    for (const g of [0.5, 0.7]) {
      const d = caught(noise(SR * 2, 0.3, 7), { decay: g });
      const y = run(d, silence(26)).l;
      const L = d.loopLength;
      const pass = (k: number): number => rms(y.subarray(k * L + 2000, (k + 1) * L - 2000));
      for (let k = 1; k < 6; k++) expect(Math.abs(pass(k) / pass(k - 1) / g - 1)).toBeLessThan(0.01);
      const expected = Math.ceil(Math.log(1e-3) / Math.log(g));
      expect(20 * Math.log10(pass(expected) / pass(0))).toBeLessThan(-60);
      expect(20 * Math.log10(pass(expected - 1) / pass(0))).toBeGreaterThan(-60.5);
      console.log(`  decay ${g}: below -60 dB after ${expected} passes`);
    }
  });

  it('age darkens each pass and stays bounded; the loop still dies when decay < 1', () => {
    const d = caught(noise(SR * 2, 0.9, 8), { decay: 0.95, age: 1 });
    const y = run(d, silence(40)).l;
    const L = d.loopLength;
    const hi = (k: number): number => { const s = y.subarray(k * L, (k + 1) * L); let e = 0; for (let i = 1; i < s.length; i++) e += (s[i]! - s[i - 1]!) ** 2; return Math.sqrt(e / s.length) / (rms(s) || 1); };
    expect(hi(3)).toBeLessThan(hi(0) * 0.7);
    expect(finite(y) && peak(y) < 2).toBe(true);
    expect(peak(y.subarray(y.length - L))).toBeLessThan(peak(y.subarray(0, L)) * 0.2);
  });

  it('overdub adds the input to the loop', () => {
    const d = caught(sine(SR * 2, 300, 0.3), {});
    run(d, silence(0.5));
    d.setParam('rec', 1);
    run(d, sine(SR, 500, 0.3)); // one full pass (1 s) with a 500 Hz tone coming in
    d.setParam('rec', 0);
    const y = run(d, silence(2)).l.subarray(SR * 0.5);
    expect(tone(y, 300)).toBeGreaterThan(0.25);
    expect(tone(y, 500)).toBeGreaterThan(0.25);
    // Overdubbing forever at decay 1 stays bounded.
    const e = caught(noise(SR * 2, 0.9, 1), { rec: 1 });
    const z = run(e, noise(SR * 10, 0.9, 2)).l;
    expect(finite(z) && peak(z) < 2.5).toBe(true);
  });

  it('play stops with a fade and restarts from the top without a click; scrub follows the position', () => {
    const d = caught(sine(SR * 2, 300, 0.5), {});
    const a = run(d, silence(0.4)).l;
    d.setParam('play', 0);
    const b = run(d, silence(0.2)).l;
    expect(peak(b.subarray(1000))).toBe(0);
    d.setParam('play', 1);
    const c = run(d, silence(0.3)).l;
    const own = maxSecondDiff(a.subarray(1000));
    expect(maxSecondDiff(b)).toBeLessThan(own * 1.1);
    expect(maxSecondDiff(c)).toBeLessThan(own * 1.1);
    expect(d.playHead).toBeGreaterThan(0.29 * SR); expect(d.playHead).toBeLessThan(0.31 * SR);
    // Scrub: the head glides to the position and stays there (Tape: silent once still).
    d.setParam('scrubOn', 1); d.setParam('scrub', 0.75);
    const s = run(d, silence(1)).l;
    expect(Math.abs(d.playHead - 0.75 * d.loopLength)).toBeLessThan(2);
    expect(peak(s.subarray(s.length - SR / 10))).toBeLessThan(1e-3);
    expect(maxSecondDiff(s)).toBeLessThan(0.05);
  });

  it('no NaN or DC with wear, hiss, keep pitch, reverse and scrub', () => {
    const cases: Record<string, number>[] = [{}, { keepPitch: 1, speed: -0.7 }, { reverse: 1, half: 2, wow: 1, flutter: 1, hiss: 1, age: 1, decay: 0.8 }, { scrubOn: 1, scrub: 0.3, keepPitch: 1 }];
    for (const v of cases) {
      const d = dsp({ bars: 0, ...v }, 240);
      run(d, sine(SR * 2, 220, 0.5));
      d.setParam('catch', 1);
      const y = run(d, sine(SR * 3, 220, 0.5));
      expect(finite(y.l) && finite(y.r)).toBe(true);
      expect(Math.abs(mean(y.l.subarray(SR)))).toBeLessThan(0.01);
    }
  });

  it('with every param at max but the tape running, decay 1 keeps the loop and stays bounded', () => {
    // The contract's maxed() has stop = Stop, so its tail is silent; this is the other case.
    const d = make(LOOPER, maxed(LOOPER, { stop: 0, scrubOn: 0 }));
    const out = run(d, noise(SR * 6, 0.9, 7), noise(SR * 6, 0.9, 8));
    expect(finite(out.l) && peak(out.l) < 8).toBe(true);
  }, 60_000);

  it('CPU (default / max) for Tape and Keep pitch', () => {
    const cpu = (values: Record<string, number>, seconds = 2): string => {
      const d = dsp({ bars: 0, ...values }, 240);
      const L = noise(BLOCK, 0.3, 3), R = noise(BLOCK, 0.3, 4);
      for (let b = 0; b < 400; b++) d.process(L.slice(), R.slice(), BLOCK);
      d.setParam('catch', 1);
      const blocks = Math.ceil((seconds * SR) / BLOCK);
      const c0 = process.cpuUsage(), t0 = performance.now();
      for (let b = 0; b < blocks; b++) d.process(L.slice(), R.slice(), BLOCK);
      const wall = performance.now() - t0, c = process.cpuUsage(c0);
      return `${(((c.user + c.system) / 1000 / (seconds * 1000)) * 100).toFixed(1)}% cpu (${((wall / (seconds * 1000)) * 100).toFixed(1)}% wall)`;
    };
    const max = { ...maxed(LOOPER), stop: 0, scrubOn: 0, bars: 0 };
    console.log(`  looper Tape: default ${cpu({})}, max ${cpu({ ...max, keepPitch: 0 })}`);
    console.log(`  looper Keep pitch: default ${cpu({ keepPitch: 1 })}, max ${cpu(max)}`);
  }, 120_000);
});
