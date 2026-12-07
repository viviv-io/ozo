// Lookahead scheduler: every tick (25 ms by default) it asks each source for the notes that start in the next window
// (120 ms), and hands them to their targets with exact times. Pure TypeScript: time and the timer are injected, so tests
// run ten minutes of music in a few milliseconds.
//
// No hanging notes: the scheduler keeps a ledger of every note it switched on. Note-offs are held in the ledger and sent
// only once they fall inside the window, so a retrigger, a stop or a pattern change can still move them. stop(),
// release(source) and panic() send a note-off for everything still in the ledger. Sources only ever move forward
// through their steps, so no step is scheduled twice.

import type { Clock } from './clock';

/** Where notes go: a synth engine (wrap it with `engineTarget`), a MIDI out, a test recorder. Times in seconds. */
export interface NoteTarget {
  noteOn(note: number, velocity: number, at: number, info?: NoteInfo): void;
  noteOff(note: number, at: number): void;
  /** Optional hard stop of everything, for panic(). */
  allOff?(): void;
}

export interface NoteInfo {
  /** This note glides from the previous one (the previous note is still on when this starts). */
  slide?: boolean;
}

export interface NoteEvent {
  note: number;
  /** 0..1 */
  velocity: number;
  /** Note-on time, seconds. */
  at: number;
  /** Note-off time, seconds (after `at`). */
  off: number;
  slide?: boolean;
  /** Target name (a lane's engine or channel); the default target when absent or unknown. */
  target?: string;
}

/** What a source pulls from: the window to fill and the clock to place steps with. */
export interface PullWindow {
  /** Current time. Steps that would start before this are late and dropped, never played twice. */
  now: number;
  /** Fill steps starting before this time. */
  until: number;
  clock: Clock;
}

/** Something that makes notes: the arp, a step lane. It keeps its own place and only moves forward. */
export interface Source {
  readonly id: string;
  /** Notes starting in [now, until). Also a chance to emit step events for a playhead. */
  pull(w: PullWindow): NoteEvent[];
  /** The transport starts: the first step goes at or after `beat`. */
  reset(beat: number): void;
}

export interface TimeSource {
  now(): number;
}

/** Calls `fn` every `ms`. setInterval in a browser; a manual timer in tests. */
export interface Timer {
  start(fn: () => void, ms: number): void;
  stop(): void;
}

export const intervalTimer = (): Timer => {
  let id: ReturnType<typeof setInterval> | null = null;
  return {
    start(fn, ms) {
      if (id !== null) clearInterval(id);
      id = setInterval(fn, ms);
    },
    stop() {
      if (id !== null) clearInterval(id);
      id = null;
    },
  };
};

/** A timer that never fires on its own: call `scheduler.tick()` yourself (tests, offline renders). */
export const manualTimer = (): Timer => ({ start() {}, stop() {} });

/** A note that has been switched on. Kept until it has ended, so later notes can avoid it. */
export interface Sounding {
  source: string;
  target: string;
  note: number;
  at: number;
  off: number;
  /** Its note-off has been handed to the target. */
  offSent: boolean;
}

export interface SchedulerOptions {
  now: () => number;
  clock: Clock;
  target: NoteTarget;
  targets?: Record<string, NoteTarget>;
  timer?: Timer;
  /** Tick period, ms. Default 25. */
  tickMs?: number;
  /** Lookahead window, seconds. Default 0.12. */
  window?: number;
}

/** Smallest gap kept between a forced note-off and its note-on, so an engine never sees the off first. */
export const MIN_GAP = 0.001;
const EPS = 1e-9;
const DEFAULT = '';

export class Scheduler {
  readonly tickMs: number;
  readonly window: number;
  clock: Clock;
  private now: () => number;
  private timer: Timer;
  private target: NoteTarget;
  private targets: Record<string, NoteTarget>;
  private sources = new Map<string, Source>();
  private ledger: Sounding[] = [];
  private isRunning = false;
  /** Everything before this time has been handed to the targets. */
  private horizonTime = -Infinity;
  private listeners = new Set<(e: NoteEvent & { source: string }) => void>();

