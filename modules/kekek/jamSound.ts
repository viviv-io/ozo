// kekek's sound: wawaw (the three-oscillator synth) on its own balab (the demo master: gain staging, loudness
// follower, true-peak limiter, the phone-speaker stage), so jamming over fm never clips on a phone. Quiet by default.
// It plays in the host's AudioContext when fm or the radio publishes one (jamHost), else in its own. Nothing loads
// until the first note.
// Monitor mute / volume / rig live on globalThis so Vite HMR cannot split Hear Here across duplicate module instances
// (8 Dec 2026: Hear Here pill off while localOn stayed true in another copy).
import type { Balab } from '../master/balab';
import type { Playable } from '../instruments/types';
import { jamHost } from './nowKey';

/** wawaw presets that sit well over fm (its own names, from synths/three-osc/params.ts). */
export const JAM_SOUNDS = ['Rubber Pluck', 'Slow Glass Pad', 'Brass Lead', 'Round Bass'] as const;
export type JamSound = (typeof JAM_SOUNDS)[number];
export const JAM_VOLUME = 0.35;

interface Rig { ctx: AudioContext; synth: Playable; balab: Balab }
type Store = {
  rig: Promise<Rig> | null;
  volume: number;
  sound: JamSound;
  /** When false, note-ons are ignored (Hear Here off / hear=stream). */
  localOn: boolean;
  subs: Set<() => void>;
};
const G = globalThis as unknown as { __ozoJamSound?: Store };
const store: Store = (G.__ozoJamSound ??= {
  rig: null,
  volume: JAM_VOLUME,
  sound: 'Rubber Pluck',
  localOn: true,
  subs: new Set(),
});
const bumpLocal = () => { for (const f of [...store.subs]) f(); };

async function build(): Promise<Rig> {
  // Prefer a running host (fm/radio same page). A missing, closed, or suspended host must not steal Hear Here —
  // Streams needs its own interactive context wired to destination.
  const host = jamHost.get();
  const ctx = host && host.state === 'running' ? host : new AudioContext({ latencyHint: 'interactive' });
  const { createBalab } = await import('../master/balab');
  // -16 LUFS like every web demo; the trim starts a single synth near the master's working level.
  const balab = await createBalab(ctx, { target: -16, trim: -6, volume: store.volume, speaker: 'auto' });
  balab.output.connect(ctx.destination);
  const { ThreeOscSynth } = await import('../synths/three-osc/engine');
  const synth = new ThreeOscSynth();
  synth.hostIn(ctx, balab.input);
  synth.start();
  synth.loadPreset(store.sound);
  await synth.ready;
  return { ctx, synth, balab };
}

/** Start audio (call from a key press or tap). Resolves once a note can sound. */
export function jamStart(): Promise<Rig> {
  store.rig ??= build().catch((e: unknown) => { store.rig = null; throw e; });
  return store.rig.then(async (r) => {
    if (r.ctx.state === 'suspended') await r.ctx.resume();
    // Ensure the monitor is actually audible (volume can be left at 0 from a prior session).
    if (store.volume <= 0) { store.volume = JAM_VOLUME; r.balab.setVolume(store.volume); }
    return r;
  });
}
export const jamOn = (note: number, vel = 0.8): void => { if (!store.localOn) return; void jamStart().then((r) => r.synth.noteOn(note, vel)); };
export const jamOff = (note: number): void => { void store.rig?.then((r) => r.synth.noteOff(note)); };
export const jamAllOff = (): void => { void store.rig?.then((r) => r.synth.allOff()); };
/** Enable or mute the local jam monitor voice (does not affect what goes on air). */
export function jamLocalEnabled(on: boolean): void {
  if (store.localOn === on) return;
  store.localOn = on;
  if (!on) jamAllOff();
  // Hear Here on: resume / build the interactive monitor (browser only — tests have no AudioContext).
  else if (typeof AudioContext !== 'undefined') void jamStart();
  bumpLocal();
}
/** Subscribe to local monitor on/off (Streams “Hear Here” when no jam sender is attached yet). */
export const jamLocalSubscribe = (f: () => void): (() => void) => { store.subs.add(f); return () => { store.subs.delete(f); }; };
export const jamLocalVersion = (): number => (store.localOn ? 1 : 0);
export function jamVolume(v: number): void { store.volume = v; void store.rig?.then((r) => r.balab.setVolume(v)); }
export function jamSound(s: JamSound): void { store.sound = s; void store.rig?.then((r) => { r.synth.allOff(); r.synth.loadPreset(s); }); };
export const jamSettings = () => ({ volume: store.volume, sound: store.sound, localOn: store.localOn });
