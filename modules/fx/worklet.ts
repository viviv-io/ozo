// The FX rack's AudioWorklet: registers 'kerek-rack', a stereo in/out processor wrapping RackHost (host.ts). Loaded
// by node.ts through Vite's `?worker&url`, which bundles this file and its imports into one module.
import { type CvBinding, type HostMessage, RackHost } from './host';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

class KerekRack extends AudioWorkletProcessor {
  private host: RackHost;
  private l = new Float32Array(128);
  private r = new Float32Array(128);

  private cvValues: number[] = [];

  constructor(options?: { processorOptions?: { messages?: HostMessage[]; cv?: CvBinding[] } }) {
    super(options);
    this.host = new RackHost(sampleRate, (m) => this.port.postMessage(m));
    this.host.bindCv(options?.processorOptions?.cv ?? []);
    for (const m of options?.processorOptions?.messages ?? []) this.host.handle(m, currentFrame);
    this.port.onmessage = (e: MessageEvent<HostMessage>) => this.host.handle(e.data, currentFrame);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!;
    const n = out[0]?.length ?? 128;
    const inp = inputs[0] ?? [];
    if (this.l.length < n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
    // Mono in plays on both sides; no input is silence (tails keep ringing).
    const a = inp[0], b = inp[1] ?? inp[0];
    if (a) this.l.set(a); else this.l.fill(0);
    if (b) this.r.set(b); else this.r.fill(0);
    // CV inputs 1..k: the block's mean of channel 0; an unconnected input has no channels (NaN = unplugged).
    const k = this.host.cvBindings.length;
    if (k) {
      for (let i = 0; i < k; i++) {
        const ch = inputs[i + 1]?.[0];
        if (!ch) { this.cvValues[i] = NaN; continue; }
        let sum = 0; for (let j = 0; j < ch.length; j++) sum += ch[j]!;
        this.cvValues[i] = sum / (ch.length || 1);
      }
      this.host.applyCv(this.cvValues);
    }
    this.host.process(this.l, this.r, n, currentFrame);
    out[0]?.set(this.l.subarray(0, n));
    out[1]?.set(this.r.subarray(0, n));
    return true;
  }
}

registerProcessor('kerek-rack', KerekRack);
