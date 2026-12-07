// rinir: the WebAssembly build against native reference vectors, pitch across the range at two context rates, no
// NaN / DC / overs on every model at its extremes, round-robin voices, the strum and audio inputs, and CPU.
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { defaults } from '../engine/types';
import { stats } from '../testing/fake-audio';
import { cents, midiHz, pitchHz, renderQuanta, wasmModule } from '../wasm-dsp/testing';
import { PORTS, VOICE_PEAK } from './engine';
import { PARAMS, PRESETS } from './params';
import { MODELS, ResonatorCore } from './processor.js';

const mod = wasmModule(new URL('./resonator.wasm', import.meta.url));
const core = (sr = 48000, values: Record<string, number> = {}) => new ResonatorCore(mod, sr, { ...defaults(PARAMS), ...values });
const draw = (c: ResonatorCore) => (o: Float32Array[]) => c.render(o[0]!, o[1]!, o[2]!, o[3]!);
const M = (name: string) => MODELS.indexOf(name);
const ins = () => PORTS.filter((p) => p.dir === 'in').map((): Float32Array[] => []);
const port = (id: string) => PORTS.filter((p) => p.dir === 'in').findIndex((p) => p.id === id);

function strike(values: Record<string, number>, notes: number[], seconds: number, sr = 48000) {
  const c = core(sr, values);
  const [l, r, out, aux] = renderQuanta(c, sr, seconds, draw(c), 4, (q) => { if (q === 0) for (const n of notes) c.noteOn(n); });
  return { l: l!, r: r!, out: out!, aux: aux!, c };
}

describe('rinir WebAssembly build', () => {
  it('matches the native build of the same source sample for sample, on all 6 models', () => {
    const ref = new Float32Array(readFileSync(new URL('./fixtures/reference.bin', import.meta.url)).buffer.slice(0));
    expect(ref.length).toBe(6 * 2 * 2048);
    const x = core().x; // one instance, as the native run: the DSP's random generator is global
    for (let model = 0; model < 6; model++) {
      x.init!(48000);
      x.set_param!(0, model);
      x.set_param!(1, 2);
      x.note_on!(52);
      x.render_native!(2048 / 24);
      const p = new Float32Array(x.memory.buffer, x.native_ptr!(), 96000);
      let diff = 0;
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < 2048; i++) diff = Math.max(diff, Math.abs(p[ch * 48000 + i]! - ref[(model * 2 + ch) * 2048 + i]!));
      expect(diff).toBe(0);
    }
  });

  it('needs nothing from the host (no imports)', () => {
    expect(WebAssembly.Module.imports(mod)).toEqual([]);
  });
});

describe('rinir pitch', () => {
  for (const sr of [48000, 44100]) {
    // The string model goes sharp up high (16 cents at C6: its delay-line filter), as the native build does too, so
    // the tight check runs C2 to C4 and the top two notes get the DSP's own tolerance.
    it(`rings in tune from C2 to C6 at ${sr / 1000} kHz (string model: 3 cents to C4, 20 above)`, () => {
      for (const note of [36, 48, 57, 60, 72, 84]) {
        // One voice, a dark string with little damping: the fundamental dominates after the attack.
        const { out } = strike({ model: M('String'), polyphony: 1, brightness: 0.3, damping: 0.8, position: 0.5, structure: 0 }, [note], 0.5, sr);
        const hz = pitchHz(out, sr, Math.round(0.15 * sr), 8192, 30, 3000);
        expect(Math.abs(cents(hz, midiHz(note)))).toBeLessThan(note <= 60 ? 3 : 20);
      }
    });
  }
});

describe('rinir on every model', () => {
  it('stays finite, near zero DC and under full scale at the knobs\' extremes and the keyboard\'s ends', () => {
    let worst = 0;
    for (let model = 0; model < 6; model++) {
      for (const k of [0, 1]) {
        for (const note of [24, 96]) {
          // Four fast strums on four voices: the loudest the module gets from keys.
          const v = { model, polyphony: 4, structure: k * 0.9995, brightness: k, damping: k, position: 1 - k, gain: 0 };
          const { out, aux, l, r } = strike(v, [note, note + 7, note + 12, note + 19], 1);
          for (const b of [out, aux, l, r]) {
            const s = stats(b);
            expect(s.nan).toBe(0);
            expect(s.peak).toBeLessThan(1);
            worst = Math.max(worst, s.peak);
          }
          // DC on the mix, after its blocker settles (OUT and AUX are the module's own, the FM voice sits a little off).
          for (const b of [l, r]) expect(Math.abs(stats(b, 24000).mean)).toBeLessThan(0.005);
        }
      }
    }
    expect(worst).toBeGreaterThan(0.05);
  }, 60000);

  it('every preset sounds and stays under full scale after the engine gain', () => {
    for (const p of PRESETS) {
      const { l, r } = strike(p.values, [48, 55, 60, 63], 1);
      const s = Math.max(stats(l).peak, stats(r).peak);
      expect(s).toBeGreaterThan(0.01);
      expect(s * VOICE_PEAK).toBeLessThan(1);
    }
  });
});

