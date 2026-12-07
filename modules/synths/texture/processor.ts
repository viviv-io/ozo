// The texture AudioWorklet: a thin shell around TextureCore (dsp.ts), which does all the DSP. The engine loads this
// file through Vite's `?worker&url`, so its imports are bundled into one worklet module.
// Messages in: params, run, on, off, alloff. Out: a level report about 10 times a second.
import { TextureCore, type TextureMessage } from './dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

class TextureProcessor extends AudioWorkletProcessor {
  private core = new TextureCore(sampleRate, (Math.random() * 1e9) | 0);
  private blocks = 0;
  private peak = 0;
  private acc = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<TextureMessage>) => {
      const m = e.data, c = this.core;
      switch (m.type) {
        case 'params': c.set(m.values); break;
        case 'run': c.setRun(m.on); break;
        case 'on': c.noteOn(m.key, m.vel); break;
        case 'off': c.noteOff(m.key); break;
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
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.acc / 37), peak: this.peak, running: this.core.running, keys: this.core.activeKeys });
      this.peak = 0; this.acc = 0;
    }
    return true;
  }
}

registerProcessor('texture-core', TextureProcessor);
