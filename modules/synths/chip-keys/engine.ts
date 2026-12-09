// pipip on the keys (code name chip): the chiptune voices played live from a keyboard, behind the shared SynthEngine
// interface, so the Instruments page and Keys can play pipip like any other engine. The tracker (../chip) plays
// songs; this plays keys. It reuses the tracker's sound core as it is (chip/processor.js, the 'chip-core' worklet)
// and its chips, waves and samples, and sends one tick of channel states 60 times a second (core.ts makes them).
// Ticks go with frame 0, so the core applies each at once: a key sounds on the next audio block.
import { Master } from '../engine/master';
import { type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import { SAMPLES, tableFrom } from '../chip/samples';
import { ChipKeysCore, TICK } from './core';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('../chip/processor.js', import.meta.url);
const CHANNELS = 8;
/** The Wave (4-bit) channel's table: a soft, slightly hollow ramp drawn for pipip on the keys. */
export const KEY_TABLE = [15, 15, 14, 14, 13, 12, 12, 11, 10, 10, 9, 8, 8, 7, 7, 6, 9, 8, 8, 7, 6, 6, 5, 4, 4, 3, 3, 2, 1, 1, 0, 0];

export class ChipKeysEngine implements SynthEngine {
  readonly id = 'chip-keys';
  readonly name = 'pipip';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = PRESETS;
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private core = new ChipKeysCore(CHANNELS);
  private timer: ReturnType<typeof setInterval> | null = null;
  private volume = 0.7;
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });

  constructor() { this.core.values = defaults(PARAMS); }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  /** Voices still sounding (tests, meters). */
  get active(): number { return this.core.active; }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = new Master(ctx, this.volume);
      this.master!.label = this.name;
      void ctx.audioWorklet.addModule(PROCESSOR_URL.href).then(() => {
        const node = new AudioWorkletNode(ctx, 'chip-core', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { channels: CHANNELS } });
        node.port.postMessage({ type: 'samples', samples: SAMPLES.map((s) => ({ kind: s.kind, data: s.data, rate: s.rate })) });
        node.port.postMessage({ type: 'table', id: 0, table: tableFrom(KEY_TABLE) });
        node.connect(this.master!.input);
        this.node = node;
        this.sendOutput();
        this.resolveReady();
      }, (err: unknown) => console.error('pipip: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private now(): number { return this.ctx?.currentTime ?? 0; }

  private pans: number[] | null = null;
  /** Channel pans from modules/space (hard LRRL like an Amiga, half, soft modern); null is the light default spread. */
  setChannelPans(pans: readonly number[] | null): void {
    this.pans = pans ? Array.from({ length: CHANNELS }, (_, i) => pans[i % pans.length] ?? 0) : null;
    this.sendOutput();
  }
  get channels(): number { return CHANNELS; }

  private sendOutput(): void {
    const { bits, rate } = this.core.output();
    // A light spread so chords sit wide (or modules/space's tracker pans); chip-core's own gain keeps eight voices under the limiter.
    const pans = this.pans ?? Array.from({ length: CHANNELS }, (_, i) => ((i % 4) - 1.5) * 0.12);
    this.node?.port.postMessage({ type: 'output', pans, bits, rate, gain: 0.55 });
  }

  private push(): void {
    if (!this.node) return;
    this.node.port.postMessage({ type: 'tick', frame: 0, ch: this.core.tick(this.now()) });
    if (this.core.active === 0) this.halt();
  }

  private run(): void {
    if (!this.timer) this.timer = setInterval(() => this.push(), TICK * 1000);
  }

  private halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  noteOn(note: number, velocity = 0.8): void {
    this.start();
    this.core.noteOn(note, clamp(velocity, 0, 1), this.now());
    void this.ready.then(() => { this.push(); this.run(); });
  }

  noteOff(note: number): void {
    this.core.noteOff(note, this.now());
    this.push();
  }

  allOff(): void {
    this.core.allOff();
    this.push();
    this.halt();
  }

  pitchBend(semitones: number): void { this.core.bend = clamp(semitones, -24, 24); }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`pipip: no param ${id}`);
    this.core.values = { ...this.core.values, [id]: fit(spec, value) };
    if (id === 'chip' || id.startsWith('crush.')) this.sendOutput();
  }

  getParam(id: string): number {
    const v = this.core.values[id];
    if (v === undefined) throw new Error(`pipip: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) throw new Error(`pipip: no preset ${name}`);
    this.core.values = { ...defaults(PARAMS), ...p.values };
    this.sendOutput();
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }
}
