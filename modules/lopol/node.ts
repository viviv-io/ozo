// The page side of lopol: the 'lopol-tracks' worklet with a stable input (the main input), one stable output per track,
// and each track as a Playground node (Patchable): audio in (a track's own source, which replaces the main input
// while a cable is in), a rec gate, a play gate and audio out. Works before the worklet has loaded: calls made
// meanwhile are queued and replayed. A track's in, rec and play ports resolve once the worklet is ready (null before).
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import { MAX_TRACKS, type LopolCommand, type LopolReply } from './core';
import workletUrl from './worklet.ts?worker&url';

/** One track's ports (signal conventions as in synths/wasm-dsp/ports.ts: gate > 0.3 is high). */
export const TRACK_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  { id: 'rec', label: 'Rec / dub', dir: 'in', signal: 'gate' },
  { id: 'play', label: 'Play / stop', dir: 'in', signal: 'gate' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export interface LopolNode {
  readonly context: BaseAudioContext;
  /** Connect the source lopol listens to here. */
  readonly input: GainNode;
  /** One stable stereo out per track (0..7). */
  readonly outs: readonly GainNode[];
  readonly ready: Promise<void>;
  send(m: LopolCommand, transfer?: Transferable[]): void;
  on(fn: (m: LopolReply) => void): () => void;
  /** Track i as a Playground node. */
  track(i: number): Patchable;
  dispose(): void;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function createLopolNode(ctx: BaseAudioContext, tracks = 4): LopolNode {
  const input = ctx.createGain();
  const outs = Array.from({ length: MAX_TRACKS }, () => ctx.createGain());
  let node: AudioWorkletNode | null = null;
  let disposed = false;
  const queue: LopolCommand[] = [];
  const listeners = new Set<(m: LopolReply) => void>();
  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl); loaded.set(ctx, p); }
  const ready = p.then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'lopol-tracks', {
      numberOfInputs: 1 + MAX_TRACKS * 3, numberOfOutputs: MAX_TRACKS, outputChannelCount: Array(MAX_TRACKS).fill(2),
      channelCount: 2, channelCountMode: 'explicit', processorOptions: { tracks, messages: queue.splice(0) },
    });
    node.port.onmessage = (e: MessageEvent<LopolReply>) => { for (const f of listeners) f(e.data); };
    input.connect(node, 0, 0);
    outs.forEach((o, i) => node!.connect(o, i));
  });
  return {
    context: ctx, input, outs, ready,
    send(m, transfer) { if (node) node.port.postMessage(m, transfer ?? []); else queue.push(m); },
    on(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    track(i) {
      return {
        ports: TRACK_PORTS,
        port(id): PortTarget | null {
          // inputs go straight to the worklet (a proxy node would always look connected): null until it is ready
          if (id === 'in') return node ? { node, index: 1 + i } : null;
          if (id === 'rec') return node ? { node, index: 1 + MAX_TRACKS + i } : null;
          if (id === 'play') return node ? { node, index: 1 + MAX_TRACKS * 2 + i } : null;
          if (id === 'out') return { node: outs[i]!, index: 0 };
          return null;
        },
      };
    },
    dispose() {
      disposed = true; listeners.clear();
      try { input.disconnect(); node?.disconnect(); for (const g of outs) g.disconnect(); } catch { /* gone */ }
      node?.port.close();
    },
  };
}
