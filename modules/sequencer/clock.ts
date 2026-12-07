// Musical time for the sequencer. Plain TypeScript, no Web Audio: times are seconds on whatever time base the caller
// uses (an AudioContext's currentTime in the browser, a simulated time in tests).
//
// Zero drift: a clock is an anchor (this beat sounds at this time) plus a tempo. Every time is worked out from the
// anchor in one step, `anchorTime + (beat - anchorBeat) * 60 / bpm`, never by adding small increments, so there is no
// rounding to pile up over a long set. A tempo change moves the anchor to the moment of the change, keeping the beat
// continuous there.

export interface ClockAnchor {
  /** Time (seconds) at which `beat` sounds. */
  time: number;
  beat: number;
  bpm: number;
}

export interface Clock {
  readonly bpm: number;
  /**
   * Default swing in percent (50 = straight, 66.7 = triplet feel, 75 = hard). Patterns use their own swing when they
   * set one, this otherwise.
   */
  readonly swing: number;
  /** The anchor the mapping is worked out from. */
  readonly anchor: Readonly<ClockAnchor>;
  /** The beat (quarter notes, fractional) sounding at time `t`. */
  beatAt(t: number): number;
  /** The time at which `beat` sounds. */
  timeAt(beat: number): number;
  /** Called after every tempo, anchor or swing change. Returns an unsubscribe function. */
  subscribe(fn: (clock: Clock) => void): () => void;
}

export const MIN_BPM = 20;
export const MAX_BPM = 400;

const clampBpm = (bpm: number): number => {
  if (!Number.isFinite(bpm)) throw new Error(`clock: bpm must be a number, got ${bpm}`);
  return Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
};
export const clampSwing = (pct: number): number => (Number.isFinite(pct) ? Math.min(75, Math.max(50, pct)) : 50);

/** Shared anchor maths for both clocks. */
abstract class AnchoredClock implements Clock {
  protected a: ClockAnchor;
  protected swingPct = 50;
  private listeners = new Set<(clock: Clock) => void>();

  constructor(bpm: number, time = 0, beat = 0) {
    this.a = { time, beat, bpm: clampBpm(bpm) };
  }

  get bpm(): number { return this.a.bpm; }
  get swing(): number { return this.swingPct; }
  get anchor(): Readonly<ClockAnchor> { return this.a; }

  beatAt(t: number): number { return this.a.beat + ((t - this.a.time) * this.a.bpm) / 60; }
  timeAt(beat: number): number { return this.a.time + ((beat - this.a.beat) * 60) / this.a.bpm; }

  setSwing(pct: number): void {
    this.swingPct = clampSwing(pct);
    this.emit();
  }

  /** Change tempo from time `at` on; the beat at `at` stays where it was, so nothing jumps. */
  setTempo(bpm: number, at: number): void {
    const next = clampBpm(bpm);
    if (next === this.a.bpm) return;
    this.a = { time: at, beat: this.beatAt(at), bpm: next };
    this.emit();
  }

  /** Put `beat` at time `at` (and optionally a new tempo). The scheduler never replays or rewinds a step it sent. */
  setBeat(beat: number, at: number, bpm = this.a.bpm): void {
    this.a = { time: at, beat, bpm: clampBpm(bpm) };
    this.emit();
  }

  subscribe(fn: (clock: Clock) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  protected emit(): void {
    for (const fn of this.listeners) fn(this);
  }
}

/** The sequencer's own clock: it moves only when told to. */
export class InternalClock extends AnchoredClock {
  constructor(bpm = 120, time = 0, beat = 0) {
    super(bpm, time, beat);
  }
}

export interface SyncOptions {
  /** Ignore phase corrections smaller than this many seconds (noisy sources such as Link phase). Default 0.001. */
  tolerance?: number;
}

/**
 * A clock that follows something else: Generate's engine, a Live link beat/phase, or another `Clock`.
 * Feed it with `sync(beat, at, bpm)` whenever the source reports where it is. A report that agrees with the current
 * mapping within `tolerance` changes nothing, so jitter in the source never moves the grid; a real change re-anchors
 * once. Steps already scheduled stay where they are (the scheduler only moves forward), so a re-anchor never doubles
 * or rewinds a note, and because the mapping is always one anchor there is no drift between reports.
 */
export class ExternalClock extends AnchoredClock {
  tolerance: number;
  private unfollow: (() => void) | null = null;

  constructor(bpm = 120, time = 0, beat = 0, opts: SyncOptions = {}) {
    super(bpm, time, beat);
    this.tolerance = opts.tolerance ?? 0.001;
  }

  /** The source says `beat` sounds at `at` (with tempo `bpm`, default unchanged). Returns true if it re-anchored. */
  sync(beat: number, at: number, bpm = this.a.bpm): boolean {
    const next = clampBpm(bpm);
    const phaseError = Math.abs(this.timeAt(beat) - at);
    if (next === this.a.bpm && phaseError <= this.tolerance) return false;
    this.setBeat(beat, at, next);
    return true;
  }

  /** Follow another clock: copy its anchor and swing now and after each of its changes. `null` stops following. */
  track(source: Clock | null): void {
    this.unfollow?.();
    this.unfollow = null;
    if (!source) return;
    const copy = (c: Clock): void => {
      this.a = { ...c.anchor };
      this.swingPct = c.swing;
      this.emit();
    };
    copy(source);
    this.unfollow = source.subscribe(copy);
  }
}

// ---- Note divisions -------------------------------------------------------------------------------------------------

/** Rates as note divisions: plain, triplet (t) and dotted (d). */
export const RATES = [
  '1/1', '1/2', '1/2d', '1/2t', '1/4', '1/4d', '1/4t', '1/8', '1/8d', '1/8t', '1/16', '1/16d', '1/16t', '1/32', '1/32d', '1/32t',
] as const;
export type Rate = (typeof RATES)[number];

/** Length of one step at `rate`, in beats (a beat is a quarter note). */
export function rateBeats(rate: Rate | string): number {
  const m = /^1\/(1|2|4|8|16|32)([td]?)$/.exec(rate);
  if (!m) throw new Error(`clock: unknown rate ${rate}`);
  const base = 4 / Number(m[1]);
  return m[2] === 't' ? (base * 2) / 3 : m[2] === 'd' ? base * 1.5 : base;
}

/**
 * Beat offset of step `i` on a grid of `stepBeats` with swing `pct`: even steps on the grid, odd steps pushed later
 * inside their pair (50 % = straight). Worked out from `i` directly, never accumulated.
 */
export function swungBeat(i: number, stepBeats: number, pct: number): number {
  const pair = Math.floor(i / 2);
  const odd = i - pair * 2;
  return pair * 2 * stepBeats + (odd ? 2 * stepBeats * (clampSwing(pct) / 100) : 0);
}
