import { describe, expect, it } from 'bun:test';
import { adsrLevel } from '../engine/adsr';
import { defaults, fit, fromUnit, toUnit } from '../engine/types';
import { installFakeAudio, settle, stats, zeroCrossingHz } from '../testing/fake-audio';
import { rows } from './AlgorithmView';
import { FmSynth, VOICE_PEAK } from './engine';
import { carrierEnv, compilePatch, keyScale, rateScale, velocityGain } from './patch';
import { PARAMS, PRESETS } from './params';
import { ALGORITHMS, Env, FmVoice, type FmPatch, sine } from './processor.js';

const SR = 48000;

const values = (over: Record<string, number> = {}) => ({ ...defaults(PARAMS), ...over });
const presetValues = (name: string) => values(PRESETS.find((p) => p.name === name)!.values);

/** Renders a voice: `seconds` long, key released at `releaseAt` seconds (if given). */
function render(patch: FmPatch, seconds: number, releaseAt?: number, change?: { at: number; patch: FmPatch }): Float32Array {
  const v = new FmVoice(SR, patch);
  const out = new Float32Array(Math.round(seconds * SR));
  const block = 128;
  for (let i = 0; i < out.length; i += block) {
    if (releaseAt !== undefined && i >= releaseAt * SR) v.gateOff();
    if (change && i >= change.at * SR && i < change.at * SR + block) v.setPatch(change.patch);
    v.render(out, i, Math.min(out.length, i + block));
  }
  return out;
}

/** One carrier, nothing else: algorithm 8 with ops 2 to 4 silent. */
const sinePatch = (note: number, over: Record<string, number> = {}) =>
  compilePatch(values({ 'fm.alg': 7, 'op1.level': 1, 'op2.level': 0, 'op3.level': 0, 'op4.level': 0, 'op1.vel': 0, 'op1.sustain': 1, ...over }), note, 1);

describe('FM core', () => {
  it('reads the sine table to within 1e-6', () => {
    let worst = 0;
    for (let i = 0; i < 5000; i++) { const p = Math.random() * 7 - 3; worst = Math.max(worst, Math.abs(sine(p) - Math.sin(2 * Math.PI * p))); }
    expect(worst).toBeLessThan(1e-6);
  });

  it('runs the same envelope curve as engine/adsr.ts', () => {
    const env = { attack: 0.05, decay: 0.3, sustain: 0.4, release: 0.5 };
    const e = new Env(SR);
    e.set(env.attack, env.decay, env.sustain, env.release);
    e.gateOn();
    const rel = 0.6;
    let worst = 0;
    for (let i = 1; i <= SR * 1.5; i++) {
      if (i === Math.round(rel * SR) + 1) e.gateOff();
      const got = e.next();
      worst = Math.max(worst, Math.abs(got - adsrLevel(env, i / SR, rel)));
    }
    expect(worst).toBeLessThan(2e-3);
  });

  it('has eight algorithms whose modulators always sit above what they feed', () => {
    expect(ALGORITHMS.length).toBe(8);
    for (const a of ALGORITHMS) {
      expect(a.carriers.length).toBeGreaterThan(0);
      a.mods.forEach((m, i) => { for (const j of m) expect(j).toBeGreaterThan(i); });
      // Every operator is heard or feeds something.
      for (let i = 0; i < 4; i++) expect(a.carriers.includes(i) || a.mods.some((m) => m.includes(i))).toBe(true);
    }
    expect(rows(0)).toEqual([0, 1, 2, 3]);
    expect(rows(7)).toEqual([0, 0, 0, 0]);
    expect(rows(4)).toEqual([0, 1, 0, 1]);
  });
});

