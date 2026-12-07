// A fake AudioContext for the bus tests: nodes record their connections and params record their automation, so the
// tests check the wiring and replay the ramps without a browser.
import type { ParamEvent } from './laws';

export class FakeParam {
  events: ParamEvent[] = [];
  constructor(public value: number, readonly owner: FakeNode, readonly name: string) {}
  setValueAtTime(v: number, at: number) { this.events.push({ kind: 'set', value: v, at }); this.value = v; return this; }
  linearRampToValueAtTime(v: number, at: number) { this.events.push({ kind: 'ramp', value: v, at }); this.value = v; return this; }
  cancelScheduledValues(at: number) { this.events.push({ kind: 'cancel', at }); return this; }
  setTargetAtTime(v: number) { this.value = v; return this; }
}

let seq = 0;
export class FakeNode {
  readonly id = ++seq;
  outs = new Set<FakeNode | FakeParam>();
  [k: string]: unknown;
  constructor(readonly ctx: FakeContext, readonly type: string, params: Record<string, number> = {}) {
    for (const [k, v] of Object.entries(params)) this[k] = new FakeParam(v, this, k);
  }
  connect<T extends FakeNode | FakeParam>(d: T): T { this.outs.add(d); return d; }
  disconnect(d?: FakeNode | FakeParam) { if (d) { if (!this.outs.delete(d)) throw new Error('not connected'); } else this.outs.clear(); }
}

export class FakeContext {
  currentTime = 0;
  sampleRate = 48000;
  state = 'running';
  readonly destination = new FakeNode(this, 'destination');
  nodes: FakeNode[] = [];
  private mk(type: string, params: Record<string, number> = {}) { const n = new FakeNode(this, type, params); this.nodes.push(n); return n; }
  createGain() { return this.mk('gain', { gain: 1 }); }
  createStereoPanner() { return this.mk('pan', { pan: 0 }); }
  createAnalyser() { const n = this.mk('analyser'); n.fftSize = 1024; n.getFloatTimeDomainData = (b: Float32Array) => b.fill(0); return n; }
  createDelay() { return this.mk('delay', { delayTime: 0 }); }
  createDynamicsCompressor() { const n = this.mk('comp', { threshold: 0, knee: 0, ratio: 1, attack: 0, release: 0 }); n.reduction = 0; return n; }
  createBiquadFilter() { return this.mk('biquad', { frequency: 350, Q: 1, gain: 0 }); }
  createWaveShaper() { return this.mk('shaper'); }
  createConvolver() { return this.mk('convolver'); }
  createBuffer(ch: number, len: number, sr: number) { const d = Array.from({ length: ch }, () => new Float32Array(len)); return { sampleRate: sr, length: len, getChannelData: (i: number) => d[i]! }; }
  createMediaStreamDestination() { const n = this.mk('stream-dest'); n.stream = { id: `stream-${n.id}` }; return n; }
  resume() { return Promise.resolve(); }
  /** Is there a path of connections from a to b (through nodes, ending at a node or param)? */
  reaches(a: FakeNode, b: FakeNode | FakeParam): boolean {
    const seen = new Set<FakeNode>(); const stack = [a];
    while (stack.length) {
      const n = stack.pop()!;
      for (const o of n.outs) { if (o === b) return true; if (o instanceof FakeNode && !seen.has(o)) { seen.add(o); stack.push(o); } }
    }
    return false;
  }
}

export interface SinkLog { device: string | null; stream: unknown; stopped: boolean }
/** A RouterEnv whose later() runs at once and whose sinks log their devices. */
export function fakeEnv(fail?: (id: string) => string | null) {
  const sinks: SinkLog[] = [];
  return {
    sinks,
    env: {
      later: (f: () => void) => f(),
      sink(stream: MediaStream) {
        const log: SinkLog = { device: null, stream, stopped: false };
        sinks.push(log);
        return { async setDevice(id: string) { const err = fail?.(id); if (err) throw new Error(err); log.device = id; }, stop() { log.stopped = true; } };
      },
    },
  };
}
