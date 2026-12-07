// kepek as a tikit source: the shared scheduler (modules/sequencer, tikit's) pulls the well's notes a window ahead on
// the audio clock and hands them to each coin's engine with exact times. kepek only reads tikit's API; it never
// changes tikit's files. The animation frame never schedules a note: drawing reads `positions` and `flashes`.
import type { NoteEvent, PullWindow, Source } from '../sequencer';
import { Song } from './song';
import { type Coin, type KepekState, MOTION_TARGET, type WellNote, type WellTrace, gridStep, normalise } from './well';

/** A note as scheduled, in seconds, with where it came from (for gate flashes and the Playground ports). */
export interface KepekFlash extends WellNote { at: number; off: number }

/** Beats of physics run ahead of the window, so a note the grid pulls a little earlier is never late. */
export function leadBeats(state: KepekState): number {
  let lead = 1 / 16;
  for (const w of state.wells) for (const r of w.rings) lead = Math.max(lead, gridStep(r) / 2 + 1 / 16);
  return state.time === 'gravity' ? 1 / 16 : lead;
}

export class KepekSource implements Source {
  readonly id: string;
  private well: Song;
  private state: KepekState;
  private queue: WellNote[] = [];
  private listeners = new Set<(f: KepekFlash) => void>();
  private traceListeners = new Set<(t: WellTrace) => void>();

  constructor(state: KepekState, id = 'kepek') {
    this.id = id;
    this.state = { ...normalise(state), chain: state.chain };
    this.well = new Song(this.state);
  }

  get current(): KepekState { return this.state; }
  /** The engine behind the source (positions for drawing, live coins). */
  get engine(): Song { return this.well; }

  reset(beat: number): void {
    this.well = new Song(this.state, { at: beat });
    this.queue = [];
  }

  /** A whole new state (a preset): starts again from `beat`. */
  load(state: KepekState, beat: number): void {
    this.state = { ...normalise(state), chain: state.chain };
    this.reset(beat);
  }

  /** Settings change that keeps the coins flying (rings, rules, time mode). Takes effect past the notes made already. */
  update(state: KepekState): void {
    this.state = { ...normalise(state), chain: state.chain };
    this.well.update(this.state, this.well.made);
  }

  /** Drop a coin in now (beat on the transport). */
  drop(coin: Coin, beat: number): void {
    this.state = { ...this.state, coins: [...this.state.coins, coin] };
    this.well.drop(coin, Math.max(beat, 0));
  }

  remove(id: string): void {
    this.state = { ...this.state, coins: this.state.coins.filter((c) => c.id !== id) };
    this.well.remove(id);
    this.queue = this.queue.filter((n) => n.coin !== id);
  }

  onFlash(fn: (f: KepekFlash) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  onTrace(fn: (t: WellTrace) => void): () => void { this.traceListeners.add(fn); return () => this.traceListeners.delete(fn); }

  pull(w: PullWindow): NoteEvent[] {
    const untilBeat = w.clock.beatAt(w.until);
    const ahead = untilBeat + leadBeats(this.state);
    if (ahead > this.well.made) this.queue.push(...this.well.take(ahead));
    for (const t of this.well.takeTraces()) for (const fn of this.traceListeners) fn(t);
    const out: NoteEvent[] = [];
    let i = 0;
    for (; i < this.queue.length; i++) {
      const n = this.queue[i]!;
      if (n.beat >= untilBeat) break;
      const at = w.clock.timeAt(n.beat), off = w.clock.timeAt(n.beat + n.dur);
      if (at < w.now - 1e-6) continue; // late (a jump): dropped, never bunched up
      // Motion events go to the listeners only (the page puts them on the motion bus); notes go to the engines.
      if (n.target !== MOTION_TARGET) out.push({ note: n.note, velocity: n.velocity, at, off, target: n.target });
      for (const fn of this.listeners) fn({ ...n, at, off });
    }
    this.queue.splice(0, i);
    return out;
  }
}
