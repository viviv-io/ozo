// The nature bed engine (public name murum, code name nature), behind the shared SynthEngine interface, so a page
// or the instrument registry can drive it like the other synths. Like sasas it sits beside PolyEngine: one
// AudioWorklet runs the whole scene (NatureCore in dsp.ts), and it reuses the core's Master (volume, limiter, analyser).
// The scene runs free once started (`run(true)`); keys fire events (a bird call, a log pop, thunder), velocity is
// closeness. `onEvent` hears every event the scene fires (trigger out), for sparks on a page or another engine.
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import type { NatureEvent, NatureMessage } from './dsp';
import { type EventKind, PARAMS, PRESETS } from './params';
import processorUrl from './processor.ts?worker&url';

export interface NatureLevel { rms: number; peak: number; running: boolean; voices: number }

export class NatureEngine implements SynthEngine {
  readonly id = 'nature';
  readonly name = 'murum';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = PRESETS;
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private queue: NatureMessage[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private isRunning = false;
  private insert: AudioInsert | null = null;
  level: NatureLevel = { rms: 0, peak: 0, running: false, voices: 0 };
  onLevel: ((l: NatureLevel) => void) | null = null;
  onEvent: ((e: NatureEvent) => void) | null = null;

  setInsert(insert: AudioInsert | null): void {
    this.insert = insert;
    this.master?.setInsert(insert);
  }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get running(): boolean { return this.isRunning; }

  /** Play inside another page's AudioContext, into `dest` (the stream's mix, 8 Dec 2026), as PolyEngine.hostIn does.
   *  Call before start(); the engine keeps its own limiter. */
  private host: { ctx: AudioContext; dest: AudioNode } | null = null;
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error('murum: already started; host it before start()');
    this.host = { ctx, dest };
  }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'playback' });
      this.ctx = ctx;
      this.master = new Master(ctx, this.volume, this.host?.dest);
      this.master!.label = this.name;
      if (this.insert) this.master.setInsert(this.insert);
      void ctx.audioWorklet.addModule(processorUrl).then(() => {
        const node = new AudioWorkletNode(ctx, 'nature-core', { numberOfInputs: 0, outputChannelCount: [2] });
        node.port.onmessage = (e: MessageEvent) => {
          const m = e.data as NatureLevel & { type: string; events: NatureEvent[] };
          if (m.type !== 'level') return;
          this.level = { rms: m.rms, peak: m.peak, running: m.running, voices: m.voices };
          this.onLevel?.(this.level);
          if (this.onEvent) for (const ev of m.events) this.onEvent(ev);
        };
        node.connect(this.master!.input);
        this.node = node;
        node.port.postMessage({ type: 'params', values: this.values } satisfies NatureMessage);
        for (const m of this.queue) node.port.postMessage(m);
        this.queue = [];
        this.resolveReady();
      }, (err: unknown) => console.error('murum: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private send(m: NatureMessage): void {
    if (this.node) this.node.port.postMessage(m);
    else if (m.type !== 'params') this.queue.push(m);
  }

  /** Start or stop the scene (a slow fade, never a click). */
  run(on: boolean): void {
    if (on) this.start();
    this.isRunning = on;
    this.send({ type: 'run', on });
  }

  noteOn(note: number, velocity = 0.8): void { this.start(); this.send({ type: 'on', key: note, vel: clamp(velocity, 0, 1) }); }
  noteOff(note: number): void { this.send({ type: 'off', key: note }); }
  allOff(): void { this.queue = this.queue.filter((m) => m.type === 'run'); this.send({ type: 'alloff' }); }

  /** Fire one event now (Play mode). `closeness` 0..1. */
  fire(kind: EventKind, closeness = 0.8): void { this.start(); this.send({ type: 'fire', kind, vel: clamp(closeness, 0, 1) }); }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`nature: no param ${id}`);
    const v = fit(spec, value);
    this.values[id] = v;
    this.send({ type: 'params', values: { [id]: v } });
  }

  /** Several params at once (the pad moves two). */
  setParams(values: Record<string, number>): void {
    const out: Record<string, number> = {};
    for (const [id, value] of Object.entries(values)) {
      const spec = PARAMS.find((p) => p.id === id);
      if (!spec) throw new Error(`nature: no param ${id}`);
      out[id] = this.values[id] = fit(spec, value);
    }
    this.send({ type: 'params', values: out });
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`nature: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) throw new Error(`nature: no preset ${name}`);
    const seed = this.values['seed'] ?? 4127, quality = this.values['quality'] ?? 0;
    this.values = { ...defaults(PARAMS), ...p.values, seed, quality };
    this.send({ type: 'params', values: this.values });
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }

  /** Stop everything and free the worklet (the scene fades first). */
  dispose(): void {
    this.run(false);
    this.allOff();
    const node = this.node;
    setTimeout(() => node?.disconnect(), 400);
  }
}
