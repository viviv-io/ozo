// The browser half of the voices layer: ozo's engines running inside Generate's own AudioContext, their output into
// a part's gain, every note at an exact AudioContext time. Loaded only in the browser (dynamic import from the
// generator), so tests use fakes.
//
// - 3-Osc and Wavetable: the engines' own voices (makeVoice, prepare, params, presets) driven by a timed allocator
//   here, so nothing waits on a click or a timer and nothing in the shared synth core changes.
// - vovov: VoxSynth in its own worklet (voxTimed.processor.ts) with timed notes; styles cut to the CPU cap.
// - pipip: the chip core (chip/processor.js) fed ticks for Generate's notes, or a whole tune (chipMode) from the
//   chip Sequencer, both through chip's public exports.
import { releaseTail } from '../../synths/engine/adsr';
import type { Voice } from '../../synths/engine/poly';
import { VoiceAllocator } from '../../synths/engine/voices';
import { midiToHz } from '../../synths/engine/types';
import { ThreeOscSynth } from '../../synths/three-osc/engine';
import { WavetableSynth } from '../../synths/wavetable/engine';
import { CHIPS, snapVol } from '../../synths/chip/chips';
import type { Song } from '../../synths/chip/format';
import { WAVES } from '../../synths/chip/format';
import { SAMPLES, tableFrom } from '../../synths/chip/samples';
import { Sequencer, type ChanOut } from '../../synths/chip/sequencer';
import { TUNES } from '../../synths/chip/tunes/index';
import { STYLES } from '../../vox/data.gen';
import { PARAMS as VOX_PARAMS, controlValue, isVoiceParam, styleValues, voiceValue } from '../../vox/params';
import type { StyleJson, VoiceParams } from '../../vox/dsp/types';
import type { SynthControls } from '../../vox/dsp/synth';
import { capStyle } from './caps';
import { CHIP_VOICES } from './catalog';
import type { EngineFactory, HostEngine, TunePlayer } from './host';
import type { TimedVoxMessage } from './voxTimed.processor';
import voxUrl from './voxTimed.processor.ts?worker&url';

const CHIP_URL = new URL('../../synths/chip/processor.js', import.meta.url);

/** RMS of an analyser tap (0 is silence). */
function rmsOf(a: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  a.getFloatTimeDomainData(buf);
  let s = 0;
  for (const x of buf) s += x * x;
  return Math.sqrt(s / buf.length);
}

function tap(ctx: BaseAudioContext, out: AudioNode): { analyser: AnalyserNode; level: () => number } {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  out.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  return { analyser, level: () => rmsOf(analyser, buf) };
}

// ---------- 3-Osc and Wavetable ----------

type PolyCtor = typeof ThreeOscSynth | typeof WavetableSynth;

/** One of the poly synths, its voices built straight into `dest` at the times Generate gives. */
function hostedPoly(Base: PolyCtor, ctx: BaseAudioContext, dest: AudioNode, voices: number): HostEngine {
  // makeVoice, ampEnv and prepare are protected: a subclass may call them.
  const Sub = class extends (Base as unknown as typeof ThreeOscSynth) {
    makeVoiceAt(n: number, v: number, t: number, d: AudioNode): Voice {
      return (this as unknown as { makeVoice(c: AudioContext, d: AudioNode, n: number, v: number, t: number): Voice }).makeVoice(ctx as AudioContext, d, n, v, t);
    }
    tail(): number { return releaseTail((this as unknown as { ampEnv(): Parameters<typeof releaseTail>[0] }).ampEnv()); }
    boot(c: BaseAudioContext): Promise<void> {
      (this as unknown as { ctx: BaseAudioContext }).ctx = c;
      return (this as unknown as { prepare(c: BaseAudioContext): Promise<void> }).prepare(c);
    }
  };
  const synth = new Sub(voices);
  const alloc = new VoiceAllocator(voices);
  const live: (Voice | null)[] = Array.from({ length: voices }, () => null);
  // The engines' own master in miniature: their volume (0.7) and soft limiter, so a stacked pad can't run hot
  // into Generate's bus.
  const bus = safety(ctx, dest, 0.7);
  const t = tap(ctx, dest);
  const ready = synth.boot(ctx);
  return {
    ready,
    noteOnAt(note, vel, at) {
      const time = Math.max(at, ctx.currentTime + 0.003);
      const { slot, steal } = alloc.noteOn(note, time);
      if (steal) live[slot]?.kill(time);
      live[slot] = synth.makeVoiceAt(note, Math.min(1, Math.max(0, vel)), steal ? time + 0.006 : time, bus.input);
    },
    noteOffAt(note, at) {
      const time = Math.max(at, ctx.currentTime + 0.003);
      const slot = alloc.noteOff(note, time, synth.tail());
      if (slot !== null) live[slot]?.release(time);
    },
    setPreset(name, params) {
      synth.loadPreset(name);
      for (const [k, v] of Object.entries(params ?? {})) synth.setParam(k, v);
    },
    level: t.level,
    voices: () => alloc.active(ctx.currentTime),
    dispose() { for (const v of live) v?.kill(ctx.currentTime); setTimeout(() => { bus.dispose(); t.analyser.disconnect(); }, 100); },
  };
}

