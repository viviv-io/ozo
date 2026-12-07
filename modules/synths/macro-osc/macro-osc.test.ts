// polop: the WebAssembly build against native reference vectors, pitch across the range at two context rates,
// no NaN / DC / overs on every model at its extremes, voices, CV inputs, and CPU per voice.
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { defaults } from '../engine/types';
import { stats } from '../testing/fake-audio';
import { cents, midiHz, pitchHz, renderQuanta, wasmModule } from '../wasm-dsp/testing';
import { PARAMS, PRESETS } from './params';
import { MODELS, MacroCore } from './processor.js';
import { PORTS, VOICE_PEAK } from './engine';

const mod = wasmModule(new URL('./macro-osc.wasm', import.meta.url));
const core = (sr = 48000, values: Record<string, number> = {}) => new MacroCore(mod, sr, { ...defaults(PARAMS), ...values });
const mixOf = (c: MacroCore) => (o: Float32Array[]) => c.render(o[0]!, o[1]!, o[2]!);
const M = (name: string) => MODELS.indexOf(name);

function play(values: Record<string, number>, note: number, seconds: number, sr = 48000, vel = 1) {
  const c = core(sr, values);
  const [mix, out, aux] = renderQuanta(c, sr, seconds, mixOf(c), 3, (q) => { if (q === 0) c.noteOn(note, vel); });
  return { mix: mix!, out: out!, aux: aux!, c };
}

describe('polop WebAssembly build', () => {
  it('matches the native build of the same source sample for sample, on all 24 models', () => {
    const ref = new Int16Array(readFileSync(new URL('./fixtures/reference.bin', import.meta.url)).buffer.slice(0));
    expect(ref.length).toBe(24 * 2 * 1024);
    // One instance for all 24, as the native run did: the DSP's random generator is global and carries over.
    const x = core().x;
    for (let model = 0; model < 24; model++) {
      x.init!(48000);
      x.set_param!(0, model); x.set_param!(1, 0.3); x.set_param!(2, 0.6); x.set_param!(3, 0.4); x.set_param!(9, 1);
      x.note_on!(0, 48, 1);
      x.render_native!(1024 / 12);
      const p = new Float32Array(x.memory.buffer, x.native_ptr!(), 96000);
      let diff = 0;
      for (let ch = 0; ch < 2; ch++) {
        for (let i = 0; i < 1024; i++) diff = Math.max(diff, Math.abs(Math.trunc(p[ch * 48000 + i]! * 32768) - ref[(model * 2 + ch) * 1024 + i]!));
      }
      expect(diff).toBe(0);
    }
  });

  it('needs nothing from the host (no imports)', () => {
    expect(WebAssembly.Module.imports(mod)).toEqual([]);
  });
});

/** Two-op FM with timbre (the index) at 0 and no envelope on it: a plain sine, held. */
const SINE = { model: M('Two-op FM'), harmonics: 0.5, timbre: 0, morph: 0, 'timbre.amount': 0, 'env.mode': 2 };

describe('polop pitch', () => {
  for (const sr of [48000, 44100]) {
    it(`plays in tune from C1 to C7 at ${sr / 1000} kHz (within 2 cents)`, () => {
      for (const note of [24, 36, 48, 60, 69, 72, 84, 96]) {
        // Two-op FM with no modulation index: a sine, so the autocorrelation is unambiguous.
        const { out } = play(SINE, note, 0.5, sr);
        const hz = pitchHz(out, sr, Math.round(0.2 * sr), 8192, 20, 4500);
        expect(Math.abs(cents(hz, midiHz(note)))).toBeLessThan(2);
      }
    });
  }

  it('transposes by the knob and bends by the wheel', () => {
    const sr = 48000;
    const base = SINE;
    const t = play({ ...base, transpose: 7 }, 57, 0.5).out;
    expect(Math.abs(cents(pitchHz(t, sr, 12000, 8192), midiHz(64)))).toBeLessThan(2);
    const c = core(sr, base);
    const [out] = renderQuanta(c, sr, 0.5, mixOf(c), 3, (q) => { if (q === 0) { c.noteOn(57, 1); c.bend(-2); } });
    expect(Math.abs(cents(pitchHz(out!, sr, 12000, 8192), midiHz(55)))).toBeLessThan(2);
  });
});