describe('FM pitch', () => {
  it('plays the key in tune (within a cent) from A0 to C8', () => {
    for (const note of [21, 33, 57, 69, 81, 96, 108]) {
      const buf = render(sinePatch(note), 1);
      const hz = zeroCrossingHz(buf, SR, 2400);
      const want = 440 * 2 ** ((note - 69) / 12);
      expect(Math.abs(1200 * Math.log2(hz / want)), `note ${note}: ${hz} Hz`).toBeLessThan(1);
    }
  });

  it('follows ratio, octave, detune and fixed mode', () => {
    const cents = (hz: number, want: number) => Math.abs(1200 * Math.log2(hz / want));
    expect(cents(zeroCrossingHz(render(sinePatch(69, { 'op1.ratio': 2 }), 1), SR, 2400), 880)).toBeLessThan(1);
    expect(cents(zeroCrossingHz(render(sinePatch(69, { 'fm.oct': -1 }), 1), SR, 2400), 220)).toBeLessThan(1);
    expect(cents(zeroCrossingHz(render(sinePatch(69, { 'op1.detune': 50 }), 1), SR, 2400), 440 * 2 ** (50 / 1200))).toBeLessThan(1);
    for (const note of [40, 90]) expect(cents(zeroCrossingHz(render(sinePatch(note, { 'op1.mode': 1, 'op1.fixed': 100 }), 1), SR, 2400), 100)).toBeLessThan(1);
  });
});

describe('FM sound safety', () => {
  const notes = [24, 48, 60, 84, 108];
  it('every preset stays finite, under a peak of 1 and free of DC, across the keys and velocities', () => {
    for (const p of PRESETS) {
      for (const note of notes) {
        for (const vel of [0.2, 1]) {
          const buf = render(compilePatch(presetValues(p.name), note, vel), 0.6, 0.4);
          const s = stats(buf);
          expect(s.nan, `${p.name} ${note}`).toBe(0);
          expect(s.peak, `${p.name} ${note}`).toBeLessThanOrEqual(1.05);
          if (vel === 1) {
            // DC: hold the note for 1.5 s and take the mean of the last second (an envelope's swell is not DC).
            const held = render(compilePatch(presetValues(p.name), note, vel), 1.5);
            expect(Math.abs(stats(held, SR / 2).mean), `${p.name} ${note} DC`).toBeLessThan(0.01);
          }
        }
      }
    }
  }, 30_000);

  it('random settings at the edges of every range never give NaN or overload', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 60; k++) {
      const v: Record<string, number> = {};
      for (const p of PARAMS) v[p.id] = fit(p, rnd() < 0.3 ? (rnd() < 0.5 ? p.min : p.max) : fromUnit(p, rnd()));
      const buf = render(compilePatch(v, Math.floor(rnd() * 108) + 12, rnd()), 0.3, 0.2);
      const s = stats(buf);
      expect(s.nan).toBe(0);
      expect(s.peak).toBeLessThanOrEqual(1.05);
    }
  }, 30_000);

  it('a release never jumps, even in the middle of a slow attack', () => {
    const f = 55;
    const slope = (2 * Math.PI * f) / SR; // the steepest a full-scale sine at 55 Hz can move per sample
    for (const releaseAt of [0.01, 0.05, 0.3]) {
      const buf = render(sinePatch(33, { 'op1.attack': 0.2, 'op1.release': 0.05 }), 0.6, releaseAt);
      expect(stats(buf).jump, `release at ${releaseAt}`).toBeLessThan(slope * 1.1);
    }
  });

  it('a knob turned while a note plays glides instead of jumping', () => {
    const f = 55;
    const slope = (2 * Math.PI * f) / SR;
    const buf = render(sinePatch(33), 0.5, undefined, { at: 0.2, patch: sinePatch(33, { 'op1.level': 0.1 }) });
    expect(stats(buf).jump).toBeLessThan(slope * 1.1);
  });

  it('a released voice finishes, so the worklet can end', () => {
    const v = new FmVoice(SR, compilePatch(presetValues('Ice Pluck'), 60, 1));
    const buf = new Float32Array(128);
    for (let i = 0; i < 100; i++) v.render(buf);
    v.gateOff();
    let blocks = 0;
    while (!v.done && blocks < 10000) { v.render(buf); blocks++; }
    expect(v.done).toBe(true);
  });
});

