// polop (code name macro-osc): the AudioWorklet. Plain JavaScript with no imports (a worklet module loads on its
// own); the tests run MacroCore directly. The sound is the WebAssembly build of the macro-oscillator DSP (MIT code by
// Emilie Gillet, see README.md), driven through our shim (dsp/shim.cc): this file only allocates voices, moves CV
// from the node's inputs into WASM memory and copies the output back.
//
// Inputs (one per port, any channel count; 1 channel = every voice, n channels = voice i reads channel i):
//   0 pitch (V/oct: 1.0 = one octave up)   1 trigger (> 0.3 high)   2 level (0..1, opens the low-pass gate)
//   3 harmonics   4 timbre   5 morph  (added to the knob, -1..1)   6 FM (V/oct, scaled by FM amount)
//   7 model (1.0 sweeps all 24 models)
// Outputs: 0 the mix (OUT blended toward AUX by `aux`, DC-blocked), 1 OUT, 2 AUX (DC-coupled). 0.5 on an output is
// the module's full scale.

export const PORTS_IN = ['pitch', 'trigger', 'level', 'harmonics', 'timbre', 'morph', 'fm', 'model'];
export const PORTS_OUT = ['mix', 'out', 'aux'];

// Model names: plain descriptions of the synthesis in each slot, in the DSP's own order.
export const MODELS = [
  'Analog + filter', 'Phase distortion', 'Six-op FM I', 'Six-op FM II', 'Six-op FM III', 'Wave terrain',
  'String machine', 'Chip', 'Analog pair', 'Waveshaper', 'Two-op FM', 'Formant grain', 'Harmonics', 'Wavetable',
  'Chords', 'Speech', 'Swarm', 'Filtered noise', 'Particles', 'Plucked string', 'Modal body', 'Kick', 'Snare', 'Hat',
];
export const ENV_MODES = ['Pluck', 'Gate', 'Drone'];

/** The shim's parameter slots (shim.cc enum Param). `aux` (the mix output's blend) and `velocity` (how much key
 *  velocity sets the level) are handled here. */
export const SLOTS = {
  model: 0, harmonics: 1, timbre: 2, morph: 3, 'fm.amount': 4, 'timbre.amount': 5, 'morph.amount': 6, decay: 7,
  colour: 8, 'env.mode': 9, transpose: 10, voices: 11,
};

export const CORE_DEFAULTS = {
  model: 8, harmonics: 0.5, timbre: 0.5, morph: 0.5, 'fm.amount': 0, 'timbre.amount': 0, 'morph.amount': 0,
  decay: 0.5, colour: 0.5, 'env.mode': 0, transpose: 0, voices: 6, aux: 0, velocity: 0.7,
};

export class MacroCore {
  /** `wasm`: a WebAssembly.Module (or Instance). */
  constructor(wasm, sampleRate, values = {}) {
    const inst = wasm instanceof WebAssembly.Instance ? wasm : new WebAssembly.Instance(wasm, {});
    this.x = inst.exports;
    if (this.x._initialize) this.x._initialize();
    this.x.init(sampleRate);
    this.sampleRate = sampleRate;
    this.dcCoef = 1 - (2 * Math.PI * 5) / sampleRate;
    this.dcX = 0; this.dcY = 0;
    this.Q = this.x.quantum();
    this.maxVoices = this.x.max_voices();
    this.v = { ...CORE_DEFAULTS };
    this.bendSemis = 0;
    // Per voice: the MIDI note it plays (null = free), whether its key is down, and when it started / was released.
    this.voices = Array.from({ length: this.maxVoices }, () => ({ note: null, base: 0, down: false, t: 0 }));
    this.clock = 0;
    this.held = []; // mono mode: the key stack, last on top
    this.views();
    this.setAll(values);
  }

  views() {
    const buf = this.x.memory.buffer;
    if (this.buf === buf) return;
    this.buf = buf;
    this.cv = new Float32Array(buf, this.x.cv_ptr(), PORTS_IN.length * this.maxVoices * this.Q);
    this.chans = new Int32Array(buf, this.x.cv_channels_ptr(), PORTS_IN.length);
    this.out = new Float32Array(buf, this.x.out_ptr(), 2 * this.Q);
  }

  set(id, value) {
    this.v[id] = value;
    if (id in SLOTS) this.x.set_param(SLOTS[id], value);
    if (id === 'voices') this.allOff();
  }

  setAll(values) { for (const k of Object.keys({ ...CORE_DEFAULTS, ...values })) this.set(k, values[k] ?? CORE_DEFAULTS[k]); }

  get poly() { return Math.max(1, Math.min(this.maxVoices, Math.round(this.v.voices))); }

