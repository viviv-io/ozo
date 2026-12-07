// The player's note router: one or two engines (a layer), the sustain pedal, the pitch wheel, volume and balance.
// It remembers which notes each engine was told to play, so switching engines mid-note never leaves one hanging:
// the engine going away releases its notes (its own release, no click) and the one coming in picks up the keys
// still held. Pure bookkeeping over the Playable interface, so the tests drive it with fake engines.
import { MidiKeys } from 'theory';
import type { Playable } from './types';
import { addVoiceSource, watchContext } from '../hud/probes';

/** Equal-power gains for a balance -1 (all first) .. 1 (all second). */
export function balanceGains(balance: number): [number, number] {
  const b = Math.min(1, Math.max(-1, balance));
  const a = ((b + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

export class InstrumentHost {
  private engines: Playable[] = [];
  private keys = new MidiKeys();
  private vel = new Map<number, number>();
  /** Notes each engine was told to play and not yet told to release. */
  private sounding = new Map<Playable, Set<number>>();
  private volume = 0.7;
  private balance = 0;
  private bend = 0;
  /** The performance HUD (modules/hud) reads voices and watches contexts here; held weakly, so a dropped host is forgotten. */
  private readonly hud = ((ref: WeakRef<InstrumentHost>) => {
    const off = addVoiceSource(() => {
      const h = ref.deref();
      if (!h) { off(); return []; }
      return h.engines.map((e) => {
        if (e.context) watchContext(e.context);
        const v = e as Playable & { activeVoices?: () => number };
        return { name: () => e.name, voices: () => v.activeVoices?.() ?? h.open(e).length, held: () => h.open(e).length };
      });
    });
    return off;
  })(new WeakRef(this));

  /** The engines now playing: one, or two for a layer. */
  get current(): readonly Playable[] { return this.engines; }
  /** Every note sounding (held keys and pedal-held ones). */
  get notes(): number[] { return this.keys.sounding(); }
  get pedal(): boolean { return this.keys.pedalDown; }

  /** Notes an engine has been told to play and not released (tests, and the hanging-note check). */
  open(e: Playable): number[] { return [...(this.sounding.get(e) ?? [])].sort((a, b) => a - b); }

  /** Switch engines. Engines leaving release their notes; engines arriving start the notes still sounding. */
  setEngines(next: readonly Playable[]): void {
    const list = next.filter((e, i) => next.indexOf(e) === i).slice(0, 2);
    for (const e of this.engines) if (!list.includes(e)) this.releaseAll(e);
    const arriving = list.filter((e) => !this.engines.includes(e));
    this.engines = list;
    this.applyLevels();
    for (const e of arriving) {
      e.pitchBend?.(this.bend);
      for (const note of this.keys.sounding()) this.on(e, note, this.vel.get(note) ?? 0.7);
    }
  }

  private on(e: Playable, note: number, vel: number): void {
    e.noteOn(note, vel);
    let s = this.sounding.get(e);
    if (!s) this.sounding.set(e, (s = new Set()));
    s.add(note);
  }

  private off(e: Playable, note: number): void {
    const s = this.sounding.get(e);
    if (!s?.has(note)) return;
    s.delete(note);
    e.noteOff(note);
  }

  private releaseAll(e: Playable): void {
    for (const note of [...(this.sounding.get(e) ?? [])]) this.off(e, note);
    this.sounding.delete(e);
  }

  noteOn(note: number, vel = 0.8): void {
    this.keys.press(note);
    this.vel.set(note, vel);
    for (const e of this.engines) this.on(e, note, vel);
  }

  noteOff(note: number): void {
    if (!this.keys.lift(note)) return;
    this.vel.delete(note);
    for (const e of this.engines) this.off(e, note);
  }

  /** The sustain pedal (MIDI CC 64 or the page's Sustain switch). Lifting it releases pedal-held notes. */
  sustain(down: boolean): void {
    for (const note of this.keys.setPedal(down)) {
      this.vel.delete(note);
      for (const e of this.engines) this.off(e, note);
    }
  }

  pitchBend(semitones: number): void {
    this.bend = semitones;
    for (const e of this.engines) e.pitchBend?.(semitones);
  }

  /** Release everything now (All notes off). Each engine also drops voices still in their tails. */
  panic(): void {
    this.keys.clear();
    this.vel.clear();
    for (const e of this.engines) { this.releaseAll(e); e.allOff(); }
  }

  setVolume(v: number): void { this.volume = Math.min(1, Math.max(0, v)); this.applyLevels(); }
  setBalance(b: number): void { this.balance = Math.min(1, Math.max(-1, b)); this.applyLevels(); }

  private applyLevels(): void {
    if (this.engines.length < 2) { this.engines[0]?.setVolume(this.volume); return; }
    const [a, b] = balanceGains(this.balance);
    this.engines[0]!.setVolume(this.volume * a);
    this.engines[1]!.setVolume(this.volume * b);
  }

  /** Leaving the page: release everything and forget the engines (they stay cached for next time). */
  dispose(): void {
    this.panic();
    this.engines = [];
  }
}
