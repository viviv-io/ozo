// rinir (code name resonator): the AudioWorklet. Plain JavaScript with no imports (a worklet module loads on its
// own); the tests run ResonatorCore directly. The sound is the WebAssembly build of the resonator DSP (MIT code by
// Emilie Gillet, see README.md), driven through our shim (dsp/shim.cc), which also allocates its 1 to 4 voices.
//
// Inputs (channel 0 is read; the audio input sums every channel):
//   0 pitch (V/oct: 1.0 = one octave up)   1 strum (rising edge over 0.5)   2 FM (V/oct, scaled by FM amount)
//   3 structure   4 brightness   5 damping   6 position  (added to the knob, -1..1)
//   7 audio (replaces the internal exciter; onsets strum it when nothing is on the strum input)
// Outputs: 0 the mix (stereo: OUT left, AUX right, narrowed by `width`, raised by `gain`, DC-blocked), 1 OUT, 2 AUX
// (as the module). The module's own level is low for single strums (a pluck peaks near 0.03 to 0.1), hence `gain`. With more than one voice
// the module sends odd and even voices to OUT and AUX, so the mix spreads a chord across the field.

export const PORTS_IN = ['pitch', 'strum', 'fm', 'structure', 'brightness', 'damping', 'position', 'audio'];
export const PORTS_OUT = ['mix', 'out', 'aux'];
export const MODELS = ['Modal', 'Sympathetic strings', 'String', 'FM voice', 'Sympathetic, in key', 'String and reverb'];

/** The shim's parameter slots (shim.cc enum Param). `width` and `gain` (dB on the mix) are handled here. */
export const SLOTS = { model: 0, polyphony: 1, structure: 2, brightness: 3, damping: 4, position: 5, transpose: 6, 'fm.amount': 7 };

export const CORE_DEFAULTS = {
  model: 0, polyphony: 4, structure: 0.4, brightness: 0.6, damping: 0.6, position: 0.3, transpose: 0, 'fm.amount': 1,
  width: 0.8, gain: 8.5,
};

export class ResonatorCore {
  /** `wasm`: a WebAssembly.Module (or Instance). */
  constructor(wasm, sampleRate, values = {}) {
    const inst = wasm instanceof WebAssembly.Instance ? wasm : new WebAssembly.Instance(wasm, {});
    this.x = inst.exports;
    if (this.x._initialize) this.x._initialize();
    this.x.init(sampleRate);
    this.sampleRate = sampleRate;
    this.dcCoef = 1 - (2 * Math.PI * 5) / sampleRate;
    this.xl = 0; this.yl = 0; this.xr = 0; this.yr = 0;
    this.Q = this.x.quantum();
    this.audioChannels = this.x.audio_channels();
    this.v = { ...CORE_DEFAULTS };
    this.bendSemis = 0;
    this.views();
    this.setAll(values);
  }

  views() {
    const buf = this.x.memory.buffer;
    if (this.buf === buf) return;
    this.buf = buf;
    this.cv = new Float32Array(buf, this.x.cv_ptr(), PORTS_IN.length * this.audioChannels * this.Q);
    this.chans = new Int32Array(buf, this.x.cv_channels_ptr(), PORTS_IN.length);
    this.out = new Float32Array(buf, this.x.out_ptr(), 2 * this.Q);
  }

  set(id, value) {
    this.v[id] = value;
    if (id in SLOTS) this.x.set_param(SLOTS[id], value);
  }

  setAll(values) { for (const k of Object.keys({ ...CORE_DEFAULTS, ...values })) this.set(k, values[k] ?? CORE_DEFAULTS[k]); }

  /** Strums the next voice at this note. The module has no velocity and no note-off: the string rings out. */
  noteOn(note) { this.x.note_on(note + this.bendSemis); }
  noteOff() {}
  allOff() {}
  /** Bends the notes struck from now on (a resonator already ringing keeps its pitch). */
  bend(semis) { this.bendSemis = semis; }

  /** Copies this quantum's CV (inputs[port][channel] Float32Arrays). */
  loadCv(inputs) {
    this.views();
    const { Q, audioChannels } = this;
    for (let p = 0; p < PORTS_IN.length; p++) {
      const chans = inputs && inputs[p] ? inputs[p] : [];
      const n = Math.min(chans.length, p === 7 ? audioChannels : 1);
      this.chans[p] = n;
      for (let c = 0; c < n; c++) this.cv.set(chans[c].subarray(0, Q), (p * audioChannels + c) * Q);
    }
  }

  /** Renders frames [from, to) into the mix's left/right and the raw OUT/AUX (any may be null). */
  render(left, right, out, aux, from = 0, to = this.Q) {
    if (to <= from) return;
    this.x.process(from, to - from);
    this.views();
    const Q = this.Q, w = Math.min(1, Math.max(0, this.v.width)), g = 10 ** (this.v.gain / 20);
    // width 1: OUT left, AUX right; width 0: both sides get their average.
    const near = 0.5 + 0.5 * w, far = 1 - near, k = this.dcCoef;
    for (let i = from; i < to; i++) {
      const o = this.out[i], x = this.out[Q + i];
      if (out) out[i] = o;
      if (aux) aux[i] = x;
      // The mix gets a 5 Hz DC blocker (the FM voice can sit off centre); OUT and AUX stay as the module gives them.
      const ml = g * (near * o + far * x), mr = g * (near * x + far * o);
      this.yl = ml - this.xl + k * this.yl; this.xl = ml;
      this.yr = mr - this.xr + k * this.yr; this.xr = mr;
      if (left) left[i] = this.yl;
      if (right) right[i] = this.yr;
    }
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class ResonatorProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = options.processorOptions || {};
      this.core = new ResonatorCore(o.module, sampleRate, o.values || {});
      this.events = [];
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'set') this.core.set(m.id, m.value);
        else if (m.type === 'all-off') this.events = [];
        else if (m.type === 'bend') this.core.bend(m.semis);
        else if (m.type === 'on') this.events.push(m);
      };
    }

    process(inputs, outputs) {
      const core = this.core;
      core.loadCv(inputs);
      const mix = outputs[0] || [], left = mix[0] || null, right = mix[1] || null;
      const out = outputs[1] && outputs[1][0], aux = outputs[2] && outputs[2][0];
      const Q = core.Q;
      let at = 0;
      if (this.events.length) {
        this.events.sort((a, b) => (a.frame || 0) - (b.frame || 0));
        while (this.events.length) {
          const off = Math.max(0, (this.events[0].frame || 0) - currentFrame);
          if (off >= Q) break;
          if (off > at) { core.render(left, right, out, aux, at, off); at = off; }
          core.noteOn(this.events.shift().note);
        }
      }
      core.render(left, right, out, aux, at, Q);
      return true;
    }
  }
  registerProcessor('resonator', ResonatorProcessor);
}
