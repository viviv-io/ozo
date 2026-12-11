// Create's sound: Web Audio voices for each part, a look-ahead player for the arrangement, and an offline render that
// prints a part (or the whole song) to audio. The same graph and voices are used live and offline, so a print sounds
// like what you heard. No AudioContext is made before the first Play.

import {
  DRUMS, PART_IDS, STEPS_PER_BAR, events, layout, secondsPerStep,
  type Drum, type PartEvents, type PartId, type Song, type SoundRef,
} from './song';

const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** Decoded samples by path, shared by the live player and prints. */
export class Samples {
  private bufs = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  constructor(private url: (s: SoundRef) => string) {}
  get(path: string) { return this.bufs.get(path) ?? null; }
  put(path: string, b: AudioBuffer) { this.bufs.set(path, b); }
  async load(ctx: BaseAudioContext, s: SoundRef): Promise<AudioBuffer | null> {
    if (this.bufs.has(s.path)) return this.bufs.get(s.path)!;
    if (!this.pending.has(s.path)) this.pending.set(s.path, fetch(this.url(s)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((ab) => ctx.decodeAudioData(ab)).then((b) => { this.bufs.set(s.path, b); return b; }, () => null));
    return this.pending.get(s.path)!;
  }
}

interface Bus { input: GainNode; tone: BiquadFilterNode; level: GainNode; send: GainNode; dry: GainNode }
interface Graph { ctx: BaseAudioContext; master: GainNode; analyser: AnalyserNode | null; buses: Record<PartId, Bus>; noise: AudioBuffer }

function impulse(ctx: BaseAudioContext, seconds = 2.4) {
  const n = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; }
  return b;
}
function noiseBuffer(ctx: BaseAudioContext) {
  const n = ctx.sampleRate * 2, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

/** Plain controls to sound: brighter opens the tone filter, closer is less room echo, more is louder. */
export function busValues(song: Song, p: PartId) {
  const ps = song.parts[p];
  return { cutoff: 260 * 2 ** (ps.bright * 6.2), level: ps.muted ? 0 : ps.level ** 2 * 1.1, send: (1 - ps.near) * 0.85, dry: 0.55 + 0.45 * ps.near };
}

function buildGraph(ctx: BaseAudioContext, song: Song, withAnalyser: boolean): Graph {
  const master = ctx.createGain(); master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
  const verb = ctx.createConvolver(); verb.buffer = impulse(ctx);
  const verbOut = ctx.createGain(); verbOut.gain.value = 0.6;
  verb.connect(verbOut).connect(comp);
  master.connect(comp);
  let analyser: AnalyserNode | null = null;
  if (withAnalyser) { analyser = ctx.createAnalyser(); analyser.fftSize = 1024; comp.connect(analyser).connect(ctx.destination); } else comp.connect(ctx.destination);
  const buses = {} as Record<PartId, Bus>;
  for (const p of PART_IDS) {
    const input = ctx.createGain(), tone = ctx.createBiquadFilter(), level = ctx.createGain(), send = ctx.createGain(), dry = ctx.createGain();
    tone.type = 'lowpass'; tone.Q.value = 0.5; // resonance stays low
    input.connect(tone).connect(level);
    level.connect(dry).connect(master);
    level.connect(send).connect(verb);
    buses[p] = { input, tone, level, send, dry };
  }
  const g: Graph = { ctx, master, analyser, buses, noise: noiseBuffer(ctx) };
  applyMix(g, song, true);
  return g;
}

function applyMix(g: Graph, song: Song, instant = false) {
  const t = g.ctx.currentTime, tc = instant ? 0.001 : 0.05;
  for (const p of PART_IDS) {
    const v = busValues(song, p), b = g.buses[p];
    b.tone.frequency.setTargetAtTime(v.cutoff, t, tc);
    b.level.gain.setTargetAtTime(v.level, t, tc);
    b.send.gain.setTargetAtTime(v.send, t, tc);
    b.dry.gain.setTargetAtTime(v.dry, t, tc);
  }
}

// ---- voices ----
function env(ctx: BaseAudioContext, out: AudioNode, t: number, a: number, peak: number, d: number) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  g.connect(out);
  return g;
}
function osc(ctx: BaseAudioContext, type: OscillatorType, f: number, t: number, stop: number, out: AudioNode, detune = 0) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
  o.connect(out); o.start(t); o.stop(stop);
  return o;
}
function noise(g: Graph, t: number, dur: number, out: AudioNode) {
  const s = g.ctx.createBufferSource(); s.buffer = g.noise; s.loop = true;
  s.connect(out); s.start(t, Math.random() * 1.5); s.stop(t + dur);
}