  constructor(o: SchedulerOptions) {
    this.now = o.now;
    this.clock = o.clock;
    this.target = o.target;
    this.targets = { ...(o.targets ?? {}) };
    this.timer = o.timer ?? intervalTimer();
    this.tickMs = o.tickMs ?? 25;
    this.window = o.window ?? 0.12;
  }

  get running(): boolean { return this.isRunning; }
  /** The time up to which notes have been sent. A tempo change takes effect here so nothing sent moves. */
  get horizon(): number { return Math.max(this.horizonTime, this.now()); }
  /** Notes switched on whose note-off has not been sent yet. */
  get sounding(): readonly Sounding[] { return this.ledger.filter((s) => !s.offSent); }

  setTarget(name: string, target: NoteTarget | null): void {
    if (target) this.targets[name] = target;
    else {
      this.flush((s) => s.target === name, this.now());
      delete this.targets[name];
    }
  }

  add(source: Source): void {
    this.sources.set(source.id, source);
    if (this.isRunning) source.reset(this.clock.beatAt(this.horizon));
  }

  /** Take a source out and switch off its notes. */
  remove(id: string): void {
    this.release(id);
    this.sources.delete(id);
  }

  has(id: string): boolean { return this.sources.has(id); }

  /** Listen to every note as it is scheduled (for playheads and meters). */
  onNote(fn: (e: NoteEvent & { source: string }) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start(beat?: number): void {
    if (this.isRunning) return;
    this.isRunning = true;
    const now = this.now();
    this.horizonTime = now;
    const from = beat ?? this.clock.beatAt(now);
    for (const s of this.sources.values()) s.reset(from);
    this.tick();
    this.timer.start(() => this.tick(), this.tickMs);
  }

  stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    this.timer.stop();
    this.flush(() => true, this.now());
  }

  /** Switch off every note a source (or all sources) still has on, now. Used on pattern change, transpose, latch off. */
  release(sourceId?: string): void {
    this.flush((s) => sourceId === undefined || s.source === sourceId, this.now());
  }

  /** Everything off at once: the ledger, then each target's allOff. */
  panic(): void {
    this.flush(() => true, this.now());
    for (const t of [this.target, ...Object.values(this.targets)]) t.allOff?.();
  }