/** Volume, then a soft limiter (the synth core's Master settings), into `dest`. */
function safety(ctx: BaseAudioContext, dest: AudioNode, volume: number): { input: GainNode; dispose(): void } {
  const input = ctx.createGain();
  input.gain.value = volume;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -6; lim.knee.value = 8; lim.ratio.value = 16; lim.attack.value = 0.002; lim.release.value = 0.12;
  input.connect(lim).connect(dest);
  return { input, dispose() { input.disconnect(); lim.disconnect(); } };
}

// ---------- vovov ----------

const loaded = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>();
function addModule(ctx: BaseAudioContext, url: string): Promise<void> {
  let m = loaded.get(ctx);
  if (!m) loaded.set(ctx, (m = new Map()));
  let p = m.get(url);
  if (!p) m.set(url, (p = ctx.audioWorklet.addModule(url)));
  return p;
}

/** Last worklet report per vovov node: level, voices, and render time per block when the worklet can time itself. */
export interface VoxReport { rms: number; peak: number; voices: number; busyMs: number; blocks: number; frames: number }
export const voxReports = new Set<{ report: VoxReport }>();

function hostedVox(ctx: BaseAudioContext, dest: AudioNode): HostEngine {
  let node: AudioWorkletNode | null = null;
  let stack = 4;
  let style: StyleJson = STYLES[0]!;
  let values: Record<string, number> = {};
  let ownSyl: string[] | null = null;
  const holder = { report: { rms: 0, peak: 0, voices: 0, busyMs: 0, blocks: 0, frames: 128 } as VoxReport };
  voxReports.add(holder);
  const send = (m: TimedVoxMessage) => node?.port.postMessage(m);
  const sync = () => {
    send({ type: 'style', style: capStyle(style as StyleJson & { choir?: Record<string, unknown> }, stack) });
    const voice: Partial<VoiceParams> = {};
    const controls: Partial<SynthControls> = {};
    for (const p of VOX_PARAMS) {
      const v = values[p.id];
      if (v === undefined) continue;
      if (isVoiceParam(p.id)) Object.assign(voice, voiceValue(p.id, v)); else Object.assign(controls, controlValue(p.id, v));
    }
    send({ type: 'params', values: voice });
    send({ type: 'controls', values: controls });
    send({ type: 'syllables', list: ownSyl ?? (style.pattern.syllables?.length ? [...style.pattern.syllables] : ['ah']), own: Boolean(ownSyl) });
  };
  const ready = addModule(ctx, voxUrl).then(() => {
    node = new AudioWorkletNode(ctx, 'vox-timed', { numberOfInputs: 0, outputChannelCount: [2] });
    node.port.onmessage = (e: MessageEvent) => {
      const m = e.data as VoxReport & { type: string; message?: string };
      if (m.type === 'level') holder.report = m;
      else if (m.type === 'error') console.error('vovov:', m.message);
    };
    node.connect(dest);
    sync();
  });
  return {
    ready,
    noteOnAt(key, vel, at) { send({ type: 'on', key, vel, at }); },
    noteOffAt(key, at) { send({ type: 'off', key, at }); },
    setPreset(id, params) {
      const st = STYLES.find((s) => s.id === id);
      if (!st) throw new Error(`vovov has no style ${id}`);
      style = st;
      values = { ...values, ...styleValues(st), 'chop.mode': values['chop.mode'] ?? 0, ...(params ?? {}) };
      sync();
    },
    setTempo(bpm) {
      const v = Math.round(Math.min(220, Math.max(40, bpm)));
      if (values['chop.bpm'] === v) return;
      values['chop.bpm'] = v;
      send({ type: 'controls', values: controlValue('chop.bpm', v) });
    },
    setMode(mode) { values['chop.mode'] = mode === 'pattern' ? 2 : 0; send({ type: 'controls', values: controlValue('chop.mode', values['chop.mode']) }); },
    setSyllables(list) { ownSyl = list; send({ type: 'syllables', list: list ?? (style.pattern.syllables?.length ? [...style.pattern.syllables] : ['ah']), own: Boolean(list) }); },
    setStack(n) { stack = Math.max(1, n); if (node) send({ type: 'style', style: capStyle(style as StyleJson & { choir?: Record<string, unknown> }, stack) }); },
    level: () => holder.report.rms,
    voices: () => holder.report.voices,
    dispose() { send({ type: 'alloff' }); setTimeout(() => node?.disconnect(), 400); voxReports.delete(holder); },
  };
}