describe('rinir voices', () => {
  it('rolls a chord across its voices (odd voices on OUT, even on AUX)', () => {
    const { out, aux } = strike({ model: M('String'), polyphony: 2 }, [48, 55], 0.5);
    expect(stats(out, 2400).rms).toBeGreaterThan(0.001);
    expect(stats(aux, 2400).rms).toBeGreaterThan(0.001);
    const one = strike({ model: M('String'), polyphony: 2 }, [48], 0.5);
    // One strum lands on one voice: one side carries it.
    const a = stats(one.out, 2400).rms, b = stats(one.aux, 2400).rms;
    expect(Math.min(a, b) / Math.max(a, b)).toBeLessThan(0.2);
  });

  it('width 0 sends the same mono signal to both sides', () => {
    const { l, r } = strike({ model: M('String'), polyphony: 2, width: 0 }, [48, 55], 0.3);
    let d = 0;
    for (let i = 0; i < l.length; i++) d = Math.max(d, Math.abs(l[i]! - r[i]!));
    expect(d).toBeLessThan(1e-6);
  });
});

describe('rinir inputs', () => {
  const Q = 128;
  it('strums from a rising edge on the strum input, pitched by the V/oct input', () => {
    const sr = 48000;
    const c = core(sr, { model: M('String'), polyphony: 1, brightness: 0.3, damping: 0.8, position: 0.5, structure: 0 });
    const outs = renderQuanta(c, sr, 0.6, (o) => c.render(null, null, o[0]!, null), 1, undefined, (q) => {
      const i = ins();
      i[port('strum')] = [new Float32Array(Q).fill(q >= 10 && q < 20 ? 1 : 0)];
      i[port('pitch')] = [new Float32Array(Q).fill(1)];
      return i;
    });
    const out = outs[0]!;
    expect(stats(out, 0, 9 * Q).peak).toBeLessThan(1e-4);
    expect(stats(out, 10 * Q).peak).toBeGreaterThan(0.01);
    // With no keys the module's own tuning holds: note = 12 (tonic) + 12 x V. One volt: MIDI 24.
    expect(Math.abs(cents(pitchHz(out, sr, 12000, 8192, 20, 2000), midiHz(24)))).toBeLessThan(5);
  });

  it('rings from audio on the exciter input, strummed by its onsets', () => {
    const sr = 48000;
    const c = core(sr, { model: M('Modal'), polyphony: 1 });
    let seed = 1;
    const noise = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 31 - 1; };
    const outs = renderQuanta(c, sr, 0.6, (o) => c.render(null, null, o[0]!, null), 1, undefined, (q) => {
      const i = ins();
      const a = new Float32Array(Q);
      if (q >= 20 && q < 22) for (let k = 0; k < Q; k++) a[k] = 0.5 * noise();
      i[port('audio')] = [a];
      return i;
    });
    expect(stats(outs[0]!, 0, 19 * Q).peak).toBeLessThan(1e-4);
    expect(stats(outs[0]!, 25 * Q).peak).toBeGreaterThan(0.005);
  });
});

describe('rinir CPU', () => {
  it('renders in well under real time (figures printed)', () => {
    const sr = 48000, seconds = 0.5;
    const rows: string[] = [];
    let worst = 0;
    for (let model = 0; model < 6; model++) {
      // The best of three runs: other work on a shared machine only ever makes a run slower.
      let load = Infinity;
      for (let run = 0; run < 3; run++) {
        const c = core(sr, { model, polyphony: 4 });
        const t0 = performance.now();
        renderQuanta(c, sr, seconds, draw(c), 4, (q) => { if (q % 40 === 0) c.noteOn(48 + (q % 7)); });
        load = Math.min(load, (performance.now() - t0) / 1000 / seconds);
      }
      worst = Math.max(worst, load);
      rows.push(`${MODELS[model]}: 4 voices ${(load * 100).toFixed(2)}% of a core`);
    }
    console.log(`rinir CPU (Bun, this machine):\n  ${rows.join('\n  ')}`);
    expect(worst).toBeLessThan(0.3);
  }, 60000);
});
