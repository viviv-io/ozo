// kekek's sound: wawaw (the three-oscillator synth) on its own balab (the demo master: gain staging, loudness
// follower, true-peak limiter, the phone-speaker stage), so jamming over fm never clips on a phone. Quiet by default.
// It plays in the host's AudioContext when fm or the radio publishes one (jamHost), else in its own. Nothing loads
// until the first note.
import type { Balab } from '../master/balab';
import type { Playable } from '../instruments/types';
import { jamHost } from './nowKey';

/** wawaw presets that sit well over fm (its own names, from synths/three-osc/params.ts). */
export const JAM_SOUNDS = ['Rubber Pluck', 'Slow Glass Pad', 'Brass Lead', 'Round Bass'] as const;
export type JamSound = (typeof JAM_SOUNDS)[number];
export const JAM_VOLUME = 0.35;

interface Rig { ctx: AudioContext; synth: Playable; balab: Balab }
let rig: Promise<Rig> | null = null;
let volume = JAM_VOLUME, sound: JamSound = 'Rubber Pluck';
/** When false, note-ons are ignored (on air with hear=stream: the late stream monitor is the listen path). */
let localOn = true;
const localSubs = new Set<() => void>();
const bumpLocal = () => { for (const f of [...localSubs]) f(); };

async function build(): Promise<Rig> {
  const ctx = jamHost.get() ?? new AudioContext({ latencyHint: 'interactive' });
  const { createBalab } = await import('../master/balab');
  // -16 LUFS like every web demo; the trim starts a single synth near the master's working level.
  const balab = await createBalab(ctx, { target: -16, trim: -6, volume, speaker: 'auto' });
  balab.output.connect(ctx.destination);
  const { ThreeOscSynth } = await import('../synths/three-osc/engine');
  const synth = new ThreeOscSynth();
  synth.hostIn(ctx, balab.input);
  synth.start();
  synth.loadPreset(sound);
  await synth.ready;
  return { ctx, synth, balab };
}

/** Start audio (call from a key press or tap). Resolves once a note can sound. */
export function jamStart(): Promise<Rig> {
  rig ??= build().catch((e: unknown) => { rig = null; throw e; });
  void rig.then((r) => { if (r.ctx.state === 'suspended') void r.ctx.resume(); });
  return rig;
}
export const jamOn = (note: number, vel = 0.8): void => { if (!localOn) return; void jamStart().then((r) => r.synth.noteOn(note, vel)); };
export const jamOff = (note: number): void => { void rig?.then((r) => r.synth.noteOff(note)); };
export const jamAllOff = (): void => { void rig?.then((r) => r.synth.allOff()); };
/** Enable or mute the local jam monitor voice (does not affect what goes on air). */
export function jamLocalEnabled(on: boolean): void {
  if (localOn === on) return;
  localOn = on;
  if (!on) jamAllOff();
  bumpLocal();
}
/** Subscribe to local monitor on/off (Streams “Hear Here” when no jam sender is attached yet). */
export const jamLocalSubscribe = (f: () => void): (() => void) => { localSubs.add(f); return () => { localSubs.delete(f); }; };
export const jamLocalVersion = (): number => (localOn ? 1 : 0);
export function jamVolume(v: number): void { volume = v; void rig?.then((r) => r.balab.setVolume(v)); }
export function jamSound(s: JamSound): void { sound = s; void rig?.then((r) => { r.synth.allOff(); r.synth.loadPreset(s); }); }
export const jamSettings = () => ({ volume, sound, localOn });
