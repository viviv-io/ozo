// gonog (physical modelling) tests: the DSP core rendered offline (processor.js runs in bun as it does in the worklet),
// and the engine against a small fake AudioContext for release and voice stealing.
import { describe, expect, it } from 'bun:test';
import { fit } from '../engine/types';
import { PARAMS, PRESETS } from './params';
import {
  MATERIALS, MAX_MODES, PhysVoice, allpassDelay, bowTable, jetTable, modeTable, onePoleDelay, onePoleGain, thiran,
} from './processor.js';

const SR = 48000;
/** Offline renders are heavy; leave room when other agents are using the machine. */
const SLOW = 60_000;
const DEFAULTS = Object.fromEntries(PARAMS.map((p) => [p.id, p.default]));
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
const preset = (name: string) => PRESETS.find((p) => p.name === name)!.values;

function render(values: Record<string, number>, note: number, seconds: number, opts: { vel?: number; releaseAt?: number; sr?: number } = {}) {
  const sr = opts.sr ?? SR;
  const v = new PhysVoice(sr, hz(note), opts.vel ?? 0.8, { ...DEFAULTS, ...values }, 5);
  const out = new Float32Array(Math.round(sr * seconds));
  const rel = opts.releaseAt === undefined ? -1 : Math.round(opts.releaseAt * sr);
  for (let i = 0; i < out.length; i += 128) {
    if (rel >= i && rel < i + 128) v.release(0.3);
    v.process(out.subarray(i, Math.min(out.length, i + 128)));
  }
  return out;
}

/** Period by normalised autocorrelation near the expected one, with a parabolic peak; returns cents off `f`. */
function centsOff(x: Float32Array, f: number, from: number, len = 8192, sr = SR): number {
  const T = sr / f;
  const ac = (l: number) => {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = from; i < from + len; i++) { s += x[i]! * x[i + l]!; e1 += x[i]! ** 2; e2 += x[i + l]! ** 2; }
    return s / Math.sqrt(e1 * e2 + 1e-20);
  };
  let best = -2, bl = 0;
  for (let l = Math.floor(T * 0.85); l <= Math.ceil(T * 1.18); l++) { const a = ac(l); if (a > best) { best = a; bl = l; } }
  const a = ac(bl - 1), c = ac(bl + 1);
  const per = bl + (0.5 * (a - c)) / (a - 2 * best + c);
  return 1200 * Math.log2(sr / per / f);
}

const stats = (x: Float32Array) => {
  let peak = 0, sum = 0, bad = 0;
  for (const s of x) { if (!Number.isFinite(s)) bad++; else { peak = Math.max(peak, Math.abs(s)); sum += s; } }
  return { peak, mean: sum / x.length, bad };
};