  /** One scheduling pass. The timer calls it; tests call it directly after moving time. */
  tick(): void {
    const now = this.now();
    const until = now + this.window;
    const out: { kind: 'on' | 'off'; t: number; run: () => void }[] = [];

    if (this.isRunning) {
      for (const src of this.sources.values()) {
        const events = src.pull({ now, until, clock: this.clock });
        for (const e of events) this.place(src.id, e, out);
      }
    }
    // Send the note-offs that now fall inside the window; forget notes that have ended.
    for (const s of this.ledger) {
      if (s.offSent || s.off >= until) continue;
      s.offSent = true;
      const off = s.off;
      out.push({ kind: 'off', t: off, run: () => this.targetOf(s.target).noteOff(s.note, off) });
    }
    this.ledger = this.ledger.filter((s) => !(s.offSent && s.off < now));
    // In time order; at the same time, offs go before ons so a retrigger is never cut by its own previous note.
    out.sort((a, b) => a.t - b.t || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
    for (const o of out) o.run();
    if (this.isRunning) this.horizonTime = Math.max(this.horizonTime, until);
  }

  private targetOf(name: string): NoteTarget {
    return (name && this.targets[name]) || this.target;
  }

  /**
   * Put one note into the ledger, resolving overlaps with the same note on the same target (two sources, a retrigger,
   * a tie), so one note number never sounds twice at once on a target and every note-on keeps its own note-off.
   */
  private place(source: string, e: NoteEvent, out: { kind: 'on' | 'off'; t: number; run: () => void }[]): void {
    const target = e.target && this.targets[e.target] ? e.target : DEFAULT;
    const same = this.ledger.filter((s) => s.target === target && s.note === e.note);
    let at = e.at;
    let off = e.off;
    // A note whose note-off is already on its way: start after it, or it would cut this one.
    for (const s of same) if (s.offSent && s.at <= at + EPS && s.off > at + EPS) at = s.off;
    // Already a note-on at that moment (two sources on one note): one is enough.
    if (same.some((s) => Math.abs(s.at - at) < EPS)) return;
    const later = same.filter((s) => s.at > at).sort((a, b) => a.at - b.at)[0];
    if (later) off = Math.min(off, later.at);
    const cur = same.filter((s) => !s.offSent && s.at < at && s.off > at - EPS).sort((a, b) => b.at - a.at)[0];
    if (cur) {
      if (e.slide) {
        // A slide onto the same note is a tie: hold the note on, no retrigger.
        cur.off = Math.max(cur.off, off);
        return;
      }
      // The same note again before the last one ended: end the old one exactly where the new one starts.
      cur.off = at;
    }
    if (!(off > at + EPS)) return;
    this.ledger.push({ source, target, note: e.note, at, off, offSent: false });
    const t = this.targetOf(target);
    const ev = { ...e, at, off };
    out.push({ kind: 'on', t: at, run: () => t.noteOn(e.note, e.velocity, at, e.slide ? { slide: true } : undefined) });
    for (const fn of this.listeners) fn({ ...ev, source });
  }

  /** Send note-offs now for the ledger entries that match (never before their note-on). */
  private flush(match: (s: Sounding) => boolean, now: number): void {
    for (const s of this.ledger) {
      if (s.offSent || !match(s)) continue;
      s.off = Math.max(now, s.at + MIN_GAP);
      s.offSent = true;
      this.targetOf(s.target).noteOff(s.note, s.off);
    }
  }
}

// ---- Engine adapter -------------------------------------------------------------------------------------------------

/** The parts of a SynthEngine the adapter needs (see modules/synths/engine/types.ts). */
export interface EngineLike {
  noteOn(note: number, velocity?: number, at?: number): void;
  noteOff(note: number, at?: number): void;
  allOff(): void;
  readonly context?: { readonly currentTime: number } | null;
}

export interface EngineTargetOptions {
  /** Does the engine honour `at`? Default: yes when it exposes `context`. */
  timed?: boolean;
  /** Clock for the timer fallback. Default: the engine's context time. */
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
}

/**
 * Wrap a SynthEngine as a NoteTarget. Engines that honour `at` get the exact time; engines that don't get each note
 * on a timer at the right moment instead (less tight, still in time), and allOff cancels pending timers.
 */
export function engineTarget(engine: EngineLike, opts: EngineTargetOptions = {}): NoteTarget {
  const timed = opts.timed ?? engine.context !== undefined;
  if (timed) {
    return {
      noteOn: (note, vel, at) => engine.noteOn(note, vel, at),
      noteOff: (note, at) => engine.noteOff(note, at),
      allOff: () => engine.allOff(),
    };
  }
  const now = opts.now ?? (() => engine.context?.currentTime ?? performance.now() / 1000);
  const set = opts.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clear = opts.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const pending = new Set<unknown>();
  const later = (at: number, fn: () => void): void => {
    const ms = (at - now()) * 1000;
    if (ms <= 1) { fn(); return; }
    const id = set(() => { pending.delete(id); fn(); }, ms);
    pending.add(id);
  };
  return {
    noteOn: (note, vel, at) => later(at, () => engine.noteOn(note, vel)),
    noteOff: (note, at) => later(at, () => engine.noteOff(note)),
    allOff: () => {
      for (const id of pending) clear(id);
      pending.clear();
      engine.allOff();
    },
  };
}