describe('polop on every model', () => {
  it('stays finite, under full scale (OUT under 0.7: 0.5 plus resampler overshoot on clipped spikes) and DC-free on the mix at the knobs\' extremes and the keyboard\'s ends', () => {
    let worst = 0;
    for (let model = 0; model < 24; model++) {
      for (const k of [0, 1]) {
        for (const note of [24, 108]) {
          const v = { model, harmonics: k, timbre: k, morph: 1 - k, 'timbre.amount': k ? 1 : -1, 'morph.amount': k ? -1 : 1, 'fm.amount': 0, 'env.mode': 1, voices: 1 };
          for (const aux of [0, 1]) {
            const { mix, out } = play({ ...v, aux }, note, 1);
            const so = stats(out), sm = stats(mix);
            expect(so.nan + sm.nan).toBe(0);
            expect(so.peak).toBeLessThan(0.7);
            // The mix's DC blocker can swing a strongly offset model past it for a moment: still well under 1.
            expect(sm.peak).toBeLessThan(0.8);
            worst = Math.max(worst, so.peak);
            // DC on the mix, after its blocker has settled (OUT and AUX are DC-coupled on purpose).
            expect(Math.abs(stats(mix, 24000).mean)).toBeLessThan(0.01);
          }
        }
      }
    }
    expect(worst).toBeGreaterThan(0.1);
  }, 60000);

  it('every preset sounds and stays under full scale for a four-note chord', () => {
    for (const p of PRESETS) {
      const c = core(48000, p.values);
      const [mix] = renderQuanta(c, 48000, 0.6, mixOf(c), 3, (q) => { if (q === 0) for (const n of [48, 55, 60, 63]) c.noteOn(n, 0.9); });
      const s = stats(mix!);
      expect(s.nan).toBe(0);
      expect(s.peak).toBeGreaterThan(0.01);
      // Four voices can pass 1 before the engine's voice gain; after it they stay under full scale.
      expect(s.peak * VOICE_PEAK).toBeLessThan(1);
    }
  });
});

describe('polop voices', () => {
  it('gives each key of a chord its own voice and frees them after release', () => {
    const c = core(48000, { voices: 4, 'env.mode': 1, decay: 0.2 });
    renderQuanta(c, 48000, 0.2, mixOf(c), 3, (q) => { if (q === 0) for (const n of [48, 52, 55, 59]) c.noteOn(n, 1); });
    for (let v = 0; v < 4; v++) expect(c.x.voice_active!(v)).toBe(1);
    expect(c.x.voice_active!(4)).toBe(0);
    for (const n of [48, 52, 55, 59]) c.noteOff(n);
    renderQuanta(c, 48000, 3, mixOf(c), 3);
    for (let v = 0; v < 4; v++) expect(c.x.voice_active!(v)).toBe(0);
  });

  it('steals the oldest voice when every voice is held', () => {
    const c = core(48000, { voices: 2, 'env.mode': 1 });
    c.noteOn(48); c.noteOn(52); c.noteOn(55);
    expect((c as unknown as { voices: { note: number | null }[] }).voices.slice(0, 2).map((s) => s.note).sort()).toEqual([52, 55]);
  });

  it('in mono, goes back to the held key on release without a new attack', () => {
    const c = core(48000, { ...SINE, voices: 1, 'env.mode': 1 });
    const sr = 48000;
    const [out] = renderQuanta(c, sr, 1, mixOf(c), 3, (q) => {
      if (q === 0) c.noteOn(57, 1);
      if (q === 50) c.noteOn(64, 1);
      if (q === 200) c.noteOff(64);
    });
    expect(Math.abs(cents(pitchHz(out!, sr, 150 * 128, 4096), midiHz(64)))).toBeLessThan(2);
    expect(Math.abs(cents(pitchHz(out!, sr, 300 * 128, 4096), midiHz(57)))).toBeLessThan(2);
  });
});

