// A source's place on its step grid. Steps sit at `swungBeat(i)` from beat 0 of the clock, so every lane and the arp
// share one grid whatever their rate, and every time comes straight from the clock's anchor (no accumulation).

import { type Clock, rateBeats, swungBeat } from './clock';
import type { PullWindow } from './scheduler';

const EPS = 1e-9;

export interface GridStep {
  /** Step index on the global grid (beat 0 = index 0). */
  i: number;
  /** Steps since the transport started this source (0 for the first step played). */
  n: number;
  at: number;
  /** Time of the following step: the step's full length including swing. */
  nextAt: number;
}

export class Grid {
  private next = 0;
  private first = 0;
  private lastBeat = -Infinity;
  private lastAt = -Infinity;
  private stepBeats: number;

  constructor(rate: string, private swingPct: number | null = null) {
    this.stepBeats = rateBeats(rate);
  }

  private beat(i: number, clock: Clock): number {
    return swungBeat(i, this.stepBeats, this.swingPct ?? clock.swing);
  }

  /** The first step at or after `beat` becomes step 0. */
  reset(beat: number, clock: Clock): void {
    let i = Math.floor(beat / this.stepBeats) - 2;
    while (this.beat(i, clock) < beat - EPS) i++;
    this.next = i;
    this.first = i;
    this.lastBeat = -Infinity;
    this.lastAt = -Infinity;
  }

  /** New rate or swing: carry on from the first step after the last one played, without replaying it. */
  set(rate: string, swingPct: number | null, clock: Clock): void {
    const n = this.next - this.first;
    this.stepBeats = rateBeats(rate);
    this.swingPct = swingPct;
    if (this.lastBeat === -Infinity) return;
    let i = Math.floor(this.lastBeat / this.stepBeats) - 2;
    while (this.beat(i, clock) <= this.lastBeat + EPS) i++;
    this.next = i;
    this.first = i - n;
  }

  /** Steps starting in the window, in order. Steps that are already late (behind `now`) are skipped, not bunched. */
  *steps(w: PullWindow): Generator<GridStep> {
    for (;;) {
      const i = this.next;
      const b = this.beat(i, w.clock);
      const at = w.clock.timeAt(b);
      if (at >= w.until) return;
      this.next++;
      this.lastBeat = b;
      if (at < w.now - EPS || at < this.lastAt - EPS) continue;
      this.lastAt = at;
      yield { i, n: i - this.first, at, nextAt: w.clock.timeAt(this.beat(i + 1, w.clock)) };
    }
  }
}
