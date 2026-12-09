// robor, the vocoder (code name vocoder), behind the shared SynthEngine interface. One AudioWorklet runs the band
// bank, vovov as the default talker and the built-in carriers (dsp.ts). Around it this class wires the outside
// sources: an engine carrier hosted in this AudioContext (carriers.ts), the mic, or a looping Pool file.
//
// The mic opens only from micOn(), which a page calls from a visible button press. Nothing from the mic is
// recorded, stored or sent anywhere: it goes straight into the band filters and is gone. micOff() stops the device.
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import { CARRIERS, type HostableEngine } from './carriers';
import type { VocoderMessage } from './dsp';
import { BUILTIN_CARRIERS, PARAMS, PRESETS } from './params';
import processorUrl from './processor.ts?worker&url';

export interface VocoderLevel { rms: number; peak: number; frozen: boolean }
export interface PoolSound { path: string; name: string }

export class VocoderEngine implements SynthEngine {
  readonly id = 'vocoder';
  readonly name = 'robor';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = PRESETS;
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private carrierBus: GainNode | null = null;
  private talkerBus: GainNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private insert: AudioInsert | null = null;
  private queue: VocoderMessage[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private engines = new Map<number, HostableEngine>();
  private held = new Set<number>();
  private mic: { stream: MediaStream; node: MediaStreamAudioSourceNode } | null = null;
  private file: { src: AudioBufferSourceNode; gain: GainNode; name: string } | null = null;
  level: VocoderLevel = { rms: 0, peak: 0, frozen: false };
  onLevel: ((l: VocoderLevel) => void) | null = null;
  /** Mic or file state changed (for the page's indicators). */
  onSources: (() => void) | null = null;

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get micLive(): boolean { return this.mic !== null; }
  get fileName(): string | null { return this.file?.name ?? null; }
  /** The engine carrying now, if the carrier is an engine (for its preset picker). */
  get carrierEngine(): HostableEngine | null { return this.engines.get(this.values['car.source']!) ?? null; }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = new Master(ctx, this.volume);
      this.master!.label = this.name;
      if (this.insert) this.master.setInsert(this.insert);
      this.carrierBus = ctx.createGain();
      this.talkerBus = ctx.createGain();
      void ctx.audioWorklet.addModule(processorUrl).then(() => {
        const node = new AudioWorkletNode(ctx, 'vocoder-core', {
          numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2],
          channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
        });
        node.port.onmessage = (e: MessageEvent) => {
          const m = e.data as VocoderLevel & { type: string; message?: string };
          if (m.type === 'level') { this.level = { rms: m.rms, peak: m.peak, frozen: m.frozen }; this.onLevel?.(this.level); }
          else if (m.type === 'error') console.error('robor:', m.message);
        };
        this.carrierBus!.connect(node, 0, 0);
        this.talkerBus!.connect(node, 0, 1);
        node.connect(this.master!.input);
        this.node = node;
        node.port.postMessage({ type: 'params', values: this.values } satisfies VocoderMessage);
        for (const m of this.queue) node.port.postMessage(m);
        this.queue = [];
        this.useCarrier(this.values['car.source']!);
        this.resolveReady();
      }, (err: unknown) => console.error('robor: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private send(m: VocoderMessage): void {
    if (this.node) this.node.port.postMessage(m);
    else if (m.type !== 'params') this.queue.push(m);
  }

  /** Make the chosen engine carrier (once) inside this context; quiet the others. */
  private useCarrier(index: number): void {
    for (const [i, e] of this.engines) if (i !== index) { e.allOff(); e.run?.(false); }
    const entry = CARRIERS[index];
    if (!entry?.make || !this.ctx || !this.carrierBus) return;
    let e = this.engines.get(index);
    if (!e) {
      e = entry.make();
      e.hostIn(this.ctx, this.carrierBus);
      if (entry.preset) e.loadPreset(entry.preset);
      e.start();
      this.engines.set(index, e);
    }
    e.run?.(true);
  }

  private carrierNote(note: number): number { return note + 12 * this.values['car.oct']!; }

  noteOn(note: number, velocity = 0.8): void {
    this.start();
    const vel = clamp(velocity, 0, 1);
    this.held.add(note);
    this.send({ type: 'on', key: note, vel });
    this.carrierEngine?.noteOn(this.carrierNote(note), vel);
  }

  noteOff(note: number): void {
    this.held.delete(note);
    this.send({ type: 'off', key: note });
    this.carrierEngine?.noteOff(this.carrierNote(note));
  }

  allOff(): void {
    this.held.clear();
    this.queue = [];
    this.send({ type: 'alloff' });
    for (const e of this.engines.values()) e.allOff();
  }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`robor: no param ${id}`);
    const v = fit(spec, value);
    const was = this.values[id];
    if (id === 'car.source' || id === 'car.oct') {
      // keys held across the change: release them on the old carrier so nothing hangs
      for (const n of this.held) this.carrierEngine?.noteOff(this.carrierNote(n));
    }
    this.values[id] = v;
    this.send({ type: 'params', values: { [id]: v } });
    if (id === 'car.source' && v !== was) this.useCarrier(v);
    if (id === 'mod.source' && v !== 1) this.micOff();
    if (id === 'mod.source' && v !== 2) this.stopFile();
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`robor: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) throw new Error(`robor: no preset ${name}`);
    const next = { ...defaults(PARAMS), ...p.values };
    for (const spec of PARAMS) this.setParam(spec.id, next[spec.id]!);
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }

  setInsert(insert: AudioInsert | null): void {
    this.insert = insert;
    this.master?.setInsert(insert);
  }

  /** Live mic as the talker. Call only from a visible button press. Nothing is recorded or kept. */
  async micOn(): Promise<void> {
    const ctx = this.start();
    if (this.mic) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const node = ctx.createMediaStreamSource(stream);
    node.connect(this.talkerBus!);
    this.mic = { stream, node };
    this.setParam('mod.source', 1);
    this.onSources?.();
  }

  /** Stop the mic and release the device (the browser's mic indicator goes off). */
  micOff(): void {
    if (!this.mic) return;
    this.mic.node.disconnect();
    for (const t of this.mic.stream.getTracks()) t.stop();
    this.mic = null;
    this.onSources?.();
  }

  /** Approved Pool sounds, from ozo's local API (the same list the Library shows). */
  static async poolSounds(): Promise<PoolSound[]> {
    const r = await fetch('/api/sounds?sources=pool');
    if (!r.ok) throw new Error(`Pool list: ${r.status}`);
    const j = (await r.json()) as { sounds: PoolSound[] };
    return j.sounds.map((s) => ({ path: s.path, name: s.name }));
  }

  /** Loop a Pool sound as the talker (fades in over 30 ms; a new file replaces the old with a fade). */
  async playFile(sound: PoolSound): Promise<void> {
    const ctx = this.start();
    const r = await fetch(`/api/audio?p=${encodeURIComponent(sound.path)}`);
    if (!r.ok) throw new Error(`could not load ${sound.name}: ${r.status}`);
    const buf = await ctx.decodeAudioData(await r.arrayBuffer());
    this.stopFile();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.setTargetAtTime(1, ctx.currentTime, 0.01);
    src.connect(gain).connect(this.talkerBus!);
    src.start();
    this.file = { src, gain, name: sound.name };
    this.setParam('mod.source', 2);
    this.onSources?.();
  }

  stopFile(): void {
    if (!this.file || !this.ctx) return;
    const { src, gain } = this.file, t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, 0.01);
    src.stop(t + 0.08);
    setTimeout(() => gain.disconnect(), 150);
    this.file = null;
    this.onSources?.();
  }

  /** Freeze now (Hold) or let go. */
  freeze(on: boolean): void { this.setParam('voc.freeze', on ? 1 : 0); }

  /** Everything off: notes, mic, file. */
  dispose(): void {
    this.allOff();
    this.micOff();
    this.stopFile();
    for (const e of this.engines.values()) e.run?.(false);
  }
}

export { BUILTIN_CARRIERS };