describe('FM patch maths', () => {
  it('scales level by velocity and key, and envelope times by key', () => {
    expect(velocityGain(0, 0.1)).toBe(1);
    expect(velocityGain(1, 0.25)).toBeCloseTo(0.25, 9);
    expect(keyScale(1, 72)).toBeCloseTo(0.5, 9);
    expect(keyScale(0, 100)).toBe(1);
    expect(keyScale(1, 0)).toBe(2);
    expect(rateScale(1, 84)).toBeCloseTo(0.5, 9);
    expect(rateScale(1, 0)).toBe(2);
    const p = compilePatch(values({ 'fm.alg': 7, 'op1.level': 1, 'op1.ks': 1 }), 36, 1);
    expect(p.ops[0]!.level).toBe(1); // a carrier never goes over 1, however low the key
    expect(carrierEnv(values({ 'fm.alg': 7, 'op3.release': 3 })).release).toBe(6);
  });

  it('params and presets stay in range, with 8 to 12 named presets that each say why', () => {
    const ids = new Set(PARAMS.map((p) => p.id));
    expect(ids.size).toBe(PARAMS.length);
    for (const p of PARAMS) {
      expect(p.default).toBeGreaterThanOrEqual(p.min);
      expect(p.default).toBeLessThanOrEqual(p.max);
      expect(fit(p, p.default)).toBeCloseTo(p.default, 6);
      if (p.options) expect(p.options.length).toBe(p.max - p.min + 1);
      if (p.curve === 'log') expect(fromUnit(p, toUnit(p, p.default))).toBeCloseTo(p.default, 6);
    }
    const real = PRESETS.filter((p) => p.name !== 'Init' && !p.tags?.includes('bass'));  // the bass set (./bass.ts) is counted apart
    expect(real.length).toBeGreaterThanOrEqual(8);
    expect(real.length).toBeLessThanOrEqual(12);
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    for (const preset of PRESETS) {
      expect(preset.why.length).toBeGreaterThan(20);
      for (const [id, v] of Object.entries(preset.values)) {
        const p = PARAMS.find((x) => x.id === id);
        expect(p, `${preset.name}: ${id}`).toBeDefined();
        expect(v).toBeGreaterThanOrEqual(p!.min);
        expect(v).toBeLessThanOrEqual(p!.max);
      }
    }
  });
});

describe('FM engine (fake audio)', () => {
  it('steals the oldest voice with a quick fade when every voice is busy, and releases through the gate', async () => {
    const audio = installFakeAudio();
    const synth = new FmSynth(4);
    synth.start();
    await settle();
    for (const n of [60, 62, 64, 65]) synth.noteOn(n, 0.9);
    expect(audio.nodes.length).toBe(4);
    const first = audio.ctx().gains.find((g) => g.gain.value === VOICE_PEAK)!;
    synth.noteOn(67, 0.9);
    expect(audio.nodes.length).toBe(5);
    // The stolen voice (note 60) fades its own gain to 0 within a few ms.
    expect(first.gain.events.some(([k, v]) => k === 'target' && v === 0)).toBe(true);
    // Key up on 62 drops its gate; the new voice starts after the steal fade.
    synth.noteOff(62);
    expect(audio.nodes[1]!.parameters.get('gate')!.events).toContainEqual(['set', 0, expect.any(Number)]);
    expect(audio.nodes[4]!.options.processorOptions.start).toBeGreaterThan(audio.nodes[0]!.options.processorOptions.start);
    // A knob turned now reaches every sounding voice as a fresh patch.
    synth.setParam('op1.level', 0.5);
    expect(audio.nodes[4]!.messages.at(-1).type).toBe('patch');
    expect(audio.nodes[4]!.messages.at(-1).patch.ops[0].level).toBeLessThan(0.5);
    synth.allOff();
  });
});

describe('FM cost', () => {
  it('renders a voice well within real time (best of five half-second runs after a warm-up)', () => {
    const v = new FmVoice(SR, compilePatch(presetValues('Temple Gong'), 48, 1));
    const buf = new Float32Array(128);
    const half = Math.round(SR / 2 / 128);
    for (let i = 0; i < half; i++) v.render(buf);
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < half; i++) v.render(buf);
      best = Math.min(best, performance.now() - t0);
    }
    const share = best / 500;
    console.log(`FM: one voice costs ${(share * 100).toFixed(2)}% of one core in real time (Bun, best of 5)`);
    expect(share).toBeLessThan(0.5); // loose: other work on the machine skews timing
  });
});
