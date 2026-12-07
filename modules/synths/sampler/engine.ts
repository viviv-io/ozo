// The sampler (public name lupul): plays sounds from the project's approved Pool across the keyboard. Each voice is an AudioWorklet
// (processor.js) reading the sample with cubic interpolation from mip levels, so pitch-shifting by resampling stays
// clean up to +24 st; then the shared low-pass with its envelope and the amp envelope (engine/chain.ts, adsr.ts).
//
// Modes: Keys (key-tracked from each zone's root, gated, optional cross-faded loop), One-shot (plays the zone's sound
// at its root to the end, ignoring key-up) and Slices (a loop cut at its transients, one slice per key from First key).
// Sounds are given to the engine as decoded channels (addSample) or a URL (loadUrl); the engine never bundles audio.
import { filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { clamp } from '../engine/types';
import { type Zone, buildMips, chooseRoot, detectPitch, detectSlices, findZone, mono, playbackRate, sliceBounds } from './dsp';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
/** Samples are full mixes, so a voice gets more level than an oscillator voice before the shared voice peak. */
const SAMPLE_GAIN = 2.2;
const MODE_KEYS = 0, MODE_ONESHOT = 1, MODE_SLICES = 2;

export interface LoadedSample {
  id: string;
  rate: number;
  channels: Float32Array[];
  length: number;
  root: number;
  rootFrom: 'catalog' | 'detected' | 'key' | 'default' | 'manual';
  detectedHz: number | null;
  slices: number[];
}

const mirror = (len: number, a: number, b: number): [number, number] => [len - b, len - a];

export class SamplerEngine extends PolyEngine {
  readonly id = 'sampler';
  readonly name = 'lupul';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  private loader: AudioWorkletNode | null = null;
  private stored = new Set<string>();
  private samples = new Map<string, LoadedSample>();
  private zones: Zone[] = [];
  private sliceSound: string | null = null;
  private lastRate: number | null = null;
  /** Called with the sound id each time a sound starts (notes and auditions), for credits. */
  onPlay: ((soundId: string) => void) | null = null;

  constructor(voices = 16) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
    this.loader = new AudioWorkletNode(ctx, 'sampler-voice', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { loader: true } });
    await Promise.all([...this.samples.values()].map((s) => this.send(s, false)));
    if (this.values.reverse) await Promise.all([...this.samples.values()].map((s) => this.send(s, true)));
  }

  /** Sends a sample (or its reversed copy) to the audio thread once, as mip levels per channel. */
  private send(s: LoadedSample, reversed: boolean): Promise<void> {
    const key = reversed ? `${s.id}:rev` : s.id;
    if (!this.loader || this.stored.has(key)) return Promise.resolve();
    const loader = this.loader;
    const mips = s.channels.map((c) => buildMips(reversed ? c.slice().reverse() : c.slice()));
    return new Promise((resolve) => {
      const done = (e: MessageEvent) => { if (e.data?.type === 'stored' && e.data.id === key) { loader.port.removeEventListener('message', done); this.stored.add(key); resolve(); } };
      loader.port.addEventListener('message', done);
      loader.port.start();
      loader.port.postMessage({ type: 'sample', id: key, rate: s.rate, mips }, mips.flat().map((m) => m.buffer));
    });
  }

  /** Adds decoded audio under a sound id: detects its root (unless the catalog names one) and its slices. */
  addSample(id: string, channels: Float32Array[], rate: number, catalogKey = ''): LoadedSample {
    const chans = channels.slice(0, 2);
    const m = mono(chans);
    const det = detectPitch(m, rate);
    const { root, from } = chooseRoot(catalogKey, det);
    const s: LoadedSample = { id, rate, channels: chans, length: chans[0]!.length, root, rootFrom: from, detectedHz: det?.hz ?? null, slices: detectSlices(m, rate, this.values['slice.sens']) };
    this.samples.set(id, s);
    this.stored.delete(id); this.stored.delete(`${id}:rev`);
    void this.send(s, false);
    if (this.values.reverse) void this.send(s, true);
    return s;
  }

  /** Fetches and decodes a sound (call after a click: decoding uses the engine's AudioContext). */
  async loadUrl(id: string, url: string, catalogKey = ''): Promise<LoadedSample> {
    const have = this.samples.get(id);
    if (have) return have;
    const ctx = this.start();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${id}: ${res.status} ${await res.text().catch(() => '')}`.trim());
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
    return this.addSample(id, chans, buf.sampleRate, catalogKey);
  }

  sample(id: string): LoadedSample | undefined { return this.samples.get(id); }
  loaded(): LoadedSample[] { return [...this.samples.values()]; }

  setRoot(id: string, root: number): void {
    const s = this.samples.get(id);
    if (!s) return;
    s.root = clamp(Math.round(root), 0, 127); s.rootFrom = 'manual';
    for (const z of this.zones) if (z.sound === id) z.root = s.root;
  }

  setSlices(id: string, points: number[]): void {
    const s = this.samples.get(id);
    if (s) s.slices = [...points].sort((a, b) => a - b);
  }

  getZones(): Zone[] { return this.zones.map((z) => ({ ...z })); }
  setZones(z: Zone[]): void { this.zones = z.map((x) => ({ ...x })); }
  getSliceSound(): string | null { return this.sliceSound; }
  setSliceSound(id: string | null): void { this.sliceSound = id; }

  setParam(id: string, value: number): void {
    super.setParam(id, value);
    if (id === 'reverse' && this.values.reverse) for (const s of this.samples.values()) void this.send(s, true);
    if (id === 'slice.sens') for (const s of this.samples.values()) s.slices = detectSlices(mono(s.channels), s.rate, this.values['slice.sens']);
  }

  /** Plays a sound once as it is (no zones, no envelope), for the browser's audition. Returns a stop function. */
  audition(id: string): () => void {
    const s = this.samples.get(id);
    const ctx = this.start();
    if (!s || !this.master) return () => {};
    const buf = ctx.createBuffer(s.channels.length, s.length, s.rate);
    s.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.value = 0.5;
    src.connect(g).connect(this.master.input);
    src.start();
    this.onPlay?.(id);
    return () => { g.gain.setTargetAtTime(0, ctx.currentTime, 0.01); try { src.stop(ctx.currentTime + 0.05); } catch { /* already stopped */ } };
  }

  /** What a key plays: the sound, its frames and its rate. Pure enough to test without audio. */
  plan(note: number, velocity: number, outRate: number): null | { sound: string; reversed: boolean; track: boolean; oneShot: boolean; rate: number; points: { start: number; end: number; loop: boolean; loopStart: number; loopEnd: number; xfade: number } } {
    const v = this.values;
    const mode = v.mode!;
    let s: LoadedSample | undefined, root = 60, start: number, end: number;
    let loop = false, loopStart = 0, loopEnd = 0;
    if (mode === MODE_SLICES) {
      s = this.sliceSound ? this.samples.get(this.sliceSound) : undefined;
      if (!s) return null;
      const b = sliceBounds(s.slices, note - v['slice.base']!, s.length);
      if (!b) return null;
      [start, end] = b; root = note;
    } else {
      const z = findZone(this.zones, note, velocity);
      s = z ? this.samples.get(z.sound) : undefined;
      if (!z || !s) return null;
      root = z.root;
      const a = Math.floor(s.length * Math.min(v['region.start']!, v['region.end']!)), e = Math.ceil(s.length * Math.max(v['region.start']!, v['region.end']!));
      start = a; end = Math.max(a + 1, e);
      if (mode === MODE_KEYS && v['loop.on']) {
        loop = true;
        loopStart = clamp(Math.floor(s.length * Math.min(v['loop.start']!, v['loop.end']!)), start, end - 1);
        loopEnd = clamp(Math.ceil(s.length * Math.max(v['loop.start']!, v['loop.end']!)), loopStart + 1, end);
      }
    }
    const reversed = !!v.reverse && this.stored.has(`${s.id}:rev`);
    if (reversed) {
      [start, end] = mirror(s.length, start, end);
      if (loop) [loopStart, loopEnd] = mirror(s.length, loopStart, loopEnd);
    }
    const track = mode === MODE_KEYS;
    const rate = playbackRate({ note, root, semis: v['pitch.semis'], cents: v['pitch.fine'], srcRate: s.rate, outRate, track });
    return {
      sound: s.id, reversed, track, oneShot: mode === MODE_ONESHOT, rate,
      points: { start, end, loop, loopStart, loopEnd, xfade: Math.round((v['loop.xfade']! / 1000) * s.rate) },
    };
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const p = this.plan(note, velocity, ctx.sampleRate);
    if (!p) return { release() {}, kill() {} };
    const s = this.samples.get(p.sound)!;
    const vel = 1 - v['vel.amount']! * (1 - velocity);
    const node = new AudioWorkletNode(ctx, 'sampler-voice', {
      numberOfInputs: 0, outputChannelCount: [s.channels.length],
      processorOptions: { voice: { id: p.reversed ? `${s.id}:rev` : s.id, ...p.points } },
    });
    const rate = node.parameters.get('rate')!;
    const glide = v.glide!;
    if (p.track && glide > 0 && this.lastRate !== null) {
      rate.setValueAtTime(this.lastRate, t);
      rate.exponentialRampToValueAtTime(p.rate, t + glide);
    } else rate.setValueAtTime(p.rate, t);
    if (p.track) this.lastRate = p.rate;
    const gain = ctx.createGain(); gain.gain.value = SAMPLE_GAIN;
    const root = p.track ? findZone(this.zones, note, velocity)?.root ?? note : note;
    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff: v['filter.cutoff']!, res: v['filter.res']!, envOct: v['filter.env']!, amp: this.env('amp'), filt: this.env('filt'), velocity: vel,
    }, t, (at) => {
      setTimeout(() => { node.port.postMessage({ type: 'end' }); node.disconnect(); gain.disconnect(); }, Math.max(0, (at - ctx.currentTime) * 1000) + 20);
    }, (id, _value, at) => {
      if (id === 'pitch.semis' || id === 'pitch.fine') {
        rate.setTargetAtTime(playbackRate({ note, root, semis: this.values['pitch.semis'], cents: this.values['pitch.fine'], srcRate: s.rate, outRate: ctx.sampleRate, track: p.track }), at, 0.01);
      }
    });
    node.connect(gain).connect(input);
    this.onPlay?.(s.id);
    if (p.oneShot) {
      // One-shot: key-up does nothing; when the sound ends, the voice releases itself.
      const release = voice.release;
      voice.release = () => {};
      node.port.onmessage = (e) => { if (e.data?.type === 'ended') release(ctx.currentTime); };
    }
    return voice;
  }
}
