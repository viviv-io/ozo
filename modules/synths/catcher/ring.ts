// nemen's AudioWorklet: 'nemen-ring', the always-on look-back (a RingCore from dsp.ts), loaded through Vite's
// `?worker&url` so its imports are bundled into one module (as dusud's is).
//   input 0  audio: every source nemen listens to (mic, tab, a bus tap, a hosted engine, a Playground cable)
//   input 1  catch gate (> 0.3 is high): a rising edge asks the page to catch the last N seconds
//   input 2  dice gate: a rising edge asks the page to roll a random region
// The ring is memory only: overwritten as it goes, cleared on { type: 'clear' }, never sent anywhere but the page.
import { RingCore } from './dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

type Msg =
  | { type: 'snap'; id: number; frames: number }
  | { type: 'mark'; id: number }
  | { type: 'peaks' }
  | { type: 'clear' }
  | { type: 'end' };

const GATE = 0.3;

class RingProcessor extends AudioWorkletProcessor {
  private core: RingCore;
  private stopped = false;
  private quiet = new Float32Array(128);
  private gates = [false, false];
  private peak = 0;
  private since = 0;
  constructor(options: { processorOptions?: { seconds?: number } }) {
    super();
    this.core = new RingCore(sampleRate, options.processorOptions?.seconds ?? 60);
    this.port.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data;
      if (m.type === 'snap') {
        const ch = this.core.snapshot(m.frames);
        this.port.postMessage({ type: 'snap', id: m.id, channels: ch, rate: sampleRate }, ch.map((c) => c.buffer));
      } else if (m.type === 'mark') this.port.postMessage({ type: 'mark', id: m.id, written: this.core.written });
      else if (m.type === 'peaks') this.port.postMessage({ type: 'peaks', ...this.core.peaks(), cols: this.core.cols });
      else if (m.type === 'clear') this.core.clear();
      else if (m.type === 'end') { this.core.clear(); this.stopped = true; }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const a = inputs[0];
    const n = a?.[0]?.length ?? 128;
    if (this.quiet.length < n) this.quiet = new Float32Array(n);
    const left = a?.[0] ?? this.quiet, right = a?.[1] ?? left;
    this.core.write(left, right, n);
    for (let i = 0; i < n; i++) { const v = Math.abs(left[i]!); if (v > this.peak) this.peak = v; }
    for (let g = 0; g < 2; g++) {
      const x = inputs[g + 1]?.[0];
      if (!x) { this.gates[g] = false; continue; }
      for (let i = 0; i < x.length; i++) {
        const high = x[i]! > GATE;
        if (high && !this.gates[g]) this.port.postMessage({ type: 'gate', which: g === 0 ? 'catch' : 'dice' });
        this.gates[g] = high;
      }
    }
    this.since += n;
    if (this.since >= sampleRate / 20) {
      this.port.postMessage({ type: 'level', peak: this.peak, written: this.core.written, filled: this.core.filled });
      this.peak = 0; this.since = 0;
    }
    return true;
  }
}

registerProcessor('nemen-ring', RingProcessor);
