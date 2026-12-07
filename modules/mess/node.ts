// The page side of punup: an AudioInsert ({ input, output }) around the 'punup-mess' worklet that is also a bus insert
// (LiveInsert: latency, tail, dispose) and a Playground node (Patchable: audio in and out, a gate port per move).
// Works before the worklet has loaded: input passes straight to output, and calls made meanwhile are replayed.
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import type { LiveInsert } from '../bus/inserts';
import type { MessMessage, MessReply } from './host';
import { MOVES } from './rack';
import workletUrl from './worklet.ts?worker&url';

/** Ports: audio in and out, one gate per move (named by move id), in MOVES order. */
export const PUNUP_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  ...MOVES.map((m): PortSpec => ({ id: m.id, label: m.label, dir: 'in', signal: 'gate' })),
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export interface PunupNode extends LiveInsert, Patchable {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly ready: Promise<void>;
  readonly context: BaseAudioContext;
  send(m: MessMessage): void;
  on(fn: (m: MessReply) => void): () => void;
  /** The AudioContext time of a frame the host reports (for scheduling against its beats). */
  readonly worklet: AudioWorkletNode | null;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function createPunupNode(ctx: BaseAudioContext): PunupNode {
  const input = ctx.createGain(), output = ctx.createGain();
  input.connect(output);
  let node: AudioWorkletNode | null = null;
  let disposed = false;
  const queue: MessMessage[] = [];
  const listeners = new Set<(m: MessReply) => void>();
  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl); loaded.set(ctx, p); }
  const ready = p.then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'punup-mess', { numberOfInputs: 1 + MOVES.length, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { messages: queue.splice(0) } });
    node.port.onmessage = (e: MessageEvent<MessReply>) => { for (const f of listeners) f(e.data); };
    // Swap the pass-through for punup with a 10 ms crossfade, so mounting it on a playing bus never clicks.
    const wet = ctx.createGain(); wet.gain.value = 0;
    input.connect(node).connect(wet).connect(output);
    const t = ctx.currentTime;
    wet.gain.setValueAtTime(0, t); wet.gain.linearRampToValueAtTime(1, t + 0.01);
    const dry = ctx.createGain(); dry.gain.value = 1;
    input.disconnect(output); input.connect(dry).connect(output);
    dry.gain.setValueAtTime(1, t); dry.gain.linearRampToValueAtTime(0, t + 0.01);
    setTimeout(() => { try { dry.disconnect(); input.disconnect(dry); } catch { /* gone */ } }, 60);
  });
  const api: PunupNode = {
    input, output, ready, context: ctx,
    // The limiter's lookahead (3 ms); the bus compensates other paths by this.
    latency: 0.003,
    tail: 12,
    get worklet() { return node; },
    send(m) { if (node) node.port.postMessage(m); else queue.push(m); },
    on(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    ports: PUNUP_PORTS,
    port(id): PortTarget | null {
      if (id === 'in') return { node: input, index: 0 };
      if (id === 'out') return { node: output, index: 0 };
      const i = MOVES.findIndex((m) => m.id === id);
      return i >= 0 && node ? { node, index: i + 1 } : null;
    },
    dispose() {
      disposed = true; listeners.clear();
      try { input.disconnect(); output.disconnect(); node?.disconnect(); } catch { /* gone */ }
      node?.port.close();
    },
  };
  return api;
}
