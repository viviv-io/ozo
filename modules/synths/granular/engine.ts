// dusud, the granular synth (code name granular). Each note is one AudioWorklet voice (processor.ts, a GranularCore)
// making a cloud of grains, then the shared low-pass with its envelope and the amp envelope (engine/chain.ts), so
// key-up uses the same click-free release as every engine. Up to 8 voices, stolen by engine/voices.ts.
//
// The grains read one source at a time, shared by every voice:
//   - an approved Pool sound, by id, through lupul's routes (/api/sampler/sounds and /audio: approved vt ids only;
//     staged stg ids only behind the same "include staged" switch; rejected never). Decoded in the page, mixed to
//     mono, cut into mip levels (sampler/dsp.ts buildMips) and sent once to the audio thread. Never copied or saved.
//   - the live input: opened only by liveOn(), which a page calls from a visible button. It goes into a ring of
//     about 5.5 s in memory that is overwritten as it goes and cleared by liveOff(); nothing is recorded, saved
//     or sent.
//   - another engine's output: the engine is hosted in this AudioContext (PolyEngine.hostIn, as robor does) and
//     plays one held feed note into the same ring.
import { filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import type { SynthEngine } from '../engine/types';
import { LEVELS } from './dsp';
import { PARAMS, PRESETS } from './params';
import { buildMips, chooseRoot, detectPitch, mono } from '../sampler/dsp';
import processorUrl from './processor.ts?worker&url';

/** The core's output stays under 1; this brings a voice up to sit with the other engines before the shared voice peak (raised from 2 after the gallery measured Cloud Pad at about 0.018 RMS; the master limiter still guards chords). */
const GRAIN_GAIN = 3.5;

export interface LoadedSound { id: string; rate: number; length: number; peaks: Float32Array; root: number; rootFrom: string; seconds: number }

export type HostedEngine = SynthEngine & { hostIn(ctx: AudioContext, dest: AudioNode): void; run?(on: boolean): void };

/** Engines that can feed the grains: hosted in dusud's context, holding one note (C3) into the live ring. */
export const FEED_ENGINES: readonly { label: string; preset: string; note: number; make: () => Promise<HostedEngine> }[] = [
  { label: 'gonog: Bowed Drone', preset: 'Bowed Drone', note: 48, make: async () => new (await import('../physical/engine')).PhysicalSynth(2) },
  { label: 'wawaw: Slow Glass Pad', preset: 'Slow Glass Pad', note: 48, make: async () => new (await import('../three-osc/engine')).ThreeOscSynth() },
  { label: 'tabat: Thin Pulse Pad', preset: 'Thin Pulse Pad', note: 48, make: async () => new (await import('../wavetable/engine')).WavetableSynth() },
  { label: 'sasas: Night wind', preset: 'Night wind', note: 48, make: async () => new (await import('../texture/engine')).TextureEngine() },
];

export type SourceKind = 'none' | 'pool' | 'live' | 'engine';

let engines = 0;

export class GranularEngine extends PolyEngine {
  readonly id = 'granular';
  readonly name = 'dusud';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  private feed: AudioWorkletNode | null = null;
  private feedBus: GainNode | null = null;
  private readonly liveId = `live-${engines++}`;
  private stored = new Set<string>();
  private sounds = new Map<string, { info: LoadedSound; levels: Float32Array[] }>();
  private seed = 1;
  private voices = new Map<AudioWorkletNode, number[]>();
  /** Grain streams (stream()) and their share of the Density control. */
  private streams = new Map<AudioWorkletNode, number>();
  private scopeOn = false;
  private mic: { stream: MediaStream; node: MediaStreamAudioSourceNode } | null = null;
  private hosted = new Map<number, HostedEngine>();
  private feeding: number | null = null;
  /** The source now: kind, and for a Pool sound its id. */
  source: { kind: SourceKind; id: string | null } = { kind: 'none', id: null };
  /** Called with the sound id each time a note starts on a Pool sound (credits, as lupul does). */
  onPlay: ((soundId: string) => void) | null = null;
  /** Source or input state changed (the page's indicators). */
  onSources: (() => void) | null = null;

  constructor(voices = 8) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(processorUrl);
    const feed = new AudioWorkletNode(ctx, 'granular-feed', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { live: this.liveId } });
    this.feedBus = ctx.createGain();
    this.feedBus.connect(feed);
    // A silent path to the output keeps the feed pulled by the graph; it is never heard.
    const mute = ctx.createGain(); mute.gain.value = 0;
    feed.connect(mute).connect(ctx.destination);
    this.feed = feed;
    feed.port.postMessage({ type: 'freeze', on: !!this.values.freeze });
    await Promise.all([...this.sounds.keys()].map((id) => this.send(id)));
  }

  /** Sends a decoded sound's mip levels to the audio thread once. */
  private send(id: string): Promise<void> {
    const s = this.sounds.get(id);
    if (!this.feed || !s || this.stored.has(id)) return Promise.resolve();
    const feed = this.feed;
    const levels = s.levels.map((l) => l.slice());
    return new Promise((resolve) => {
      const done = (e: MessageEvent) => { if (e.data?.type === 'stored' && e.data.id === id) { feed.port.removeEventListener('message', done); this.stored.add(id); resolve(); } };
      feed.port.addEventListener('message', done);
      feed.port.start();
      feed.port.postMessage({ type: 'source', id, rate: s.info.rate, levels }, levels.map((l) => l.buffer));
    });
  }

  /** Adds decoded audio under a sound id (mono, mip levels; the root from the catalog key or a clear pitch). */
  addSound(id: string, channels: Float32Array[], rate: number, catalogKey = ''): LoadedSound {
    const m = mono(channels.slice(0, 2));
    const det = detectPitch(m, rate);
    const { root, from } = chooseRoot(catalogKey, det);
    const W = 600, per = Math.max(1, Math.floor(m.length / W)), peaks = new Float32Array(W);
    for (let x = 0; x < W; x++) { let p = 0; for (let i = x * per; i < (x + 1) * per && i < m.length; i++) p = Math.max(p, Math.abs(m[i]!)); peaks[x] = p; }
    const info: LoadedSound = { id, rate, length: m.length, peaks, root, rootFrom: from, seconds: m.length / rate };
    this.sounds.set(id, { info, levels: buildMips(m.slice(), LEVELS) });
    this.stored.delete(id);
    void this.send(id);
    return info;
  }

  /** Fetches and decodes a Pool sound by id through lupul's route (call after a click). */
  async loadUrl(id: string, url: string, catalogKey = ''): Promise<LoadedSound> {
    const have = this.sounds.get(id);
    if (have) return have.info;
    const ctx = this.start();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${id}: ${res.status} ${await res.text().catch(() => '')}`.trim());
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
    return this.addSound(id, chans, buf.sampleRate, catalogKey);
  }

  sound(id: string | null): LoadedSound | undefined { return id ? this.sounds.get(id)?.info : undefined; }

  /** Set a sound's root (keyboard mode plays it at this key). */
  setRoot(id: string, root: number): void {
    const s = this.sounds.get(id);
    if (s) { s.info.root = Math.max(0, Math.min(127, Math.round(root))); s.info.rootFrom = 'manual'; }
  }

  /** The root keyboard mode tracks from: the Pool sound's, or the feed note for live and engine sources. */
  private root(): number {
    if (this.source.kind === 'pool') return this.sound(this.source.id)?.root ?? 60;
    if (this.source.kind === 'engine' && this.feeding !== null) return FEED_ENGINES[this.feeding]!.note;
    return 60;
  }

  private sourceId(): string | null {
    if (this.source.kind === 'pool') return this.source.id;
    if (this.source.kind === 'live' || this.source.kind === 'engine') return this.liveId;
    return null;
  }

  private use(kind: SourceKind, id: string | null = null): void {
    if (kind !== 'live') this.liveOff(false);
    if (kind !== 'engine') this.stopFeed(false);
    this.source = { kind, id };
    const sid = this.sourceId();
    for (const node of this.voices.keys()) node.port.postMessage({ type: 'source', id: sid });
    this.onSources?.();
  }

  /** Grains from a loaded Pool sound. */
  usePool(id: string): void { if (this.sounds.has(id)) this.use('pool', id); }

  get liveOpen(): boolean { return this.mic !== null; }

  /** The live input as the source. Call only from a visible button press. Memory only, nothing recorded or saved. */
  async liveOn(): Promise<void> {
    const ctx = this.start();
    await this.ready;
    if (this.mic) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const node = ctx.createMediaStreamSource(stream);
    node.connect(this.feedBus!);
    this.mic = { stream, node };
    this.use('live');
  }

  /** Stop the input, release the device (the browser's indicator goes off) and clear the ring. */
  liveOff(notify = true): void {
    if (!this.mic) return;
    this.mic.node.disconnect();
    for (const t of this.mic.stream.getTracks()) t.stop();
    this.mic = null;
    this.feed?.port.postMessage({ type: 'clear' });
    if (notify) this.onSources?.();
  }

  get feedEngine(): number | null { return this.feeding; }

  /** The feed's input (into the live ring), for a host that patches its own signal in; null before `ready`. */
  feedInput(): AudioNode | null { return this.feedBus; }

  /** A patched signal (feedInput) as the source: the live ring, without opening the device. */
  useInput(): void { this.use('live'); }

  /** Another engine as the source: hosted here (once), holding its feed note into the ring. */
  async startFeed(index: number): Promise<void> {
    const entry = FEED_ENGINES[index];
    if (!entry) return;
    const ctx = this.start();
    await this.ready;
    this.stopFeed(false);
    let e = this.hosted.get(index);
    if (!e) {
      e = await entry.make();
      e.hostIn(ctx, this.feedBus!);
      e.loadPreset(entry.preset);
      e.start();
      await e.ready;
      this.hosted.set(index, e);
    }
    e.run?.(true);
    e.noteOn(entry.note, 0.8);
    this.feeding = index;
    this.use('engine');
  }

  stopFeed(notify = true): void {
    if (this.feeding === null) return;
    const e = this.hosted.get(this.feeding);
    e?.allOff(); e?.run?.(false);
    this.feeding = null;
    this.feed?.port.postMessage({ type: 'clear' });
    if (notify) this.onSources?.();
  }

  setParam(id: string, value: number): void {
    super.setParam(id, value);
    if (id === 'freeze') this.feed?.port.postMessage({ type: 'freeze', on: !!this.values.freeze });
    if (id.startsWith('amp.') || id.startsWith('filt') || id.startsWith('filter.')) return;
    for (const [node, density] of this.streams) node.port.postMessage({ type: 'set', id, value: id === 'density' ? value * density : value });
  }

  /** Grain streams: raw voices with no envelope or filter, each its own AudioWorklet node (stereo out), for hosts that
   *  place every stream on its own (dusud · binaural puts each one at a point around the head). A stream's density is
   *  `share` of the Density control, so `n` streams with share 1/n add up to the same cloud. Call after `ready`. */
  stream(dest: AudioNode, share = 1): { node: AudioWorkletNode; stop(): void } {
    const ctx = this.start();
    const v = this.values;
    const node = new AudioWorkletNode(ctx, 'granular-voice', {
      numberOfInputs: 0, outputChannelCount: [2],
      processorOptions: { values: { ...v, density: (v.density ?? 20) * share }, source: this.sourceId(), note: this.root(), root: this.root(), seed: this.seed++, scope: this.scopeOn },
    });
    this.voices.set(node, []);
    this.streams.set(node, share);
    node.port.onmessage = (e: MessageEvent) => { if (e.data?.type === 'grains') this.voices.set(node, e.data.pts as number[]); };
    node.connect(dest);
    return {
      node,
      stop: () => { node.port.postMessage({ type: 'end' }); node.disconnect(); this.voices.delete(node); this.streams.delete(node); },
    };
  }

  /** Ask the voices for their grains (the page's scope); off when no one looks. */
  setScope(on: boolean): void {
    this.scopeOn = on;
    for (const node of this.voices.keys()) node.port.postMessage({ type: 'scope', on });
  }

  /** The grains sounding now, from every voice: [where 0..1, semitones, pan, level] each. */
  grains(): number[] { return [...this.voices.values()].flat(); }

  /** Everything off: notes, the live input, the feed engine. */
  dispose(): void {
    this.allOff();
    this.liveOff();
    this.stopFeed();
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const node = new AudioWorkletNode(ctx, 'granular-voice', {
      numberOfInputs: 0, outputChannelCount: [2],
      processorOptions: { values: { ...v }, source: this.sourceId(), note, root: this.root(), seed: this.seed++, scope: this.scopeOn },
    });
    this.voices.set(node, []);
    node.port.onmessage = (e: MessageEvent) => { if (e.data?.type === 'grains') this.voices.set(node, e.data.pts as number[]); };
    const gain = ctx.createGain(); gain.gain.value = GRAIN_GAIN;
    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff: v['filter.cutoff']!, res: v['filter.res']!, envOct: v['filter.env']!, amp: this.env('amp'), filt: this.env('filt'), velocity,
    }, t, (at) => {
      setTimeout(() => { node.port.postMessage({ type: 'end' }); node.disconnect(); gain.disconnect(); this.voices.delete(node); }, Math.max(0, (at - ctx.currentTime) * 1000) + 30);
    }, (id, value) => {
      if (id.startsWith('amp.') || id.startsWith('filt') || id.startsWith('filter.')) return;
      node.port.postMessage({ type: 'set', id, value });
    });
    node.connect(gain).connect(input);
    if (this.source.kind === 'pool' && this.source.id) this.onPlay?.(this.source.id);
    return voice;
  }
}