function drumSynth(g: Graph, drum: Drum, t: number, vel: number, out: AudioNode) {
  const ctx = g.ctx;
  if (drum === 'kick') {
    const e = env(ctx, out, t, 0.002, vel * 1.1, 0.42);
    const o = osc(ctx, 'sine', 150, t, t + 0.5, e);
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  } else if (drum === 'snare') {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1900; bp.Q.value = 0.7;
    bp.connect(env(ctx, out, t, 0.001, vel * 0.7, 0.2));
    noise(g, t, 0.25, bp);
    osc(ctx, 'triangle', 190, t, t + 0.12, env(ctx, out, t, 0.001, vel * 0.45, 0.09));
  } else if (drum === 'hat') {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7500;
    hp.connect(env(ctx, out, t, 0.001, vel * 0.28, 0.05));
    noise(g, t, 0.08, hp);
  } else {
    const e = env(ctx, out, t, 0.001, vel * 0.35, 0.07);
    const o = osc(ctx, 'square', 900, t, t + 0.1, e);
    o.frequency.exponentialRampToValueAtTime(380, t + 0.06);
  }
}

function sample(g: Graph, buf: AudioBuffer, t: number, vel: number, out: AudioNode, rate = 1, maxDur = Infinity) {
  const s = g.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = Math.max(0.125, Math.min(4, rate));
  const e = g.ctx.createGain(); e.gain.value = vel;
  const dur = Math.min(maxDur, buf.duration / s.playbackRate.value);
  if (Number.isFinite(maxDur)) { e.gain.setValueAtTime(vel, t + Math.max(0, dur - 0.03)); e.gain.linearRampToValueAtTime(0.0001, t + dur); }
  s.connect(e).connect(out); s.start(t); s.stop(t + dur + 0.01);
}

/** A tonal sample's pitch is unknown, so it is taken as the key's home note in the part's octave. */
const REF_OCTAVE: Record<PartId, number> = { beat: 60, bass: 36, chords: 60, melody: 72, texture: 48 };

function tonal(g: Graph, song: Song, p: PartId, n: { midi: number; len: number; vel: number }, t: number, out: AudioNode, sps: number, buf: AudioBuffer | null) {
  const ctx = g.ctx, dur = n.len * sps, bright = song.parts[p].bright;
  // texture sparkles stay synth: a bed pitched up three octaves is only noise
  if (buf && n.midi >= 0 && !(p === 'texture' && n.len <= 2)) { const ref = REF_OCTAVE[p] + song.root; sample(g, buf, t, n.vel * 0.8, out, 2 ** ((n.midi - ref) / 12), dur + (p === 'texture' ? 0.5 : 0.05)); return; }
  const f = mtof(n.midi);
  if (p === 'bass') {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(140 + bright * 2400 * n.vel, t); lp.frequency.exponentialRampToValueAtTime(110 + bright * 500, t + Math.min(0.3, dur));
    const e = env(ctx, lp, t, 0.004, n.vel * 0.5, Math.max(0.08, dur));
    lp.connect(out);
    osc(ctx, 'sawtooth', f, t, t + dur + 0.1, e);
    osc(ctx, 'sine', f, t, t + dur + 0.1, env(ctx, out, t, 0.004, n.vel * 0.55, Math.max(0.08, dur)));
  } else if (p === 'chords') {
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(n.vel * 0.07, t + Math.min(0.08, dur / 3));
    e.gain.setValueAtTime(n.vel * 0.07, t + dur * 0.85); e.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25);
    e.connect(out);
    for (const d of [-7, 7]) osc(ctx, 'sawtooth', f, t, t + dur + 0.3, e, d);
  } else if (p === 'melody') {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600 + bright * 5000, t); lp.frequency.exponentialRampToValueAtTime(400 + bright * 1200, t + 0.25);
    lp.connect(out);
    const e = env(ctx, lp, t, 0.005, n.vel * 0.22, Math.max(0.12, dur * 1.2));
    osc(ctx, 'square', f, t, t + dur * 1.2 + 0.2, e);
    osc(ctx, 'triangle', f * 2, t, t + dur * 1.2 + 0.2, e, 4);
  } else if (p === 'texture') {
    if (n.midi < 0) { // the hiss bed
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900 + bright * 4000; bp.Q.value = 0.6;
      const e = ctx.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(n.vel * 0.06, t + dur * 0.3); e.gain.linearRampToValueAtTime(0.0001, t + dur);
      bp.connect(e).connect(out); noise(g, t, dur, bp);
    } else if (n.len <= 2) { // a sparkle
      osc(ctx, 'sine', f, t, t + 0.4, env(ctx, out, t, 0.002, n.vel * 0.12, 0.3));
    } else { // a drone
      const e = ctx.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(n.vel * 0.1, t + dur * 0.4); e.gain.linearRampToValueAtTime(0.0001, t + dur + 0.2);
      e.connect(out);
      osc(ctx, 'triangle', f, t, t + dur + 0.3, e, -5); osc(ctx, 'sine', f * 2, t, t + dur + 0.3, e, 5);
    }
  }
}

