// Adaptive headroom for the radio's scheduler: how far ahead of the audio clock the engine writes notes. A DAW raises its
// buffer when the machine is struggling; this does the same for the main-thread scheduler, which is what a heavy page
// (shaders, React, a busy Mac) starves. The scheduler runs from a 25 ms timer; if the timer arrives later than the
// lookahead, notes are scheduled in the past and stutter or click. So: watch how late the timer is, and when it gets
// close to the lookahead step the lookahead up; step back down after a calm spell (hysteresis, so it does not flap).
//
// Only the radio and stations use it. Live keys (kekek, the Instruments page) play at once and never read this.
export const LEVELS = [0.2, 0.4, 0.7, 1.1] as const;
/** The timer is "close to late" when its gap passes this share of the current lookahead. */
export const WARN = 0.55;
/** Seconds of calm before one step down, and the least time between steps up. */
export const CALM_S = 25;
export const COOLDOWN_S = 1.5;
/** A calm pump has a gap under this share of the NEXT level down (so stepping down is safe). */
export const SAFE_DOWN = 0.4;

export type HeadroomMode = 'low' | 'balanced' | 'safe';
export const MODES: readonly HeadroomMode[] = ['low', 'balanced', 'safe'];

export class Headroom {
  private i = 0;
  private lastUp = -Infinity;
  private calmSince = 0;
  mode: HeadroomMode = 'balanced';
  /** How many times the timer was already past the lookahead (notes would have been written late). */
  late = 0;
  steps = 0;

  /** The lookahead now, in seconds. */
  get ahead(): number {
    if (this.mode === 'low') return LEVELS[0];
    if (this.mode === 'safe') return Math.max(LEVELS[2], LEVELS[this.i]!);
    return LEVELS[this.i]!;
  }
  get level(): number { return this.i; }
  setMode(m: HeadroomMode): void { this.mode = m; }

  /** One scheduler pump at `nowS` (seconds, any clock), `gapS` after the previous one (0 for the first). */
  pump(nowS: number, gapS: number): number {
    if (this.mode === 'low') return LEVELS[0];
    const cur = LEVELS[this.i]!;
    if (gapS > cur) this.late++;
    if (gapS > cur * WARN) {
      this.calmSince = nowS;
      if (this.i < LEVELS.length - 1 && nowS - this.lastUp >= COOLDOWN_S) {
        // jump far enough to cover the gap just seen, at least one step
        let j = this.i + 1;
        while (j < LEVELS.length - 1 && LEVELS[j]! * WARN < gapS) j++;
        this.i = j; this.lastUp = nowS; this.steps++;
      }
    } else if (this.i > 0 && nowS - this.calmSince >= CALM_S && gapS < LEVELS[this.i - 1]! * SAFE_DOWN) {
      this.i--; this.calmSince = nowS; this.steps++;
    }
    return this.ahead;
  }
}
