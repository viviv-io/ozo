// punup's AudioWorklet: registers 'punup-mess', a stereo processor wrapping MessHost (host.ts). Input 0 is the audio;
// inputs 1..16 are gate cables, one per move (the Playground's ports). Loaded by node.ts through Vite's `?worker&url`.
import { MessHost, type MessMessage } from './host';
import { MOVES } from './rack';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

class PunupMess extends AudioWorkletProcessor {
  private host: MessHost;
  private l = new Float32Array(128);
  private r = new Float32Array(128);
  private gates: number[] = MOVES.map(() => NaN);

  constructor(options?: { processorOptions?: { messages?: MessMessage[] } }) {
    super(options);
    this.host = new MessHost(sampleRate, (m) => this.port.postMessage(m));
    for (const m of options?.processorOptions?.messages ?? []) this.host.handle(m, currentFrame);
    this.port.onmessage = (e: MessageEvent<MessMessage>) => this.host.handle(e.data, currentFrame);
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]!;
    const n = out[0]?.length ?? 128;
    const inp = inputs[0] ?? [];
    if (this.l.length < n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
    const a = inp[0], b = inp[1] ?? inp[0];
    if (a) this.l.set(a); else this.l.fill(0);
    if (b) this.r.set(b); else this.r.fill(0);
    let any = false;
    for (let i = 0; i < this.gates.length; i++) {
      const ch = inputs[i + 1]?.[0];
      if (!ch) { this.gates[i] = NaN; continue; }
      any = true;
      let s = 0; for (let j = 0; j < ch.length; j++) s += ch[j]!;
      this.gates[i] = s / (ch.length || 1);
    }
    if (any) this.host.applyGates(this.gates);
    this.host.process(this.l, this.r, n, currentFrame);
    out[0]?.set(this.l.subarray(0, n));
    out[1]?.set(this.r.subarray(0, n));
    return true;
  }
}

registerProcessor('punup-mess', PunupMess);