/** Which sample (if any) plays a part or a drum. Prints pass `allow` to leave out sounds whose rights don't permit it. */
export type Allow = (s: SoundRef) => boolean;
function bufFor(samples: Samples, s: SoundRef | null | undefined, allow?: Allow) { return s && (!allow || allow(s)) ? samples.get(s.path) : null; }

function playStep(g: Graph, song: Song, samples: Samples, evs: (p: PartId, sec: number) => PartEvents, sec: number, startBar: number, local: number, t: number, only: PartId | null, allow?: Allow) {
  const s = song.sections[sec], sps = secondsPerStep(song.tempo);
  for (const p of PART_IDS) {
    if (only && p !== only) continue;
    if (!s.parts[p] || song.parts[p].muted) continue;
    const out = g.buses[p].input, e = evs(p, sec);
    if (e.kind === 'hits') {
      for (const h of e.hits) if (h.step === local) {
        const buf = bufFor(samples, song.drums[h.drum], allow);
        if (buf) sample(g, buf, t, h.vel, out); else drumSynth(g, h.drum, t, h.vel, out);
      }
    } else {
      const ref = song.parts[p].sound, buf = bufFor(samples, ref, allow);
      if (ref?.frozen && buf) {
        // printed audio plays in place of the part, bar by bar like tape: a tempo change speeds it up or slows it down
        if (local % STEPS_PER_BAR === 0) {
          const pt = ref.tempo ?? song.tempo, barSec = (60 / pt) * 4, bar = startBar + local / STEPS_PER_BAR;
          const s = g.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = song.tempo / pt;
          const gn = g.ctx.createGain(), len = barSec / s.playbackRate.value;
          gn.gain.setValueAtTime(1, t + len - 0.01); gn.gain.linearRampToValueAtTime(0.0001, t + len + 0.01);
          s.connect(gn).connect(out); s.start(t, 0.05 + (bar % (ref.bars ?? 1)) * barSec, barSec + 0.01);
        }
        continue;
      }
      for (const n of e.notes) if (n.step === local) tonal(g, song, p, n, t, out, sps, buf);
    }
  }
}

/** Patterns are remade only when something they depend on changes. */
function eventCache() {
  const memo = new Map<string, PartEvents>();
  return (song: Song) => (p: PartId, sec: number) => {
    const s = song.sections[sec], ps = song.parts[p];
    const k = [p, sec, s.kind, s.bars, s.variant ?? 0, ps.seed, ps.busy.toFixed(3), song.root, song.scale, song.feel, p === 'beat' ? '' : song.parts.chords.seed, song.sections.slice(0, sec).reduce((a, x) => a + x.bars, 0)].join(':');
    let e = memo.get(k);
    if (!e) { e = events(song, p, sec); if (memo.size > 800) memo.clear(); memo.set(k, e); }
    return e;
  };
}

export interface Position { step: number; section: number; bar: number; playing: boolean }

/** The live player: a 25 ms timer schedules 120 ms ahead, reading the latest song each step, so every change is heard at once. */
export class Player {
  ctx: AudioContext | null = null;
  private g: Graph | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextTime = 0;
  private cache = eventCache();
  private marks: { time: number; step: number }[] = [];
  loop: number | null = null; // a section index to loop, or null for the whole song
  constructor(private song: () => Song, readonly samples: Samples) {}

  get playing() { return this.timer !== null; }
  get analyser() { return this.g?.analyser ?? null; }