describe('gonog filter maths', () => {
  it('gives the textbook phase delays', () => {
    const w = 0.01;
    expect(allpassDelay(0, w)).toBeCloseTo(1, 6);
    expect(allpassDelay(-0.5, w)).toBeCloseTo(1.5 / 0.5, 2);       // (1 - a) / (1 + a) at DC
    expect(onePoleDelay(0.5, w)).toBeCloseTo(0.5 / 0.5, 2);        // a / (1 - a) at DC
    expect(onePoleGain(0.7, 0)).toBeCloseTo(1, 9);
    for (const d of [0.5, 0.8, 1.2, 1.49]) expect(allpassDelay(thiran(d), 0.001)).toBeCloseTo(d, 2);
    expect(bowTable(0, 3)).toBe(1);
    expect(bowTable(1, 3)).toBeLessThan(0.05);
    expect(jetTable(5)).toBe(1);
    expect(jetTable(-5)).toBe(-1);
  });

  it('builds mode tables with the tuned mode on the note, under Nyquist, damped upward', () => {
    for (let m = 0; m < MATERIALS.length; m++) {
      expect(MATERIALS[m]!.ratios.length).toBe(MAX_MODES);
      const t = modeTable(SR, 220, { material: m, modes: 24, inharm: 0, position: 0.2, hardness: 0.6, decay: 3, damp: 0.6, velocity: 0.8 });
      expect(t.length).toBeGreaterThan(0);
      expect(t.some((x) => Math.abs(x.f - 220) < 1e-6)).toBe(true);
      for (const x of t) { expect(x.f).toBeLessThan(0.45 * SR); expect(x.amp).toBeGreaterThanOrEqual(0); }
      const above = t.filter((x) => x.f > 220);
      for (const x of above) expect(x.t60).toBeLessThanOrEqual(3 + 1e-9);
    }
    // Free-free bar: the classic 1 : 2.756 : 5.404 series.
    expect(MATERIALS[1]!.ratios[1]).toBeCloseTo(2.756, 2);
    expect(MATERIALS[1]!.ratios[2]).toBeCloseTo(5.404, 2);
    // Inharmonicity stretches partials but leaves the tuned mode alone.
    const s = modeTable(SR, 200, { material: 7, modes: 4, inharm: 0.5, position: 0.2, hardness: 0.6, decay: 3, damp: 0.6, velocity: 0.8 });
    expect(s[0]!.f).toBeCloseTo(200, 6);
    expect(s[1]!.f).toBeGreaterThan(400);
  });
});

describe('gonog pitch', () => {
  it('plucked string is in tune within 1 cent from C1 to C7, stiff or not', () => {
    for (const stiff of [0, 0.5]) {
      for (const note of [24, 36, 48, 60, 69, 72, 84, 96]) {
        const x = render({ 'str.stiff': stiff, 'str.decay': 6, 'str.pick': 0.5, 'str.bright': 0.6 }, note, 0.6);
        // A stiff string's upper partials are sharp by design; the loop is tuned at the fundamental, so measure there
        // on a low-passed copy.
        const y = new Float32Array(x.length);
        let lp = 0; const a = Math.exp((-2 * Math.PI * hz(note) * 1.4) / SR);
        for (let i = 0; i < x.length; i++) { lp = (1 - a) * x[i]! + a * lp; y[i] = lp; }
        expect(Math.abs(centsOff(stiff ? y : x, hz(note), 9600, 6000))).toBeLessThan(1);
      }
    }
  }, SLOW);

  it('modal bank rings at the note (single mode, every material) and at 44.1 kHz', () => {
    for (let m = 0; m < MATERIALS.length; m++) {
      for (const note of [40, 69, 90]) {
        const x = render({ model: 1, 'mod.material': m, 'mod.modes': 1, 'mod.decay': 4 }, note, 0.4);
        expect(Math.abs(centsOff(x, hz(note), 4800, 4096))).toBeLessThan(0.5);
      }
    }
    const y = render({ model: 0 }, 57, 0.5, { sr: 44100 });
    expect(Math.abs(centsOff(y, hz(57), 8000, 6000, 44100))).toBeLessThan(1);
  }, SLOW);

  it('bowed string, modal bow and flute hold their pitch', () => {
    for (const note of [36, 48, 60, 72, 84]) {
      expect(Math.abs(centsOff(render(preset('Bowed Drone'), note, 1.2), hz(note), 36000))).toBeLessThan(5);
      expect(Math.abs(centsOff(render(preset('Glass Bowl'), note, 1.2), hz(note), 36000))).toBeLessThan(2);
    }
    // The jet loop is tuned by a measured trim (fluteTrim): within 8 cents across its range at the preset's pressure.
    for (const note of [48, 55, 60, 67, 72, 79, 84, 91, 96]) {
      expect(Math.abs(centsOff(render({ ...preset('Breathy Flute'), 'bow.noise': 0 }, note, 1), hz(note), 24000))).toBeLessThan(8);
    }
  }, SLOW);
});

