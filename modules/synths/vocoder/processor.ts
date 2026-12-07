// The vocoder AudioWorklet: a thin shell around VocoderCore (dsp.ts). Input 0 is an engine carrier, input 1 an
// outside talker (the mic or a Pool file); vovov and the built-in carriers run inside the core. Loaded through
// Vite's `?worker&url`, so its imports (vovov's VoxSynth, pipip's ChipCore) are bundled into one module.
import { VocoderCore, type VocoderMessage } from './dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

class VocoderProcessor extends AudioWorkletProcessor {
  private core = new VocoderCore(sampleRate);
  private blocks = 0;
  private peak = 0;
  private acc = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<VocoderMessage>) => {
      const m = e.data, c = this.core;
      try {
        switch (m.type) {
          case 'params': c.set(m.values); break;
          case 'on': c.noteOn(m.key, m.vel); break;
          case 'off': c.noteOff(m.key); break;
          case 'alloff': c.allOff(); break;
        }
      } catch (err) { this.port.postMessage({ type: 'error', message: String(err) }); }
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const L = out[0], R = out[1] ?? new Float32Array(L.length);
    this.core.process(L, R, inputs[0], inputs[1]);
    this.peak = Math.max(this.peak, this.core.peak);
    this.acc += this.core.rms ** 2;
    if (++this.blocks % 37 === 0) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.acc / 37), peak: this.peak, frozen: this.core.frozen });
      this.peak = 0; this.acc = 0;
    }
    return true;
  }
}

registerProcessor('vocoder-core', VocoderProcessor);