  async start(fromSection = 0) {
    if (!this.ctx) { this.ctx = new AudioContext({ latencyHint: 'interactive' }); }
    await this.ctx.resume();
    if (!this.g) this.g = buildGraph(this.ctx, this.song(), true);
    await this.preload(this.song());
    const lay = layout(this.song());
    this.step = (lay.sections[fromSection]?.startBar ?? 0) * STEPS_PER_BAR;
    this.nextTime = this.ctx.currentTime + 0.08;
    this.marks = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.g) { const old = this.g; old.master.gain.setTargetAtTime(0, old.ctx.currentTime, 0.02); for (const p of PART_IDS) old.buses[p].level.disconnect(); this.g = null; }
  }
  /** Call when the song changes: mix moves glide; patterns are picked up at the next step. */
  update() { if (this.g) applyMix(this.g, this.song()); void this.preload(this.song()); }
  async preload(song: Song) {
    if (!this.ctx) return;
    const refs = [...PART_IDS.map((p) => song.parts[p].sound), ...DRUMS.map((d) => song.drums[d])].filter((x): x is SoundRef => !!x);
    await Promise.all(refs.map((r) => this.samples.load(this.ctx!, r)));
  }
  position(): Position {
    const song = this.song(), lay = layout(song);
    if (!this.ctx || !this.playing) return { step: -1, section: -1, bar: -1, playing: false };
    const now = this.ctx.currentTime;
    let step = this.marks[0]?.step ?? this.step;
    for (const m of this.marks) if (m.time <= now) step = m.step;
    this.marks = this.marks.filter((m) => m.time > now - 0.2);
    const bar = Math.floor(step / STEPS_PER_BAR);
    const section = lay.sections.findIndex((s) => bar >= s.startBar && bar < s.startBar + s.section.bars);
    return { step, section, bar, playing: true };
  }
  private tick() {
    if (!this.ctx || !this.g) return;
    const song = this.song(), sps = secondsPerStep(song.tempo), lay = layout(song), evs = this.cache(song);
    if (!lay.steps) return;
    while (this.nextTime < this.ctx.currentTime + 0.12) {
      if (this.step >= lay.steps) this.step = 0;
      let bar = Math.floor(this.step / STEPS_PER_BAR);
      let sec = lay.sections.findIndex((s) => bar >= s.startBar && bar < s.startBar + s.section.bars);
      if (this.loop !== null && this.loop < lay.sections.length && sec !== this.loop) {
        this.step = lay.sections[this.loop].startBar * STEPS_PER_BAR; bar = Math.floor(this.step / STEPS_PER_BAR); sec = this.loop;
      }
      if (sec < 0) { this.step = 0; continue; }
      const local = this.step - lay.sections[sec].startBar * STEPS_PER_BAR;
      // a little swing on the off-16ths for the lazy feel
      const swing = song.feel === 'lazy' && local % 2 === 1 ? sps * 0.22 : 0;
      playStep(this.g, song, this.samples, evs, sec, lay.sections[sec].startBar, local, this.nextTime + swing, null);
      this.marks.push({ time: this.nextTime, step: this.step });
      this.nextTime += sps;
      this.step++;
    }
  }
  dispose() { this.stop(); void this.ctx?.close(); this.ctx = null; }
}

/** Prints the whole arrangement (or one part of it) to a stereo buffer, offline. `allow` leaves out samples whose rights don't permit a print. */
export async function render(song: Song, samples: Samples, only: PartId | null, allow: Allow, sampleRate = 44100): Promise<AudioBuffer> {
  const lay = layout(song), sps = secondsPerStep(song.tempo), tail = 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil((lay.steps * sps + tail) * sampleRate), sampleRate);
  const refs = [...PART_IDS.map((p) => song.parts[p].sound), ...DRUMS.map((d) => song.drums[d])].filter((x): x is SoundRef => !!x && allow(x));
  await Promise.all(refs.map((r) => samples.load(ctx, r)));
  const g = buildGraph(ctx, song, false);
  if (only) for (const p of PART_IDS) if (p !== only) g.buses[p].level.gain.value = 0;
  if (only) g.buses[only].level.gain.value = Math.max(busValues(song, only).level, 0.6); // a print of a muted or quiet part still prints
  const evs = eventCache()(song);
  for (let step = 0; step < lay.steps; step++) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const sec = lay.sections.findIndex((s) => bar >= s.startBar && bar < s.startBar + s.section.bars);
    const local = step - lay.sections[sec].startBar * STEPS_PER_BAR;
    const swing = song.feel === 'lazy' && local % 2 === 1 ? sps * 0.22 : 0;
    const s = only ? { ...song, parts: { ...song.parts, [only]: { ...song.parts[only], muted: false } } } : song;
    playStep(g, s, samples, evs, sec, lay.sections[sec].startBar, local, 0.05 + step * sps + swing, only, allow);
  }
  return ctx.startRendering();
}

/** 16-bit stereo WAV. */
export function wav(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels), n = buf.length, bytes = 44 + n * ch * 2;
  const v = new DataView(new ArrayBuffer(bytes));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, bytes - 8, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
