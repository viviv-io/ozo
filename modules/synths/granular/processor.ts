// dusud's AudioWorklet: two thin shells around dsp.ts, loaded through Vite's `?worker&url` so the imports are bundled
// into one module (as robor and sasas do).
//   granular-feed   one per engine. Keeps sources for every voice ({ type: 'source' } holds a decoded Pool sound's
//                   mip levels), and writes its input (the live input or a hosted engine) into the live ring. The
//                   ring is memory only: overwritten as it goes, cleared when the input stops, never sent or saved.
//   granular-voice  one per note: a GranularCore, stereo out, into the shared filter and amp tail (engine.ts).
// Both run in one audio thread, so the voices read the sources and share the grain budget (BUDGET) directly.
import { GranularCore, LiveFeed, dropSource, storeSource } from './dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

type FeedMsg =
  | { type: 'source'; id: string; rate: number; levels: Float32Array[] }
  | { type: 'drop'; id: string }
  | { type: 'freeze'; on: boolean }
  | { type: 'clear' }
  | { type: 'end' };

class FeedProcessor extends AudioWorkletProcessor {
  private feed: LiveFeed;
  private stopped = false;
  private mix = new Float32Array(128);
  private quiet = new Float32Array(128);
  constructor(options: { processorOptions?: { live?: string } }) {
    super();
    this.feed = new LiveFeed(sampleRate, options.processorOptions?.live ?? 'live');
    this.port.onmessage = (e: MessageEvent<FeedMsg>) => {
      const m = e.data;
      if (m.type === 'source') { storeSource(m.id, m.rate, m.levels); this.port.postMessage({ type: 'stored', id: m.id }); }
      else if (m.type === 'drop') dropSource(m.id);
      else if (m.type === 'freeze') this.feed.frozen = m.on;
      else if (m.type === 'clear') this.feed.clear();
      else if (m.type === 'end') { this.feed.dispose(); this.stopped = true; }
    };
  }
  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const ch = inputs[0];
    if (ch && ch.length) {
      let x = ch[0]!;
      if (ch.length > 1) {
        // Mono: the grains make their own stereo.
        if (this.mix.length !== x.length) this.mix = new Float32Array(x.length);
        const m = this.mix;
        m.fill(0);
        for (const c of ch) for (let i = 0; i < m.length; i++) m[i]! += c[i]! / ch.length;
        x = m;
      }
      this.feed.write(x);
    } else this.feed.write(this.quiet);
    return true;
  }
}

type VoiceMsg =
  | { type: 'set'; id: string; value: number }
  | { type: 'source'; id: string | null }
  | { type: 'scope'; on: boolean }
  | { type: 'end' };

interface VoiceOptions { values: Record<string, number>; source: string | null; note: number; root: number; seed: number; scope?: boolean }

class VoiceProcessor extends AudioWorkletProcessor {
  private core: GranularCore;
  private ended = false;
  private scope: boolean;
  private blocks = 0;
  constructor(options: { processorOptions: VoiceOptions }) {
    super();
    const o = options.processorOptions;
    this.core = new GranularCore(sampleRate, o.values, { note: o.note, root: o.root, seed: o.seed });
    this.core.setSource(o.source);
    this.scope = !!o.scope;
    this.port.onmessage = (e: MessageEvent<VoiceMsg>) => {
      const m = e.data;
      if (m.type === 'set') this.core.set(m.id, m.value);
      else if (m.type === 'source') this.core.setSource(m.id);
      else if (m.type === 'scope') this.scope = m.on;
      else if (m.type === 'end') { this.ended = true; this.core.dispose(); }
    };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.ended) return false;
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const L = out[0], R = out[1] ?? new Float32Array(L.length);
    this.core.process(L, R);
    // The scope: a few dozen numbers about 20 times a second, only while a page shows it.
    if (this.scope && ++this.blocks % 18 === 0) this.port.postMessage({ type: 'grains', pts: this.core.scope(), peak: this.core.peak });
    return true;
  }
}

registerProcessor('granular-feed', FeedProcessor);
registerProcessor('granular-voice', VoiceProcessor);
