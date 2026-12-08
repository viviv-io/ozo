// The nature bed AudioWorklet: a thin shell around NatureCore (dsp.ts), which does all the DSP. The engine loads this
// file through Vite's `?worker&url`, so its imports are bundled into one worklet module.
// Messages in: params, run, on, off, fire, alloff. Out: a level report about 10 times a second, with the events
// the scene fired since the last one (trigger out).
import { NatureCore, type NatureMessage } from './dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

class NatureProcessor extends AudioWorkletProcessor {
  private core = new NatureCore(sampleRate);
  private blocks = 0;
  private peak = 0;
  private acc = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<NatureMessage>) => {
      const m = e.data, c = this.core;
      switch (m.type) {
        case 'params': c.set(m.values); break;
        case 'run': c.setRun(m.on); break;
        case 'on': c.noteOn(m.key, m.vel); break;
        case 'off': c.noteOff(m.key); break;
        case 'fire': c.fire(m.kind, m.vel); break;
        case 'alloff': c.allOff(); break;
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const L = out[0], R = out[1] ?? new Float32Array(L.length);
    this.core.process(L, R);
    this.peak = Math.max(this.peak, this.core.peak);
    this.acc += this.core.rms ** 2;
    if (++this.blocks % 37 === 0) {
      const events = this.core.events; this.core.events = [];
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.acc / 37), peak: this.peak, running: this.core.running, voices: this.core.voices, events });
      this.peak = 0; this.acc = 0;
    }
    return true;
  }
}

registerProcessor('nature-core', NatureProcessor);
