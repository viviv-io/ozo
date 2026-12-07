// Routes the Keys page's notes into a registry engine: held keys, chords and the Progressions player's scheduled
// notes (given on the Keys synth's audio clock, turned into timers here). Overlapping copies of one note are counted,
// so the engine is released only when the last copy ends. Switching engines releases everything on the old one.
import type { Timers } from './phrase';
import type { Playable } from './types';

const REAL: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };

export class EngineRoute {
  private engine: Playable | null = null;
  private count = new Map<number, number>();
  private ids = new Set<unknown>();

  constructor(private readonly timers: Timers = REAL) {}

  get current(): Playable | null { return this.engine; }

  /** Notes the engine was told to play and not yet released (tests). */
  get open(): number[] { return [...this.count.keys()].sort((a, b) => a - b); }

  set(engine: Playable | null): void {
    if (engine === this.engine) return;
    this.releaseAll();
    this.engine = engine;
  }

  noteOn(note: number, vel: number): void {
    const e = this.engine;
    if (!e) return;
    e.start();
    const c = this.count.get(note) ?? 0;
    this.count.set(note, c + 1);
    e.noteOn(note, vel);
  }

  noteOff(note: number): void {
    const c = this.count.get(note) ?? 0;
    if (c <= 0) return;
    if (c === 1) { this.count.delete(note); this.engine?.noteOff(note); }
    else this.count.set(note, c - 1);
  }

  /** A note `delay` seconds from now for `secs` seconds. */
  schedule(note: number, delay: number, secs: number, vel: number): void {
    const e = this.engine;
    if (!e) return;
    const on = this.timers.set(() => {
      this.ids.delete(on);
      if (this.engine !== e) return;
      this.noteOn(note, vel);
      const off = this.timers.set(() => { this.ids.delete(off); if (this.engine === e) this.noteOff(note); }, Math.max(30, secs * 1000));
      this.ids.add(off);
    }, Math.max(0, delay * 1000));
    this.ids.add(on);
  }

  /** Release every note and drop pending ones. */
  releaseAll(): void {
    for (const id of this.ids) this.timers.clear(id);
    this.ids.clear();
    for (const note of this.count.keys()) this.engine?.noteOff(note);
    this.count.clear();
  }
}