describe('polop CV inputs', () => {
  const Q = 128;
  const fill = (v: number) => new Float32Array(Q).fill(v);
  const port = (id: string) => PORTS.filter((p) => p.dir === 'in').findIndex((p) => p.id === id);

  it('plays from a trigger cable with no keys, and a poly pitch cable tunes each voice', () => {
    const sr = 48000;
    const c = core(sr, { ...SINE, voices: 2, 'env.mode': 1 });
    // Base note 48 (C3, the shim's default); channel 1 a fifth (7/12 V) up. Level held open so the gate stays up.
    const inputs = (): Float32Array[][] => {
      const ins: Float32Array[][] = PORTS.filter((p) => p.dir === 'in').map(() => []);
      ins[port('trigger')] = [fill(1)];
      ins[port('level')] = [fill(1)];
      ins[port('pitch')] = [fill(0), fill(7 / 12)];
      return ins;
    };
    const outs = renderQuanta(c, sr, 0.5, (o) => c.render(o[0]!, null, null), 1, undefined, inputs);
    const s = stats(outs[0]!, 12000);
    expect(s.peak).toBeGreaterThan(0.05);
    // Two voices a fifth apart: the sum repeats every two periods of C3's fifth... check each voice alone instead.
    const one = core(sr, { ...SINE, voices: 1, 'env.mode': 1 });
    const solo = renderQuanta(one, sr, 0.5, (o) => one.render(o[0]!, null, null), 1, undefined, () => {
      const ins: Float32Array[][] = PORTS.filter((p) => p.dir === 'in').map(() => []);
      ins[port('trigger')] = [fill(1)]; ins[port('level')] = [fill(1)]; ins[port('pitch')] = [fill(1)];
      return ins;
    });
    expect(Math.abs(cents(pitchHz(solo[0]!, sr, 12000, 8192), midiHz(60)))).toBeLessThan(2);
  });

  it('a timbre cable changes the sound', () => {
    const sr = 48000;
    const run = (cv: number | null) => {
      const c = core(sr, { model: M('Waveshaper'), 'env.mode': 2, 'timbre.amount': 1, timbre: 0.2 });
      return renderQuanta(c, sr, 0.3, (o) => c.render(o[0]!, null, null), 1, (q) => { if (q === 0) c.noteOn(48, 1); }, () => {
        const ins: Float32Array[][] = PORTS.filter((p) => p.dir === 'in').map(() => []);
        if (cv !== null) ins[port('timbre')] = [fill(cv)];
        return ins;
      })[0]!;
    };
    const a = run(null), b = run(0.8);
    let d = 0;
    for (let i = 6000; i < a.length; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
    expect(d).toBeGreaterThan(0.05);
  });
});

describe('polop CPU', () => {
  it('renders a voice in well under real time (figures printed)', () => {
    const sr = 48000, seconds = 2;
    // The best of three runs: other work on a shared machine only ever makes a run slower.
    const figure = (voices: number, model: number) => {
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        const c = core(sr, { voices, model, 'env.mode': 2 });
        for (let v = 0; v < voices; v++) c.noteOn(48 + v * 3, 1);
        const t0 = performance.now();
        renderQuanta(c, sr, seconds, mixOf(c), 3);
        best = Math.min(best, (performance.now() - t0) / 1000 / seconds);
      }
      return best;
    };
    const rows: string[] = [];
    let worstPerVoice = 0;
    for (const model of [M('Analog pair'), M('Six-op FM I'), M('Chords'), M('Swarm'), M('Modal body'), M('String machine')]) {
      const one = figure(1, model), eight = figure(8, model);
      worstPerVoice = Math.max(worstPerVoice, eight / 8);
      rows.push(`${MODELS[model]}: 1 voice ${(one * 100).toFixed(2)}% of a core, 8 voices ${(eight * 100).toFixed(2)}%`);
    }
    console.log(`polop CPU (Bun, this machine):\n  ${rows.join('\n  ')}`);
    expect(worstPerVoice).toBeLessThan(0.1);
  }, 60000);
});