describe('gonog safety', () => {
  it('every preset: no NaN, no DC, a peak under the ceiling and not silent, low to high', () => {
    for (const p of PRESETS) {
      for (const note of [28, 48, 69, 90, 108]) {
        const x = render(p.values, note, 1.5, { vel: 1 });
        const s = stats(x);
        expect(s.bad).toBe(0);
        expect(s.peak).toBeLessThanOrEqual(1);
        expect(Math.abs(s.mean)).toBeLessThan(0.002);
        if (note <= 90) expect(s.peak).toBeGreaterThan(0.01);
      }
    }
  }, SLOW);

  it('stays finite and bounded at every extreme setting, including 20 s decays and full sympathetic body', () => {
    const extremes = PARAMS.filter((p) => !p.id.startsWith('amp.'));
    let runs = 0;
    for (const model of [0, 1, 2]) {
      for (const spec of extremes) {
        for (const v of [spec.min, spec.max]) {
          const values: Record<string, number> = { model, 'body.symp': 1, 'body.amount': 1, [spec.id]: v };
          if (model === 1) values['mod.exciter'] = 2;
          for (const note of [12, 127]) {
            const s = stats(render(values, note, 0.25, { vel: 1 }));
            expect(s.bad).toBe(0);
            expect(s.peak).toBeLessThanOrEqual(1);
            runs++;
          }
        }
      }
    }
    expect(runs).toBeGreaterThan(200);
  }, SLOW);

  it('a long held bow or breath does not grow', () => {
    for (const name of ['Bowed Drone', 'Glass Bowl', 'Breathy Flute', 'Sympathetic Pad']) {
      const x = render({ ...preset(name), 'bow.pressure': 1 }, 45, 6, { vel: 1 });
      const tail = stats(x.subarray(5 * SR)), mid = stats(x.subarray(2 * SR, 3 * SR));
      expect(tail.peak).toBeLessThan(mid.peak * 1.3 + 0.01);
    }
  }, SLOW);

  it('stops without a click: after release the bow fades and the output never jumps', () => {
    for (const name of ['Bowed Drone', 'Breathy Flute', 'Glass Bowl', 'Nylon Pluck']) {
      const x = render(preset(name), 57, 3, { releaseAt: 1.5 });
      let before = 0, after = 0;
      for (let i = SR; i < 1.5 * SR; i++) before = Math.max(before, Math.abs(x[i]! - x[i - 1]!));
      for (let i = 1.5 * SR; i < x.length; i++) after = Math.max(after, Math.abs(x[i]! - x[i - 1]!));
      expect(after).toBeLessThanOrEqual(before * 1.05 + 1e-4);
      if (name !== 'Nylon Pluck') expect(stats(x.subarray(2.8 * SR)).peak).toBeLessThan(stats(x.subarray(SR, 1.5 * SR)).peak);
    }
  }, SLOW);

  it('a param changed mid-note keeps the voice finite (live knobs)', () => {
    const v = new PhysVoice(SR, 220, 0.8, { ...DEFAULTS, model: 1, 'mod.exciter': 2 }, 3);
    const out = new Float32Array(128);
    for (let k = 0; k < 400; k++) {
      if (k % 20 === 0) v.set(PARAMS[k % PARAMS.length]!.id, k % 40 === 0 ? PARAMS[k % PARAMS.length]!.max : PARAMS[k % PARAMS.length]!.min);
      v.process(out);
      for (const s of out) expect(Number.isFinite(s)).toBe(true);
    }
  });
});

describe('gonog presets', () => {
  it('has 12 original presets plus Init, each with a why, all values in range', () => {
    expect(PRESETS.length).toBe(13);
    const ids = new Set(PARAMS.map((p) => p.id));
    for (const p of PRESETS) {
      expect(p.why.length).toBeGreaterThan(20);
      for (const [id, v] of Object.entries(p.values)) {
        expect(ids.has(id)).toBe(true);
        const spec = PARAMS.find((s) => s.id === id)!;
        expect(fit(spec, v)).toBeCloseTo(v, 6);
      }
    }
  });
});