  noteOn(note, vel = 0.8) {
    const level = 1 - this.v.velocity + this.v.velocity * vel;
    if (this.poly === 1) {
      this.held = this.held.filter((n) => n !== note);
      this.held.push(note);
      this.start(0, note, level);
      return;
    }
    let i = this.voices.findIndex((s, k) => k < this.poly && s.note === note);
    if (i < 0) {
      let best = -1, bestT = Infinity;
      // A free voice released longest ago, else the oldest sounding one.
      for (let k = 0; k < this.poly; k++) { const s = this.voices[k]; if (!s.down && s.t < bestT) { best = k; bestT = s.t; } }
      if (best < 0) for (let k = 0; k < this.poly; k++) { const s = this.voices[k]; if (s.t < bestT) { best = k; bestT = s.t; } }
      i = best;
    }
    this.start(i, note, level);
  }

  start(i, note, level) {
    const s = this.voices[i];
    s.note = note; s.base = note; s.down = true; s.t = ++this.clock;
    this.x.note_on(i, note + this.bendSemis, level);
  }

  noteOff(note) {
    if (this.poly === 1) {
      const top = this.held[this.held.length - 1];
      this.held = this.held.filter((n) => n !== note);
      if (top !== note) return;
      const prev = this.held[this.held.length - 1];
      const s = this.voices[0];
      if (prev !== undefined) { s.note = prev; s.base = prev; this.x.set_note(0, prev + this.bendSemis); }
      else { s.down = false; s.t = ++this.clock; this.x.note_off(0); }
      return;
    }
    for (let k = 0; k < this.maxVoices; k++) {
      const s = this.voices[k];
      if (s.note === note && s.down) { s.down = false; s.t = ++this.clock; this.x.note_off(k); }
    }
  }

  allOff() {
    this.held = [];
    for (let k = 0; k < this.maxVoices; k++) { const s = this.voices[k]; s.down = false; s.note = null; this.x.note_off(k); }
  }

  bend(semis) {
    this.bendSemis = semis;
    for (let k = 0; k < this.maxVoices; k++) { const s = this.voices[k]; if (s.note !== null) this.x.set_note(k, s.base + semis); }
  }

  /** Copies this quantum's CV (inputs as the worklet gets them: inputs[port][channel] Float32Arrays). */
  loadCv(inputs) {
    this.views();
    const { Q, maxVoices } = this;
    for (let p = 0; p < PORTS_IN.length; p++) {
      const chans = inputs && inputs[p] ? inputs[p] : [];
      const n = Math.min(chans.length, maxVoices);
      this.chans[p] = n;
      for (let c = 0; c < n; c++) this.cv.set(chans[c].subarray(0, Q), (p * maxVoices + c) * Q);
    }
  }

  /** Renders frames [from, to) of this quantum into mix / out / aux (any may be null). */
  render(mix, out, aux, from = 0, to = this.Q) {
    if (to <= from) return;
    this.x.process(from, to - from);
    this.views();
    const Q = this.Q, a = Math.min(1, Math.max(0, this.v.aux)), k = this.dcCoef;
    let x1 = this.dcX, y1 = this.dcY;
    for (let i = from; i < to; i++) {
      const o = this.out[i], x = this.out[Q + i];
      if (out) out[i] = o;
      if (aux) aux[i] = x;
      // The mix is for listening: a 5 Hz DC blocker takes off the offset some models have (OUT and AUX stay
      // DC-coupled, as on the module, so they still work as slow modulation).
      const m = o + a * (x - o);
      y1 = m - x1 + k * y1;
      x1 = m;
      if (mix) mix[i] = y1;
    }
    this.dcX = x1; this.dcY = y1;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class MacroOscProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = options.processorOptions || {};
      this.core = new MacroCore(o.module, sampleRate, o.values || {});
      this.events = [];
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'set') this.core.set(m.id, m.value);
        else if (m.type === 'all-off') { this.events = []; this.core.allOff(); }
        else if (m.type === 'bend') this.core.bend(m.semis);
        else this.events.push(m);
      };
    }

    apply(m) {
      if (m.type === 'on') this.core.noteOn(m.note, m.vel);
      else if (m.type === 'off') this.core.noteOff(m.note);
    }

    process(inputs, outputs) {
      const core = this.core;
      core.loadCv(inputs);
      const mix = outputs[0] && outputs[0][0], out = outputs[1] && outputs[1][0], aux = outputs[2] && outputs[2][0];
      const Q = core.Q;
      let at = 0;
      if (this.events.length) {
        this.events.sort((a, b) => (a.frame || 0) - (b.frame || 0));
        while (this.events.length) {
          const off = Math.max(0, (this.events[0].frame || 0) - currentFrame);
          if (off >= Q) break;
          if (off > at) { core.render(mix, out, aux, at, off); at = off; }
          this.apply(this.events.shift());
        }
      }
      core.render(mix, out, aux, at, Q);
      return true;
    }
  }
  registerProcessor('macro-osc', MacroOscProcessor);
}
