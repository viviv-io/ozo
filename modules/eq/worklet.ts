// beleb's AudioWorklet: registers 'beleb-eq'. Input 0 is the audio (stereo), input 1 the key (external sidechain).
// Loaded by node.ts through Vite's `?worker&url`, which bundles this file and its imports into one module.
import { BelebDsp } from './dsp';
import { type BelebMessage, type BelebMeterReply, handle } from './protocol';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

class BelebEq extends AudioWorkletProcessor {
  private dsp = new BelebDsp(sampleRate);
  private l = new Float32Array(128);
  private r = new Float32Array(128);
  private every = Math.round(sampleRate / 30);
  private count = 0;

  constructor(options?: { processorOptions?: { messages?: BelebMessage[] } }) {
    super(options);
    for (const m of options?.processorOptions?.messages ?? []) this.on(m, true);
    this.port.onmessage = (e: MessageEvent<BelebMessage>) => this.on(e.data, false);
  }

  private on(m: BelebMessage, first: boolean): void {
    const hz = handle(this.dsp, m, first);
    if (hz !== undefined) this.every = hz > 0 ? Math.round(sampleRate / hz) : 0;
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!;
    const n = out[0]?.length ?? 128;
    const inp = inputs[0] ?? [], key = inputs[1] ?? [];
    if (this.l.length < n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
    const a = inp[0], b = inp[1] ?? inp[0];
    if (a) this.l.set(a); else this.l.fill(0);
    if (b) this.r.set(b); else this.r.fill(0);
    const kl = key[0], kr = key[1] ?? key[0];
    this.dsp.process(this.l, this.r, n, kl, kr);
    out[0]?.set(this.l.subarray(0, n));
    out[1]?.set(this.r.subarray(0, n));
    if (this.every > 0 && (this.count += n) >= this.every) {
      this.count = 0;
      const m = this.dsp.meter;
      const reply: BelebMeterReply = { t: 'meter', dyn: Array.from(m.dyn), level: Array.from(m.level), auto: m.auto, latency: this.dsp.latency };
      this.port.postMessage(reply);
    }
    return true;
  }
}

registerProcessor('beleb-eq', BelebEq);
