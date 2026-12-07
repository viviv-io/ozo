// lopol's AudioWorklet: registers 'lopol-tracks', the loop engine (core.ts) on the audio clock. Inputs: 0 is the main
// input (the bus channel or engine lopol listens to); 1..8 a track's own audio in (a Playground cable; unconnected,
// the track records the main input); 9..16 a track's rec gate; 17..24 its play gate. Outputs: one stereo out per
// track. Loaded by node.ts through Vite's `?worker&url`.
import { LopolEngine, MAX_TRACKS, type LopolCommand, type LopolReply } from './core';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;

const GATE_HIGH = 0.3;

class LopolTracks extends AudioWorkletProcessor {
  private e: LopolEngine;
  private seen = new Map<number, number>();
  private gates = new Float32Array(MAX_TRACKS * 2);
  private blocks = 0;
  private z = new Float32Array(128);

  constructor(options?: { processorOptions?: { tracks?: number; messages?: LopolCommand[] } }) {
    super(options);
    this.e = new LopolEngine(sampleRate, options?.processorOptions?.tracks ?? 4, (m) => this.post(m));
    this.e.frame = currentFrame;
    for (const m of options?.processorOptions?.messages ?? []) this.e.handle(m);
    this.port.onmessage = (ev: MessageEvent<LopolCommand>) => { this.e.handle(ev.data); this.flush(); };
  }

  private post(m: LopolReply) {
    if (m.t === 'dump') this.port.postMessage(m, [m.l.buffer, m.r.buffer]);
    else this.port.postMessage(m);
  }

  private flush(force: number[] = []) {
    for (const i of new Set([...this.e.takeDirty(), ...force])) {
      const t = this.e.tracks[i]!;
      this.port.postMessage({ t: 'track', track: t.snapshot() } satisfies LopolReply);
      if (this.seen.get(i) !== t.version || force.includes(i)) {
        this.seen.set(i, t.version);
        const p = t.state === 'recording' ? this.e.recPeaks() : null;
        const q = p ?? this.e.peaks(i);
        this.port.postMessage({ t: 'peaks', i, lo: q.lo, hi: q.hi, version: t.version, ...(p ? { count: p.count } : {}) } satisfies LopolReply);
      }
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const n = outputs[0]?.[0]?.length ?? 128;
    if (this.z.length < n) this.z = new Float32Array(n);
    this.e.frame = currentFrame;
    const m = inputs[0] ?? [];
    const main = m[0] ? ([m[0], m[1] ?? m[0]] as const) : null;
    const own = Array.from({ length: MAX_TRACKS }, (_, i) => { const x = inputs[1 + i]; return x && x[0] ? ([x[0], x[1] ?? x[0]] as const) : null; });
    // gates: a rising edge presses the button
    for (let g = 0; g < MAX_TRACKS * 2; g++) {
      const ch = inputs[1 + MAX_TRACKS + g]?.[0];
      if (!ch) { this.gates[g] = 0; continue; }
      let s = 0; for (let j = 0; j < ch.length; j++) s += ch[j]!;
      const v = s / (ch.length || 1), was = this.gates[g]!;
      this.gates[g] = v;
      if (v > GATE_HIGH && was <= GATE_HIGH) this.e.gate(g % MAX_TRACKS, g < MAX_TRACKS ? 'rec' : 'play');
    }
    const out = Array.from({ length: MAX_TRACKS }, (_, i) => { const o = outputs[i]; return o && o[0] ? ([o[0], o[1] ?? o[0]] as const) : null; });
    this.e.process(main ?? [this.z, this.z], own, out, n);
    // the rings: changed tracks now, overdubs and recordings a few times a second
    this.blocks++;
    this.flush(this.blocks % 24 === 0 ? this.e.live() : []);
    return true;
  }
}

registerProcessor('lopol-tracks', LopolTracks);
