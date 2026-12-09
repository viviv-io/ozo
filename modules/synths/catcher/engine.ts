// nemen, the sample-anything engine (code name catcher; experimental). It grabs sound from any source and makes it
// playable at once. Built beside lupul (the sampler) and dusud (the granular synth) rather than inside them: it hosts
// one of each in its own AudioContext and plays the capture through whichever the mode needs, so the resampling,
// zones, slicing and grains are theirs, not a second copy.
//
//   sources -> ringIn -> 'nemen-ring' (the always-on look-back, memory only)
//                                 |  catch the last N s, record, drop a file, a URL, a video's soundtrack
//                                 v
//                           take(): trim, measure, tag
//                       /                               \
//   lupul (hosted): One-shot, Keys, Slices          dusud (hosted): Freeze (grains from the capture)
//                       \                               /
//          Master: input -> [lofi rack: yesey wear -> kuruk crush -> rezer low-pass] -> (user insert) -> limiter
//
// Sources: the mic or a line input, a browser tab or the system sound (getDisplayMedia, audio only), a dropped file or
// a video's soundtrack, a URL, another ozo engine (hosted here, as dusud does), any bus channel or the master (a bus
// tap), or a Playground cable into the `in` port. Nothing is uploaded or saved: captures live in this page's memory and
// are gone on reload. Opening a device or tab only ever happens from a button press, and liveInputs() lists what is
// open so the page can show maia-ui's LiveInputBadge.
//
// A Playground node (Patchable): in (audio), catch and dice (gates), out (audio). On the bus it mounts as inst:catcher
// through hostIn, like every hostable engine.
import { createRackNode, type RackNode } from '../../fx/node';
import type { RackState } from '../../fx/rack';
import { FEED_ENGINES, GranularEngine, type HostedEngine } from '../granular/engine';
import { SamplerEngine } from '../sampler/engine';
import { Master } from '../engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../engine/types';
import type { Patchable, PortSpec, PortTarget } from '../wasm-dsp/ports';
import { type Measure, cut, measure, randomRegion, seeded, trimSilence, varispeedSplit } from './dsp';
import { LOFI_MAP, MODE_FREEZE, MODE_KEYS, MODE_ONESHOT, MODE_SLICES, PARAMS, PRESETS } from './params';
import ringUrl from './ring.ts?worker&url';

/** How far back the ring reaches (seconds). Stereo float at 48 kHz: about 23 MB. */
export const RING_SECONDS = 60;
/** Captures kept in the list (older ones drop off the list). */
export const KEEP = 8;
/** Captures quieter than this peak are raised to it (-1 dBFS). */
export const NORMAL_PEAK = 0.891;