// ---------- the engine against a fake AudioContext ----------

interface Event { kind: string; v: number; t: number; tc?: number }
class FakeParam {
  value = 0; events: Event[] = [];
  setValueAtTime(v: number, t: number) { this.events.push({ kind: 'set', v, t }); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push({ kind: 'ramp', v, t }); return this; }
  setTargetAtTime(v: number, t: number, tc: number) { this.events.push({ kind: 'target', v, t, tc }); return this; }
  cancelScheduledValues(t: number) { this.events.push({ kind: 'cancel', v: 0, t }); return this; }
  cancelAndHoldAtTime(t: number) { this.events.push({ kind: 'hold', v: 0, t }); return this; }
}
class FakeNode {
  gain = new FakeParam(); threshold = new FakeParam(); knee = new FakeParam(); ratio = new FakeParam();
  attack = new FakeParam(); release = new FakeParam(); fftSize = 2048;
  connect<T>(n: T): T { return n; }
  disconnect() {}
}
const posted: { opts: unknown; msgs: unknown[] }[] = [];
class FakeWorklet extends FakeNode {
  port: { postMessage: (m: unknown) => void };
  constructor(_ctx: unknown, _name: string, opts: unknown) {
    super();
    const rec = { opts, msgs: [] as unknown[] };
    posted.push(rec);
    this.port = { postMessage: (m) => rec.msgs.push(m) };
  }
}
class FakeContext {
  currentTime = 0; state = 'running'; destination = new FakeNode();
  audioWorklet = { addModule: async () => {} };
  gains: FakeNode[] = [];
  createGain() { const g = new FakeNode(); this.gains.push(g); return g; }
  createDynamicsCompressor() { return new FakeNode(); }
  createAnalyser() { return new FakeNode(); }
  resume() { return Promise.resolve(); }
}

describe('gonog engine', () => {
  it('releases on the shared click-free curve and steals the oldest voice with a fast fade', async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = { AudioContext: g.AudioContext, AudioWorkletNode: g.AudioWorkletNode };
    g.AudioContext = FakeContext; g.AudioWorkletNode = FakeWorklet;
    try {
      const { PhysicalSynth } = await import('./engine');
      const e = new PhysicalSynth(2);
      expect(e.name).toBe('gonog');
      const ctx = e.start() as unknown as FakeContext;
      await e.ready;
      posted.length = 0;
      e.noteOn(60); e.noteOn(64);
      const voiceGains = ctx.gains.slice(-2);
      e.noteOff(64);
      // Release holds the current level (no drop to 0), then falls along the release.
      const rel = voiceGains[1]!.gain.events;
      expect(rel.some((x) => x.kind === 'hold')).toBe(true);
      expect(rel.at(-1)).toMatchObject({ kind: 'target', v: 0 });
      expect(posted[1]!.msgs).toContainEqual({ type: 'release', seconds: e.getParam('amp.release') });
      // Third note with two voices: 64 is ringing out, so it is stolen before the held 60, with a ~1.5 ms fade.
      e.noteOn(67);
      expect(voiceGains[1]!.gain.events.at(-1)).toMatchObject({ kind: 'target', v: 0, tc: 0.0015 });
      expect(voiceGains[0]!.gain.events.some((x) => x.kind === 'target' && x.v === 0)).toBe(false);
      // A param change reaches the sounding voices' worklets; amp params stay on the GainNode.
      e.setParam('str.bright', 0.2);
      expect(posted[0]!.msgs).toContainEqual({ type: 'set', id: 'str.bright', value: 0.2 });
      e.setParam('amp.release', 1);
      expect(posted[0]!.msgs.some((m) => (m as { id?: string }).id === 'amp.release')).toBe(false);
      for (const p of PRESETS) e.loadPreset(p.name);
      e.allOff();
    } finally {
      g.AudioContext = saved.AudioContext; g.AudioWorkletNode = saved.AudioWorkletNode;
    }
  });
});
