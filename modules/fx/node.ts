// The page side of kerek (the FX rack): an AudioInsert ({ input, output }) wrapping the 'kerek-rack' worklet, with a
// mirror of the rack's state so save() is instant, and nobon (the macro tool) calls. Works before the worklet has
// loaded: input passes straight to output until then, and every call made meanwhile is replayed on load.
//
//   const fx = createRackNode(engine.start(), { rack: myRack });
//   engine.setInsert(fx);               // voices -> kerek -> the engine's limiter
//   fx.setParam('s2', 'decay', 6);
//   fx.useStage(); fx.command('build'); // nobon's stage rack and macros, then the stream's !build
import type { AudioInsert } from '../synths/engine/types';
import { effectByType } from './effects/index';
import type { CvBinding, HostMessage, HostReply } from './host';
import { type MacroDef, type Modulation, type NobonLfo, type NobonState, stageMacros, stageRack } from './macro';
import { EMPTY_RACK, type RackState, parseRack } from './rack';
import workletUrl from './worklet.ts?worker&url';

export interface RackNode extends AudioInsert {
  readonly input: GainNode;
  readonly output: GainNode;
  /** Resolves once the worklet runs (before then the rack passes sound through untouched). */
  readonly ready: Promise<void>;
  /** Seconds the rack rings after input stops (the longest tail of its slots that are on). */
  readonly tail: number;
  readonly latency: number;
  load(rack: RackState): void;
  /** The current rack as JSON (a mirror kept on this side, so it is instant). */
  save(): RackState;
  setParam(slot: string, id: string, value: number): void;
  setOn(slot: string, on: boolean): void;
  setMix(slot: string, mix: number): void;
  setOutDb(db: number): void;
  /** Tempo, and optionally which beat falls at AudioContext time `at` (default now). Synced effects and nobon follow. */
  clock(bpm: number, beat?: number, at?: number): void;
  // nobon
  /** Load nobon's stage: its rack (every slot at rest) and its macros (transitions, stage macros, mood knobs). */
  useStage(): void;
  setMacros(state: NobonState | { version: 1; macros: MacroDef[] }): void;
  macro(id: string, v: number): void;
  ramp(id: string, from: number, to: number, startBeat: number, endBeat: number, shape?: string): void;
  hold(id: string, v?: number): void;
  release(id: string): void;
  modulate(id: string, mod: Modulation | null): void;
  /** nobon's LFOs on one knob (cosoc): replaces its list; depth fades in when on, out when off. */
  lfos(id: string, lfos: NobonLfo[]): void;
  /** An external CV into one knob (cevec), -1..1; NaN unplugs. */
  cv(id: string, v: number): void;
  launch(transition: string, opts?: { bars?: number; quantize?: number; at?: number }): void;
  /** Stream owner commands: build, drop, breakdown, rewind. */
  command(name: string): void;
  /** Everything back to rest (panic). */
  resetMacros(): void;
  /** The worklet node once ready (CV input n+1 is cv binding n), else null. */
  readonly worklet: AudioWorkletNode | null;
  /** Latest macro values from the audio thread (about 30 a second), launches and errors. */
  on(fn: (m: HostReply) => void): () => void;
  dispose(): void;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

export function createRackNode(ctx: BaseAudioContext, opts: { rack?: RackState; cv?: readonly CvBinding[] } = {}): RackNode {
  const input = ctx.createGain(), output = ctx.createGain();
  input.connect(output); // pass-through until the worklet is in
  let mirror: RackState = structuredClone(opts.rack ?? EMPTY_RACK);
  let node: AudioWorkletNode | null = null;
  let disposed = false;
  const queue: HostMessage[] = [{ t: 'load', rack: mirror }];
  const listeners = new Set<(m: HostReply) => void>();
  const send = (m: HostMessage) => { if (node) node.port.postMessage(m); else queue.push(m); };
  const slot = (id: string) => mirror.slots.find((s) => s.id === id);

  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl); loaded.set(ctx, p); }
  const ready = p.then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'kerek-rack', { numberOfInputs: 1 + (opts.cv?.length ?? 0), numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { messages: queue.splice(0), cv: [...(opts.cv ?? [])] } });
    node.port.onmessage = (e: MessageEvent<HostReply>) => { for (const f of listeners) f(e.data); };
    // Swap the pass-through for the rack: connect the new path first, then drop the direct one.
    input.connect(node).connect(output);
    input.disconnect(output);
  });

  const api: RackNode = {
    input, output, ready, latency: 0,
    get worklet() { return node; },
    get tail() { return Math.max(0, ...mirror.slots.filter((s) => s.on).map((s) => effectByType(s.type)?.tail ?? 0)); },
    load(rack) { mirror = structuredClone(parseRack(rack)); send({ t: 'load', rack: mirror }); },
    save() { return structuredClone(mirror); },
    setParam(s, id, v) { const x = slot(s); if (x) x.params[id] = v; send({ t: 'param', slot: s, id, v }); },
    setOn(s, on) { const x = slot(s); if (x) x.on = on; send({ t: 'on', slot: s, on }); },
    setMix(s, v) { const x = slot(s); if (x) x.mix = v; send({ t: 'mix', slot: s, v }); },
    setOutDb(db) { mirror.outDb = db; send({ t: 'out', db }); },
    clock(bpm, beat, at) {
      const frame = at === undefined ? undefined : Math.round(at * ctx.sampleRate);
      send(beat === undefined ? { t: 'clock', bpm } : { t: 'clock', bpm, beat, frame: frame ?? Math.round(ctx.currentTime * ctx.sampleRate) });
    },
    useStage() { api.load(stageRack(effectByType)); api.setMacros({ version: 1, macros: stageMacros() }); },
    setMacros(state) { send({ t: 'macros', state }); },
    macro(id, v) { send({ t: 'macro', id, v }); },
    ramp(id, from, to, start, end, shape) { send({ t: 'ramp', id, from, to, start, end, shape }); },
    hold(id, v) { send({ t: 'hold', id, v }); },
    release(id) { send({ t: 'release', id }); },
    modulate(id, mod) { send({ t: 'modulate', id, mod }); },
    lfos(id, lfos) { send({ t: 'lfos', id, lfos }); },
    cv(id, v) { send({ t: 'cv', id, v }); },
    launch(transition, o = {}) { send({ t: 'launch', transition, ...o }); },
    command(name) { send({ t: 'command', name }); },
    resetMacros() { send({ t: 'reset' }); },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {
      disposed = true;
      listeners.clear();
      try { input.disconnect(); output.disconnect(); node?.disconnect(); } catch { /* already gone */ }
      node?.port.close();
    },
  };
  return api;
}
