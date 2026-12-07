// The Play preview: a short phrase played on an engine with timers, and a stop that releases whatever is sounding
// (the engine's own release, so stopping mid-note never clicks).
import type { Phrase, Playable } from './types';

export interface PhraseEvent { t: number; kind: 'on' | 'off'; note: number; vel: number }

/** A phrase as timed note-ons and note-offs in seconds, offs first when they share a time (a repeated note retriggers). */
export function phraseEvents(p: Phrase): PhraseEvent[] {
  const spb = 60 / p.bpm;
  const out: PhraseEvent[] = [];
  for (const x of p.notes) {
    out.push({ t: x.at * spb, kind: 'on', note: x.note, vel: x.vel ?? 0.8 });
    out.push({ t: (x.at + x.dur) * spb, kind: 'off', note: x.note, vel: 0 });
  }
  return out.sort((a, b) => a.t - b.t || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
}

/** Seconds until the phrase's last note-off. */
export const phraseSeconds = (p: Phrase): number => Math.max(0, ...phraseEvents(p).map((e) => e.t));

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
}
const REAL: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };

export class PhrasePlayer {
  private ids: unknown[] = [];
  private sounding = new Map<number, number>();
  private engine: Playable | null = null;
  private done: (() => void) | null = null;

  constructor(private readonly timers: Timers = REAL) {}

  get playing(): boolean { return this.engine !== null; }

  /** Plays `phrase` on `engine` (stopping any phrase already playing); `onEnd` runs when it finishes or is stopped. */
  play(engine: Playable, phrase: Phrase, onEnd?: () => void): void {
    this.stop();
    this.engine = engine;
    this.done = onEnd ?? null;
    engine.start();
    for (const e of phraseEvents(phrase)) {
      this.ids.push(this.timers.set(() => {
        if (e.kind === 'on') { engine.noteOn(e.note, e.vel); this.sounding.set(e.note, (this.sounding.get(e.note) ?? 0) + 1); }
        else this.release(e.note);
      }, e.t * 1000));
    }
    this.ids.push(this.timers.set(() => this.finish(), phraseSeconds(phrase) * 1000 + 30));
  }

  private release(note: number): void {
    const c = this.sounding.get(note) ?? 0;
    if (c <= 0) return;
    if (c === 1) { this.sounding.delete(note); this.engine?.noteOff(note); }
    else this.sounding.set(note, c - 1);
  }

  private finish(): void {
    for (const id of this.ids) this.timers.clear(id);
    this.ids = [];
    for (const note of this.sounding.keys()) this.engine?.noteOff(note);
    this.sounding.clear();
    this.engine = null;
    const d = this.done;
    this.done = null;
    d?.();
  }

  /** Stop now: pending notes never start, sounding ones release. */
  stop(): void { if (this.engine) this.finish(); }
}
