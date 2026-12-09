// sasas, the texture engine (code name texture), behind the shared SynthEngine interface, so a page or the instrument registry can drive it
// like the other synths. Like vovov it sits beside PolyEngine: one AudioWorklet runs the whole bed and the pitched
// noise voices (TextureCore in dsp.ts), and it reuses the core's Master (volume, safety limiter, analyser).
// The bed runs free once started (`run(true)`); keys play pitched resonant noise and can steer the sub drone.
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import type { TextureMessage } from './dsp';
import { PARAMS, PRESETS } from './params';
import processorUrl from './processor.ts?worker&url';

export interface TextureLevel { rms: number; peak: number; running: boolean; keys: number }

export class TextureEngine implements SynthEngine {
  readonly id = 'texture';
  readonly name = 'sasas';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = PRESETS;
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private queue: TextureMessage[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private isRunning = false;
  level: TextureLevel = { rms: 0, peak: 0, running: false, keys: 0 };
  onLevel: ((l: TextureLevel) => void) | null = null;

  private host: { ctx: AudioContext; dest: AudioNode } | null = null;
  private insert: AudioInsert | null = null;

  /** Play inside another engine's context, into `dest` (the vocoder's carrier input), instead of the speakers. Before start(). */
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error('sasas: already started; host it before start()');
    this.host = { ctx, dest };
  }

  /** Effects between the bed and the limiter (see Master.setInsert). Kept if called before start(). */
  setInsert(insert: AudioInsert | null): void {
    this.insert = insert;
    this.master?.setInsert(insert);
  }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get running(): boolean { return this.isRunning; }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = new Master(ctx, this.volume, this.host?.dest);
      this.master!.label = this.name;
      if (this.insert) this.master.setInsert(this.insert);
      void ctx.audioWorklet.addModule(processorUrl).then(() => {
        const node = new AudioWorkletNode(ctx, 'texture-core', { numberOfInputs: 0, outputChannelCount: [2] });
        node.port.onmessage = (e: MessageEvent) => {
          const m = e.data as TextureLevel & { type: string };
          if (m.type === 'level') { this.level = { rms: m.rms, peak: m.peak, running: m.running, keys: m.keys }; this.onLevel?.(this.level); }
        };
        node.connect(this.master!.input);
        this.node = node;
        node.port.postMessage({ type: 'params', values: this.values } satisfies TextureMessage);
        for (const m of this.queue) node.port.postMessage(m);
        this.queue = [];
        this.resolveReady();
      }, (err: unknown) => console.error('sasas: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private send(m: TextureMessage): void {
    if (this.node) this.node.port.postMessage(m);
    else if (m.type !== 'params') this.queue.push(m);
  }

  /** Start or stop the bed (a 60 ms fade, never a click). */
  run(on: boolean): void {
    if (on) this.start();
    this.isRunning = on;
    this.send({ type: 'run', on });
  }

  noteOn(note: number, velocity = 0.8): void { this.start(); this.send({ type: 'on', key: note, vel: clamp(velocity, 0, 1) }); }
  noteOff(note: number): void { this.send({ type: 'off', key: note }); }
  allOff(): void { this.queue = this.queue.filter((m) => m.type === 'run'); this.send({ type: 'alloff' }); }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`texture: no param ${id}`);
    const v = fit(spec, value);
    this.values[id] = v;
    this.send({ type: 'params', values: { [id]: v } });
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`texture: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) throw new Error(`texture: no preset ${name}`);
    this.values = { ...defaults(PARAMS), ...p.values };
    this.send({ type: 'params', values: this.values });
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }

  /** Stop everything and free the worklet (the bed fades first). */
  dispose(): void {
    this.run(false);
    this.allOff();
    const node = this.node;
    setTimeout(() => node?.disconnect(), 200);
  }
}
