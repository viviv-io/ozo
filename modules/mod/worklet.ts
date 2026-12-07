// cosoc's AudioWorklet: registers 'cosoc-lfo', a bank of LFOs with one mono output each (sample-accurate CV at audio
// rate) and one optional gate input each (retrigger). Loaded by node.ts through Vite's `?worker&url`.
import { type LfoHostMessage, LfoBankHost } from './host';
import type { LfoSpec } from './lfo';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

class CosocLfo extends AudioWorkletProcessor {
  private host: LfoBankHost;
  constructor(options?: { processorOptions?: { specs?: Partial<LfoSpec>[]; messages?: LfoHostMessage[] } }) {
    super(options);
    this.host = new LfoBankHost(sampleRate, options?.processorOptions?.specs ?? [{}]);
    for (const m of options?.processorOptions?.messages ?? []) this.host.handle(m, currentFrame);
    this.port.onmessage = (e: MessageEvent<LfoHostMessage>) => this.host.handle(e.data, currentFrame);
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const n = outputs[0]?.[0]?.length ?? 128;
    this.host.process(outputs.map((o) => o[0]), n, currentFrame, inputs.map((i) => i[0]));
    return true;
  }
}

registerProcessor('cosoc-lfo', CosocLfo);
