// The shared main-thread half of the WebAssembly engines (polop, rinir): one AudioWorkletNode runs the whole engine
// (voices are allocated inside it), its .wasm is fetched and compiled here and handed to the worklet as a
// WebAssembly.Module, so the worklet instantiates it synchronously. Volume, limiter and analyser are the shared
// Master; notes carry their exact frame, so the arp and step sequencer play sample-exact.
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import type { Patchable, PortSpec, PortTarget } from './ports';

type Msg = { type: string; [k: string]: unknown };

const modules = new Map<string, Promise<WebAssembly.Module>>();
/** Compiles each .wasm once per page. */
export function loadWasm(url: URL): Promise<WebAssembly.Module> {
  let p = modules.get(url.href);
  if (!p) {
    p = fetch(url.href).then((r) => {
      if (!r.ok) throw new Error(`${url.pathname}: ${r.status}`);
      return r.arrayBuffer();
    }).then((b) => WebAssembly.compile(b));
    modules.set(url.href, p);
  }
  return p;
}

export interface WasmEngineSpec {
  id: string;
  name: string;
  processor: URL;
  processorName: string;
  wasm: URL;
  params: readonly ParamSpec[];
  presets: readonly Preset[];
  ports: readonly PortSpec[];
  /** Output channels per worklet output, in order. */
  outputs: readonly number[];
  /** Gain from the worklet's mix output into the Master (headroom for stacked voices). */
  peak: number;
}

export abstract class WasmEngine implements SynthEngine, Patchable {
  readonly id: string;
  readonly name: string;
  readonly params: readonly ParamSpec[];
  readonly presets: readonly Preset[];
  readonly ports: readonly PortSpec[];
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private workletNode: AudioWorkletNode | null = null;
  protected values: Record<string, number>;
  private volume = 0.7;
  private insert: AudioInsert | null = null;
  private host: { ctx: AudioContext; dest: AudioNode } | null = null;
  private pending: Msg[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  /** Keys held now. */
  readonly held = new Set<number>();

  constructor(private readonly spec: WasmEngineSpec) {
    this.id = spec.id;
    this.name = spec.name;
    this.params = spec.params;
    this.presets = spec.presets;
    this.ports = spec.ports;
    this.values = defaults(spec.params);
  }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  /** The worklet node (null until ready). The Playground patches its inputs and outputs through port(). */
  get node(): AudioWorkletNode | null { return this.workletNode; }

  /** Play inside another AudioContext, into `dest`. Call before start(). */
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error(`${this.name}: already started; host it before start()`);
    this.host = { ctx, dest };
  }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = (this.ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' }));
      this.master = new Master(ctx, this.volume, this.host?.dest);
      this.master!.label = this.name;
      if (this.insert) this.master.setInsert(this.insert);
      const s = this.spec;
      void Promise.all([loadWasm(s.wasm), ctx.audioWorklet.addModule(s.processor.href)]).then(([module]) => {
        const node = new AudioWorkletNode(ctx, s.processorName, {
          numberOfInputs: s.ports.filter((p) => p.dir === 'in').length,
          numberOfOutputs: s.outputs.length,
          outputChannelCount: [...s.outputs],
          channelCountMode: 'max',
          processorOptions: { module, values: { ...this.values } },
        });
        const amp = ctx.createGain();
        amp.gain.value = s.peak;
        node.connect(amp, 0).connect(this.master!.input);
        this.workletNode = node;
        for (const m of this.pending) node.port.postMessage(m);
        this.pending = [];
        this.resolveReady();
      }, (err: unknown) => console.error(`${this.name}: could not start`, err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  port(id: string): PortTarget | null {
    if (!this.workletNode) return null;
    const ins = this.ports.filter((p) => p.dir === 'in');
    const outs = this.ports.filter((p) => p.dir === 'out');
    const i = ins.findIndex((p) => p.id === id);
    if (i >= 0) return { node: this.workletNode, index: i };
    const o = outs.findIndex((p) => p.id === id);
    return o >= 0 ? { node: this.workletNode, index: o } : null;
  }

  protected post(m: Msg): void {
    if (this.workletNode) this.workletNode.port.postMessage(m);
    else this.pending.push(m);
  }

  private frame(at?: number): number {
    const ctx = this.ctx!;
    return Math.round(Math.max(ctx.currentTime, at ?? 0) * ctx.sampleRate);
  }

  noteOn(note: number, velocity = 0.8, at?: number): void {
    this.start();
    this.held.add(note);
    this.post({ type: 'on', note, vel: clamp(velocity, 0, 1), frame: this.frame(at) });
  }

  noteOff(note: number, at?: number): void {
    this.held.delete(note);
    if (!this.ctx) { this.pending = this.pending.filter((m) => !(m.type === 'on' && m.note === note)); return; }
    this.post({ type: 'off', note, frame: this.frame(at) });
  }

  allOff(): void {
    this.held.clear();
    this.pending = this.pending.filter((m) => m.type === 'set');
    if (this.ctx) this.post({ type: 'all-off' });
  }

  pitchBend(semitones: number): void { this.post({ type: 'bend', semis: clamp(semitones, -24, 24) }); }

  setParam(id: string, value: number): void {
    const spec = this.params.find((p) => p.id === id);
    if (!spec) throw new Error(`${this.name}: no param ${id}`);
    const v = fit(spec, value);
    this.values[id] = v;
    this.post({ type: 'set', id, value: v });
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`${this.name}: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = this.presets.find((x) => x.name === name);
    if (!p) throw new Error(`${this.name}: no preset ${name}`);
    const next = { ...defaults(this.params), ...p.values };
    if (!this.workletNode) this.pending = this.pending.filter((m) => m.type !== 'set');
    for (const spec of this.params) this.setParam(spec.id, next[spec.id]!);
  }

  setInsert(insert: AudioInsert | null): void {
    this.insert = insert;
    this.master?.setInsert(insert);
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }
}
