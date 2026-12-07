// A small Web Audio synth for the Keys page: a few voices, a soft low-pass with low resonance (no harsh highs), and
// a gentle release. No AudioContext until the first note or the Sound button (browsers require a gesture).
import { midiToHz } from 'theory';
import { EngineRoute } from '../instruments/route';
import type { Playable } from '../instruments/types';

export type SoundId = 'warm' | 'keys' | 'pluck' | 'sub';
export const SOUNDS: { id: SoundId; label: string }[] = [
  { id: 'warm', label: 'Warm pad' },
  { id: 'keys', label: 'Soft keys' },
  { id: 'pluck', label: 'Pluck' },
  { id: 'sub', label: 'Sub bass' },
];

interface Voice { stop: (at?: number) => void; release: (at: number) => void }

const SHAPES: Record<SoundId, { osc: OscillatorType[]; detune: number[]; cutoff: number; q: number; a: number; d: number; s: number; r: number }> = {
  warm: { osc: ['sawtooth', 'sawtooth'], detune: [-7, 7], cutoff: 1400, q: 0.6, a: 0.04, d: 0.4, s: 0.6, r: 0.6 },
  keys: { osc: ['triangle', 'sine'], detune: [0, 1200], cutoff: 3200, q: 0.5, a: 0.005, d: 0.9, s: 0.25, r: 0.35 },
  pluck: { osc: ['square', 'sawtooth'], detune: [0, -5], cutoff: 2200, q: 0.8, a: 0.002, d: 0.25, s: 0.0, r: 0.15 },
  sub: { osc: ['sine', 'triangle'], detune: [0, 0], cutoff: 600, q: 0.5, a: 0.01, d: 0.3, s: 0.8, r: 0.2 },
};

export class KeysSynth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private voices = new Map<number, Voice>();
  sound: SoundId = 'warm';
  volume = 0.6;
  /** When set, every note (keys, chords, Progressions) plays through a registry engine instead of the sounds above. */
  readonly route = new EngineRoute();

  /** Play through an engine from the instruments registry, or null for the built-in sounds. */
  setEngine(engine: Playable | null): void {
    this.allOff();
    this.route.set(engine);
    engine?.setVolume(this.volume);
  }

  /** Start (or resume) audio. Call from a click or key press. */
  ensure(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      this.out = this.ctx.createGain();
      this.out.gain.value = this.volume;
      this.out.connect(comp).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  get running(): boolean { return this.ctx?.state === 'running'; }

  /** What is sounding, for the capture buffer: the built-in sounds' output and the engine's, if one is set. */
  get outputs(): (AudioNode | null)[] { return [this.out, this.route.current?.analyser ?? null]; }

  setVolume(v: number): void {
    this.volume = v;
    this.route.current?.setVolume(v);
    if (this.out && this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Seconds on the audio clock (0 before audio has started). */
  get now(): number { return this.ctx?.currentTime ?? 0; }

  /**
   * Schedule one note at `at` (audio clock) for `secs`, in a given sound, without touching the held-note voices: the
   * Progressions player uses this so its parts never cut notes you are holding.
   */
  schedule(note: number, at: number, secs: number, level: number, sound: SoundId): void {
    const ctx = this.ensure();
    if (this.route.current) { this.route.schedule(note, at - ctx.currentTime, secs, level); return; }
    this.voice(ctx, note, level, at, sound).release(at + Math.max(0.03, secs));
  }

  /** Sound a note at a level 0..1 until noteOff. */
  noteOn(note: number, level = 0.8, at?: number): void {
    const ctx = this.ensure();
    if (this.route.current) { this.route.noteOn(note, level); return; }
    this.noteOff(note, at);
    this.voices.set(note, this.voice(ctx, note, level, at, this.sound));
  }

  private voice(ctx: AudioContext, note: number, level: number, at: number | undefined, sound: SoundId): Voice {
    const sh = SHAPES[sound];
    const t = at ?? ctx.currentTime;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    const peak = 0.22 * level;
    amp.gain.linearRampToValueAtTime(peak, t + sh.a);
    amp.gain.setTargetAtTime(peak * sh.s, t + sh.a, sh.d / 3);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = sh.q;
    filter.frequency.setValueAtTime(sh.cutoff * (0.6 + 0.6 * level), t);
    filter.frequency.setTargetAtTime(sh.cutoff * 0.7, t + sh.a, sh.d);
    filter.connect(amp).connect(this.out!);
    const oscs = sh.osc.map((type, i) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiToHz(note);
      o.detune.value = sh.detune[i] ?? 0;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 1 : 0.5;
      o.connect(g).connect(filter);
      o.start(t);
      return o;
    });
    return {
      stop: (when) => {
        const s = when ?? ctx.currentTime;
        amp.gain.cancelScheduledValues(s);
        amp.gain.setValueAtTime(amp.gain.value, s);
        amp.gain.setTargetAtTime(0, s, sh.r / 3);
        for (const o of oscs) o.stop(s + sh.r * 2 + 0.05);
      },
      // A release scheduled ahead of time: the envelope falls from wherever it is then (no jump).
      release: (s) => {
        amp.gain.setTargetAtTime(0, s, sh.r / 3);
        for (const o of oscs) o.stop(s + sh.r * 2 + 0.05);
      },
    };
  }

  noteOff(note: number, at?: number): void {
    if (this.route.current) { this.route.noteOff(note); return; }
    const v = this.voices.get(note);
    if (!v) return;
    v.stop(at);
    this.voices.delete(note);
  }

  /** A chord for `secs` seconds. */
  chord(notes: readonly number[], secs = 1.2, level = 0.7): void {
    const ctx = this.ensure();
    if (this.route.current) { for (const n of notes) this.route.schedule(n, 0.01, secs, level); return; }
    const t = ctx.currentTime + 0.01;
    for (const n of notes) {
      this.noteOn(n, level, t);
      const v = this.voices.get(n)!;
      this.voices.delete(n);
      v.stop(t + secs);
    }
  }

  allOff(): void {
    this.route.releaseAll();
    for (const n of [...this.voices.keys()]) { this.voices.get(n)!.stop(); this.voices.delete(n); }
  }
}