// ---------- pipip ----------

const WAVE_IX = (w: string) => WAVES.indexOf(w as (typeof WAVES)[number]);

function chipNode(ctx: BaseAudioContext, dest: AudioNode, channels: number, chip: keyof typeof CHIPS): Promise<AudioWorkletNode> {
  return addModule(ctx, CHIP_URL.href).then(() => {
    const node = new AudioWorkletNode(ctx, 'chip-core', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { channels } });
    node.port.postMessage({ type: 'samples', samples: SAMPLES.map((s) => ({ kind: s.kind, data: s.data, rate: s.rate })) });
    const c = CHIPS[chip];
    node.port.postMessage({ type: 'output', pans: Array.from({ length: channels }, (_, i) => c.channels[i % c.channels.length]!.pan), bits: c.bits, rate: c.rate });
    node.connect(dest);
    return node;
  });
}

/** Generate's notes on pipip channels: a note is a tick on, a few stepped-volume ticks of decay, a tick off. */
function hostedChip(ctx: BaseAudioContext, dest: AudioNode, channels: number): HostEngine {
  let preset = CHIP_VOICES[0]!;
  let node: AudioWorkletNode | null = null;
  const sr = ctx.sampleRate;
  const chans: { note: number | null; until: number }[] = Array.from({ length: channels }, () => ({ note: null, until: 0 }));
  const queue: { t: number; ch: number; s: ChanOut }[] = [];
  const t = tap(ctx, dest);
  const state = (f: number, v: number, trig: boolean): ChanOut => ({
    wave: WAVE_IX(preset.wave), f, v: snapVol(CHIPS[preset.chip], v), duty: preset.duty, noise: 0, trig, sample: -1,
    ring: false, sync: false, filt: false, cutoff: 0, res: 0,
  });
  const ready = chipNode(ctx, dest, channels, preset.chip).then((n) => { node = n; });
  return {
    ready,
    noteOnAt(note, vel, at) {
      // A free channel, else the one that frees up soonest.
      let i = chans.findIndex((c) => c.note === null || c.until <= at);
      if (i < 0) i = chans.reduce((b, c, k) => (c.until < chans[b]!.until ? k : b), 0);
      chans[i] = { note, until: Infinity };
      const f = midiToHz(note), v = Math.min(1, 0.35 + 0.65 * vel);
      queue.push({ t: at, ch: i, s: state(f, v, true) });
      // Stepped decay to a sustain, like a tracker's volume column.
      if (preset.decay > 0) for (let k = 1; k <= 4; k++) queue.push({ t: at + (preset.decay * k) / 4, ch: i, s: state(f, v * (1 - 0.15 * k), false) });
    },
    noteOffAt(note, at) {
      const i = chans.findIndex((c) => c.note === note && c.until === Infinity);
      if (i < 0) return;
      chans[i] = { note: null, until: at + 0.01 };
      // Drop the decay ticks still to come for this channel, then silence it (the core glides there in 1.5 ms).
      for (let k = queue.length - 1; k >= 0; k--) if (queue[k]!.ch === i && queue[k]!.t >= at) queue.splice(k, 1);
      queue.push({ t: at, ch: i, s: { ...state(midiToHz(note), 0, false) } });
    },
    pump(horizon) {
      if (!node) return;
      queue.sort((a, b) => a.t - b.t);
      while (queue.length && queue[0]!.t < horizon) {
        const e = queue.shift()!;
        const ch: ChanOut[] = new Array(channels);
        ch[e.ch] = e.s;
        node.port.postMessage({ type: 'tick', frame: Math.round(Math.max(e.t, ctx.currentTime) * sr), ch });
      }
    },
    setPreset(name) {
      const p = CHIP_VOICES.find((x) => x.name === name);
      if (!p) throw new Error(`pipip has no voice ${name}`);
      preset = p;
      const c = CHIPS[p.chip];
      node?.port.postMessage({ type: 'output', pans: Array.from({ length: channels }, (_, i) => c.channels[i % c.channels.length]!.pan), bits: c.bits, rate: c.rate });
    },
    level: t.level,
    voices: () => chans.filter((c) => c.note !== null).length,
    dispose() { node?.port.postMessage({ type: 'clear' }); setTimeout(() => { node?.disconnect(); t.analyser.disconnect(); }, 100); },
  };
}

