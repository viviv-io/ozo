// wubuw, the analog-style mono synth (code name sub37). Unlike the polyphonic engines it is one voice: one
// AudioWorklet node runs the whole synth (processor.js), because a mono synth's note stack, glide, legato and duo
// mode all act on that one voice. Notes go to the worklet with their exact frame, so the arp and step sequencer
// (`modules/sequencer`, tikit) play it sample-exact. Volume, the soft limiter and the analyser are the shared Master.
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import { PARAMS, PRESETS, type Sub37Preset } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
/** The core peaks at 1; this keeps a driven, resonant patch near the limiter's knee rather than through it. */
export const VOICE_PEAK = 0.5;

type Msg = { type: string; [k: string]: unknown };

export class Sub37Synth implements SynthEngine {
  readonly id = 'sub37';
  readonly name = 'wubuw';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Sub37Preset[] = PRESETS;
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private insert: AudioInsert | null = null;
  private host: { ctx: AudioContext; dest: AudioNode } | null = null;
  private pending: Msg[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  /** Keys held now (the engine's own count, for the demo and tests). */
  readonly held = new Set<number>();

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }

  /** Play inside another engine's AudioContext, into `dest` (see PolyEngine.hostIn). Call before start(). */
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
      void ctx.audioWorklet.addModule(PROCESSOR_URL.href).then(() => {
        const node = new AudioWorkletNode(ctx, 'sub37-synth', {
          numberOfInputs: 0, outputChannelCount: [1], processorOptions: { values: { ...this.values }, seed: 1 },
        });
        const amp = ctx.createGain();
        amp.gain.value = VOICE_PEAK;
        node.connect(amp).connect(this.master!.input);
        this.node = node;
        for (const m of this.pending) node.port.postMessage(m);
        this.pending = [];
        this.resolveReady();
      }, (err: unknown) => console.error(`${this.name}: could not start`, err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private post(m: Msg): void {
    if (this.node) this.node.port.postMessage(m);
    else this.pending.push(m);
  }

  private frame(at?: number): number {
    const ctx = this.ctx!;
    const t = Math.max(ctx.currentTime, at ?? 0);
    return Math.round(t * ctx.sampleRate);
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

  /** The pitch wheel, in semitones (the Instruments host scales it); `bend.range` scales a normalised wheel instead. */
  pitchBend(semitones: number): void { this.post({ type: 'bend', semis: clamp(semitones, -24, 24) }); }

  /** A wheel position -1..1 times this patch's bend range. */
  bendWheel(pos: number): void { this.pitchBend(clamp(pos, -1, 1) * this.values['bend.range']!); }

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
    // A preset is one message per param; queued ones before start are squashed to the last value each.
    if (!this.node) this.pending = this.pending.filter((m) => m.type !== 'set');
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