export const PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  { id: 'catch', label: 'Catch', dir: 'in', signal: 'gate' },
  { id: 'dice', label: 'Dice', dir: 'in', signal: 'gate' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export type SourceKind = 'mic' | 'line' | 'tab' | 'system' | 'file' | 'video' | 'url' | 'bus' | 'engine' | 'cable' | 'ring';

export interface Capture {
  id: string;
  label: string;
  source: SourceKind;
  rate: number;
  channels: Float32Array[];
  measure: Measure;
  /** Root key lupul plays it from. */
  root: number;
  at: number;
}

/** A source being listened to now (the page's LiveInputBadge reads these). */
export interface LiveSource { id: string; kind: 'mic' | 'line' | 'tab' | 'system' | 'bus' | 'other'; label: string }

/** lupul's mode for each of nemen's (Freeze plays on dusud). */
const SAMPLER_MODE: Record<number, number> = { [MODE_ONESHOT]: 1, [MODE_KEYS]: 0, [MODE_SLICES]: 2 };

/** The lofi chain as a kerek rack: yesey's wear (wow, flutter, drive, vinyl), kuruk's crush, rezer's low-pass. */
export function lofiRack(v: Record<string, number>): RackState {
  const on = !!v['lofi.on'];
  return {
    version: 1,
    slots: [
      { id: 'wear', type: 'retro', on, mix: 1, params: { mode: v['lofi.character']!, amount: v['lofi.amount']!, wobble: v['lofi.wobble']!, noise: v['lofi.noise']! } },
      { id: 'crush', type: 'crush', on, mix: 1, params: { bits: v['lofi.bits']!, rate: v['lofi.rate']!, antiAlias: 1 } },
      { id: 'tone', type: 'filter', on, mix: 1, params: { type: 1, cutoff: v['lofi.lowpass']!, resonance: 0.1 } },
    ],
  };
}

export class CatcherEngine implements SynthEngine, Patchable {
  readonly id = 'catcher';
  readonly name = 'nemen';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = PRESETS;
  readonly ports = PORTS;
  /** The hosted players. */
  readonly sampler = new SamplerEngine(16);
  readonly grains = new GranularEngine(8);
  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private host: { ctx: AudioContext; dest: AudioNode } | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private lofi: RackNode | null = null;
  private userInsert: AudioInsert | null = null;
  private ringIn: GainNode | null = null;
  private ring: AudioWorkletNode | null = null;
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private isReady = false;
  private held = new Map<number, 'sampler' | 'grains'>();
  private lives = new Map<string, LiveSource & { stop(): void }>();
  private replies = new Map<number, (m: Record<string, unknown>) => void>();
  private seq = 0;
  private count = 0;
  private rand = seeded(0x6e656d);
  private hosted = new Map<number, HostedEngine>();
  private recMark: number | null = null;
  /** Captures, newest first. */
  captures: Capture[] = [];
  current: Capture | null = null;
  /** Ring level now: the peak over the last 50 ms and how many seconds it holds. */
  level = { peak: 0, filled: 0 };
  /** Something the page shows changed (a capture, a source, recording). */
  onChange: (() => void) | null = null;
  /** A Playground gate or a page action failed (no sound to catch, say). */
  onError: ((message: string) => void) | null = null;

  constructor() {
    // The hosted players start flat: no filter envelope or resonance (the lofi rack does the tone), freeze held.
    for (const e of [this.sampler, this.grains]) { e.setParam('filter.env', 0); e.setParam('filter.res', 0); e.setParam('filter.cutoff', 18000); }
    this.grains.setParam('freeze', 1);
    this.grains.setParam('key.track', 1);
    for (const p of PARAMS) this.push(p.id);
  }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get recording(): boolean { return this.recMark !== null; }

  /** Play inside another AudioContext (the bus core), into `dest`. Call before start(). */
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error('nemen: already started; host it before start()');
    this.host = { ctx, dest };
  }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = this.ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' });
      this.master = new Master(ctx, this.volume, this.host?.dest);
      this.master!.label = this.name;
      this.lofi = createRackNode(ctx, { rack: lofiRack(this.values) });
      this.applyInsert();
      for (const e of [this.sampler, this.grains]) { e.hostIn(ctx, this.master.input); e.setVolume(0.9); e.start(); }
      this.ringIn = ctx.createGain();
      void Promise.all([ctx.audioWorklet.addModule(ringUrl), this.sampler.ready, this.grains.ready]).then(() => {
        const ring = new AudioWorkletNode(ctx, 'nemen-ring', {
          numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit',
          processorOptions: { seconds: RING_SECONDS },
        });
        this.ringIn!.connect(ring, 0, 0);
        // A silent path keeps the ring pulled by the graph; it is never heard.
        const mute = ctx.createGain(); mute.gain.value = 0;
        ring.connect(mute).connect(ctx.destination);
        ring.port.onmessage = (e: MessageEvent) => this.fromRing(e.data as Record<string, unknown>);
        this.ring = ring;
        this.isReady = true;
        this.resolveReady();
      }, (err: unknown) => console.error('nemen: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private fromRing(m: Record<string, unknown>): void {
    if (m.type === 'level') { this.level = { peak: m.peak as number, filled: (m.filled as number) / (this.ctx?.sampleRate ?? 48000) }; return; }
    if (m.type === 'gate') {
      const run = m.which === 'catch' ? this.catchLast() : Promise.resolve(void this.dice());
      void run.catch((e: unknown) => this.onError?.(e instanceof Error ? e.message : String(e)));
      return;
    }
    const id = m.id as number | undefined;
    if (id !== undefined) { this.replies.get(id)?.(m); this.replies.delete(id); }
    else if (m.type === 'peaks') { this.peakWaiters.splice(0).forEach((f) => f(m)); }
  }

  private ask(msg: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = ++this.seq;
    return new Promise((resolve) => { this.replies.set(id, resolve); this.ring!.port.postMessage({ ...msg, id }); });
  }

  private peakWaiters: ((m: Record<string, unknown>) => void)[] = [];
  /** The ring's live wave (maia-ui BufferPeaks) and its capacity in columns; null before ready. */
  async peaks(): Promise<{ lo: Float32Array; hi: Float32Array; count: number; cols: number } | null> {
    if (!this.ring) return null;
    const p = new Promise<Record<string, unknown>>((r) => this.peakWaiters.push(r));
    this.ring.port.postMessage({ type: 'peaks' });
    return p as unknown as Promise<{ lo: Float32Array; hi: Float32Array; count: number; cols: number }>;
  }

  // ---------- params ----------

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`nemen: no param ${id}`);
    const before = this.values[id];
    this.values[id] = fit(spec, value);
    if (id === 'mode' && before !== this.values[id]) this.allOff();
    this.push(id);
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`nemen: no param ${id}`);
    return v;
  }

  loadPreset(name: string): void {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) throw new Error(`nemen: no preset ${name}`);
    const next = { ...defaults(PARAMS), ...p.values };
    for (const spec of PARAMS) this.setParam(spec.id, next[spec.id]!);
  }

  /** One of nemen's params into the hosted players and the lofi rack. */
  private push(id: string): void {
    const v = this.values[id]!;
    const s = this.sampler, g = this.grains;
    if (id === 'mode') { if (v !== MODE_FREEZE) s.setParam('mode', SAMPLER_MODE[v]!); }
    else if (id === 'speed') {
      const { semis, cents } = varispeedSplit(v);
      s.setParam('pitch.semis', semis); s.setParam('pitch.fine', cents);
      g.setParam('pitch.semis', semis); g.setParam('pitch.fine', cents);
    } else if (id === 'reverse') { s.setParam('reverse', v); g.setParam('reverse', v); }
    else if (id === 'region.start' || id === 'region.end' || id === 'slice.sens' || id === 'slice.base') s.setParam(id, v);
    else if (id === 'grain.pos') g.setParam('pos', v);
    else if (id === 'grain.size') g.setParam('size', v);
    else if (id === 'grain.density') g.setParam('density', v);
    else if (id === 'grain.spray') g.setParam('spray', v);
    else if (id === 'amp.attack' || id === 'amp.release') { s.setParam(id, v); g.setParam(id, v); }
    else if (id === 'lofi.on') { for (const slot of ['wear', 'crush', 'tone']) this.lofi?.setOn(slot, !!v); }
    else if (LOFI_MAP[id]) this.lofi?.setParam(LOFI_MAP[id].slot, LOFI_MAP[id].param, v);
  }

  // ---------- notes ----------

  noteOn(note: number, velocity = 0.8, at?: number): void {
    this.start();
    const to = this.values.mode === MODE_FREEZE ? 'grains' : 'sampler';
    this.held.set(note, to);
    (to === 'grains' ? this.grains : this.sampler).noteOn(note, velocity, at);
  }

  noteOff(note: number, at?: number): void {
    const to = this.held.get(note);
    this.held.delete(note);
    if (to) (to === 'grains' ? this.grains : this.sampler).noteOff(note, at);
  }

  allOff(): void { this.held.clear(); this.sampler.allOff(); this.grains.allOff(); }

  setVolume(v: number): void { this.volume = clamp(v, 0, 1); this.master?.setVolume(this.volume); }

  /** An extra insert after the lofi rack (the FX rack, say). */
  setInsert(insert: AudioInsert | null): void {
    if (this.lofi && this.userInsert) { try { this.lofi.output.disconnect(this.userInsert.input); } catch { /* not connected */ } }
    this.userInsert = insert;
    this.applyInsert();
  }

  private applyInsert(): void {
    if (!this.master || !this.lofi) return;
    if (this.userInsert) { this.lofi.output.connect(this.userInsert.input); this.master.setInsert({ input: this.lofi.input, output: this.userInsert.output }); }
    else this.master.setInsert(this.lofi);
  }

  // ---------- Playground ----------

  port(id: string): PortTarget | null {
    if (id === 'in') return this.ringIn ? { node: this.ringIn, index: 0 } : null;
    if (id === 'catch') return this.ring ? { node: this.ring, index: 1 } : null;
    if (id === 'dice') return this.ring ? { node: this.ring, index: 2 } : null;
    if (id === 'out') return this.master ? { node: this.master.analyser, index: 0 } : null;
    return null;
  }

  /** Where a source connects (the ring's input); null before start(). */
  input(): AudioNode | null { return this.ringIn; }

  // ---------- sources ----------

  /** Listen to a stream (a device, a tab, a bus tap's stream). Call from a button press. Returns its id. */
  listenStream(stream: MediaStream, kind: LiveSource['kind'], label: string): string {
    const ctx = this.start();
    const node = ctx.createMediaStreamSource(stream);
    node.connect(this.ringIn!);
    const id = `${kind}-${++this.seq}`;
    const stop = () => { node.disconnect(); for (const t of stream.getTracks()) t.stop(); };
    this.lives.set(id, { id, kind, label, stop });
    // The browser's own Stop sharing (or a device unplugged) ends the track: forget it then too.
    for (const t of stream.getAudioTracks()) t.addEventListener('ended', () => this.unlisten(id));
    this.onChange?.();
    return id;
  }

  /** Listen to a node in this context (a bus tap, a hosted engine). `release` undoes it. */
  listenNode(node: AudioNode, kind: LiveSource['kind'], label: string, release: () => void = () => {}): string {
    this.start();
    node.connect(this.ringIn!);
    const id = `${kind}-${++this.seq}`;
    this.lives.set(id, { id, kind, label, stop: () => { try { node.disconnect(this.ringIn!); } catch { /* gone */ } release(); } });
    this.onChange?.();
    return id;
  }

  unlisten(id: string): void {
    const l = this.lives.get(id);
    if (!l) return;
    this.lives.delete(id);
    l.stop();
    this.onChange?.();
  }

  /** Everything listened to now. */
  liveInputs(): LiveSource[] { return [...this.lives.values()].map(({ id, kind, label }) => ({ id, kind, label })); }

  /** Another ozo engine as a source: hosted here (once), heard, and holding its note into the ring. */
  async startFeed(index: number): Promise<string> {
    const entry = FEED_ENGINES[index];
    if (!entry) throw new Error('nemen: no such feed engine');
    const ctx = this.start();
    await this.ready;
    let e = this.hosted.get(index);
    if (!e) {
      const out = ctx.createGain();
      out.connect(this.ringIn!); out.connect(this.master!.input);
      e = await entry.make();
      e.hostIn(ctx, out);
      e.loadPreset(entry.preset);
      e.start();
      await e.ready;
      this.hosted.set(index, e);
    }
    e.run?.(true);
    e.noteOn(entry.note, 0.8);
    const eng = e;
    const id = `engine-${++this.seq}`;
    this.lives.set(id, { id, kind: 'bus', label: entry.label, stop: () => { eng.allOff(); eng.run?.(false); } });
    this.onChange?.();
    return id;
  }

  /** Forget the last seconds held in the ring. */
  clearRing(): void { this.ring?.port.postMessage({ type: 'clear' }); }

  // ---------- capture ----------

  /** Catch the last N seconds (the Catch last control by default) from the ring. */
  async catchLast(seconds = this.values['catch.seconds']!): Promise<Capture> {
    this.start();
    await this.ready;
    const m = await this.ask({ type: 'snap', frames: Math.round(seconds * this.ctx!.sampleRate) });
    const what = this.liveInputs().map((l) => l.label).join(' + ') || 'the input';
    return this.take(m.channels as Float32Array[], m.rate as number, `Last ${seconds} s of ${what}`, 'ring');
  }

  /** Start recording from the ring (stop with recordStop; up to RING_SECONDS). */
  async recordStart(): Promise<void> {
    this.start();
    await this.ready;
    this.recMark = (await this.ask({ type: 'mark' })).written as number;
    this.onChange?.();
  }

  async recordStop(): Promise<Capture> {
    const mark = this.recMark;
    this.recMark = null;
    this.onChange?.();
    if (mark === null) throw new Error('nemen: not recording');
    const now = (await this.ask({ type: 'mark' })).written as number;
    const m = await this.ask({ type: 'snap', frames: now - mark });
    const what = this.liveInputs().map((l) => l.label).join(' + ') || 'the input';
    return this.take(m.channels as Float32Array[], m.rate as number, `Recorded from ${what}`, 'ring');
  }

  /** A file you drop or pick: audio, or a video's soundtrack (whatever the browser can decode). */
  async loadFile(file: Blob & { name?: string; type: string }): Promise<Capture> {
    const ctx = this.start();
    let buf: AudioBuffer;
    try { buf = await ctx.decodeAudioData(await file.arrayBuffer()); }
    catch { throw new Error(`Could not read the sound in ${file.name ?? 'that file'}: the browser can't decode it.`); }
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice());
    return this.take(chans, buf.sampleRate, file.name ?? 'Dropped file', file.type.startsWith('video/') ? 'video' : 'file', false);
  }

  /** A URL: fetched by this page (a download, nothing sent but the request), decoded here. */
  async loadUrl(url: string): Promise<Capture> {
    const ctx = this.start();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} from ${url}`);
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice());
    return this.take(chans, buf.sampleRate, url.split('/').pop() || url, 'url', false);
  }

  /** Make audio playable: trim (for ring catches), measure, tag, hand to lupul and dusud. */
  take(channels: Float32Array[], rate: number, label: string, source: SourceKind, trim = true): Capture {
    let chans = channels.slice(0, 2);
    if (trim && this.values['catch.trim']) {
      const [a, b] = trimSilence(chans, rate);
      if (b - a < rate * 0.02) throw new Error('Nothing to catch: that stretch was silent.');
      chans = cut(chans, a, b);
    }
    if (!chans.length || chans[0]!.length < 16) throw new Error('Nothing to catch: the sound is empty.');
    const id = `nemen-${++this.count}`;
    // Measured as it came in; then quiet captures are brought up to -1 dBFS peak so every take plays at a usable level.
    const meas = measure(chans, rate);
    const pk = 10 ** (meas.peakDb / 20);
    if (pk > 1e-4 && pk < NORMAL_PEAK) { const g = NORMAL_PEAK / pk; chans = chans.map((c) => c.map((x) => x * g)); }
    const s = this.sampler.addSample(id, chans, rate, meas.pitch?.name ?? '');
    this.grains.addSound(id, chans, rate, meas.pitch?.name ?? '');
    const cap: Capture = { id, label, source, rate, channels: chans, measure: meas, root: s.root, at: Date.now() };
    this.captures = [cap, ...this.captures].slice(0, KEEP);
    this.use(id);
    return cap;
  }

  /** Play one of the kept captures. */
  use(id: string): void {
    const c = this.captures.find((x) => x.id === id);
    if (!c) return;
    this.allOff();
    this.current = c;
    this.sampler.setZones([{ sound: id, lo: 0, hi: 127, root: c.root, velLo: 0, velHi: 1 }]);
    this.sampler.setSliceSound(id);
    this.grains.usePool(id);
    this.onChange?.();
  }

  /** Set the root key the capture plays from in Keys mode. */
  setRoot(root: number): void {
    const c = this.current;
    if (!c) return;
    c.root = clamp(Math.round(root), 0, 127);
    this.sampler.setRoot(c.id, c.root);
    this.grains.setRoot(c.id, c.root);
    this.onChange?.();
  }

  /** Roll the dice: a random region (and the grains' position) inside the capture. */
  dice(): { start: number; end: number } {
    const r = randomRegion(this.rand);
    this.setParam('region.start', r.start);
    this.setParam('region.end', r.end);
    this.setParam('grain.pos', r.start);
    this.onChange?.();
    return r;
  }

  /** Everything off and closed: notes, every live source, the ring emptied. */
  dispose(): void {
    this.allOff();
    if (this.recMark !== null) { this.recMark = null; }
    for (const id of [...this.lives.keys()]) this.unlisten(id);
    this.clearRing();
  }

  get started(): boolean { return this.isReady; }
}