/** A whole pipip tune from the chip Sequencer, started on a bar line inside Generate's context. */
function tunePlayer(ctx: BaseAudioContext, dest: AudioNode, name: string | null): TunePlayer {
  const pick = (name && TUNES.find((s) => s.name.toLowerCase() === name.toLowerCase() || slug(s.name) === slug(name))) || TUNES[Math.floor(Math.random() * TUNES.length)]!;
  const song: Song = pick;
  const chip = CHIPS[song.chip];
  const seq = new Sequencer(song);
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const t = tap(ctx, out);
  let node: AudioWorkletNode | null = null;
  let next = Infinity;
  const ready = chipNode(ctx, out, chip.channels.length, song.chip).then((n) => {
    node = n;
    song.instruments.forEach((inst, id) => { if (inst.table) n.port.postMessage({ type: 'table', id, table: tableFrom(inst.table) }); });
  });
  return {
    ready,
    title: song.name,
    loops: () => seq.loops,
    start(at) {
      next = at;
      out.gain.cancelScheduledValues(at);
      out.gain.setValueAtTime(0, at);
      out.gain.setTargetAtTime(0.9, at, 0.01);
    },
    stop(at) {
      next = Infinity;
      out.gain.cancelScheduledValues(at);
      out.gain.setTargetAtTime(0, at, 0.03);
    },
    pump(horizon) {
      if (!node) return;
      while (next < horizon) {
        const tick = seq.next();
        node.port.postMessage({ type: 'tick', frame: Math.round(next * ctx.sampleRate), ch: tick.ch });
        next += tick.dur;
      }
    },
    level: t.level,
    dispose() { node?.port.postMessage({ type: 'clear' }); node?.disconnect(); out.disconnect(); t.analyser.disconnect(); },
  };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const factory: EngineFactory = {
  engine(kind, ctx, dest, o) {
    switch (kind) {
      case 'three-osc': return hostedPoly(ThreeOscSynth, ctx, dest, o.voices);
      case 'wavetable': return hostedPoly(WavetableSynth, ctx, dest, o.voices);
      case 'vox': return hostedVox(ctx, dest);
      case 'chip': return hostedChip(ctx, dest, Math.max(1, Math.min(4, o.voices)));
    }
  },
  tune: tunePlayer,
  tunes: () => TUNES.map((s) => s.name),
};
