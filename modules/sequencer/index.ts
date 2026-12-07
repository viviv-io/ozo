// ozo's shared arpeggiator and step sequencer (code name ozo). Plain function calls and JSON state, no React and no
// Web Audio in the core, so Generate's voices layer, the broadcast stream commands and tests all drive it the same way.
//
//   const seq = createSequencer({ target: engineTarget(engine), now: () => engine.context!.currentTime });
//   seq.arp.press(60); seq.arp.press(64); seq.start();
//
// See README.md for the whole API.

import { Arp, type ArpSettings } from './arp';
import { type Clock, InternalClock } from './clock';
import { type NoteEvent, type NoteTarget, Scheduler, type Timer } from './scheduler';
import { type Pattern, type PatternInput, type StepEvent, Steps } from './steps';

export * from './arp';
export * from './clock';
export * from './scheduler';
export * from './steps';
export { hash32, unit } from './rng';

export interface SequencerOptions {
  /** Default target for the arp and every lane without its own. */
  target: NoteTarget;
  /** Named targets: lanes and the arp pick one with `target: '<name>'`. */
  targets?: Record<string, NoteTarget>;
  /** Time in seconds on the same base as the targets (an AudioContext's currentTime). Default: performance.now(). */
  now?: () => number;
  /** Starting clock. Default: an InternalClock at `bpm`. */
  clock?: Clock;
  bpm?: number;
  timer?: Timer;
  tickMs?: number;
  /** Lookahead window, seconds. */
  window?: number;
  arp?: Partial<ArpSettings>;
  pattern?: PatternInput;
}

export interface StartOptions {
  /** Seconds from now before the first step (internal clock only). Default 0.05. */
  lead?: number;
  /** Following another clock: start on the next multiple of this many beats (4 = next bar). Default: next step. */
  quantize?: number;
}

export interface SequencerState {
  bpm: number;
  swing: number;
  arp: ArpSettings;
  pattern: Pattern;
}

export type SequencerEvent =
  | { type: 'note'; source: string; event: NoteEvent }
  | { type: 'step'; step: StepEvent }
  | { type: 'start'; at: number }
  | { type: 'stop'; at: number }
  | { type: 'tempo'; bpm: number; at: number };

export interface Sequencer {
  readonly arp: Arp;
  readonly steps: Steps;
  readonly scheduler: Scheduler;
  /** The clock in use: the internal one, or the one being followed. */
  readonly clock: Clock;
  readonly running: boolean;
  start(opts?: StartOptions): void;
  stop(): void;
  /** Tempo change, effective after the notes already sent (so none of them move). Internal clock only. */
  setTempo(bpm: number): void;
  setSwing(pct: number): void;
  /** Follow another clock (Generate's engine, a Live link ExternalClock), or null to go back to the internal clock. */
  follow(clock: Clock | null): void;
  /** Every sounding note off, and each target's allOff. */
  panic(): void;
  on(fn: (e: SequencerEvent) => void): () => void;
  state(): SequencerState;
  load(state: Partial<Omit<SequencerState, 'pattern'>> & { pattern?: PatternInput }): void;
  /** One scheduling pass (the timer does this; call it yourself with a manual timer). */
  tick(): void;
}

const defaultNow = (): number => performance.now() / 1000;

export function createSequencer(o: SequencerOptions): Sequencer {
  const now = o.now ?? defaultNow;
  const internal = o.clock instanceof InternalClock ? o.clock : new InternalClock(o.bpm ?? o.clock?.bpm ?? 120, now());
  let clock: Clock = o.clock ?? internal;
  const listeners = new Set<(e: SequencerEvent) => void>();
  const emit = (e: SequencerEvent): void => { for (const fn of listeners) fn(e); };

  const scheduler = new Scheduler({
    now, clock, target: o.target, targets: o.targets, timer: o.timer, tickMs: o.tickMs, window: o.window,
  });
  scheduler.onNote((e) => {
    const { source, ...event } = e;
    emit({ type: 'note', source, event });
  });

  const arp = new Arp(o.arp);
  arp.flush = () => scheduler.release(arp.id);
  arp.clockRef = () => clock;
  scheduler.add(arp);

  const steps = new Steps(o.pattern);
  steps.attach({
    add: (s) => scheduler.add(s),
    remove: (id) => scheduler.remove(id),
    release: (id) => scheduler.release(id),
    clock: () => clock,
    onStep: (step) => emit({ type: 'step', step }),
  });

  const seq: Sequencer = {
    arp,
    steps,
    scheduler,
    get clock() { return clock; },
    get running() { return scheduler.running; },

    start(opts = {}) {
      if (scheduler.running) return;
      const t = now();
      if (clock === internal) {
        const at = t + (opts.lead ?? 0.05);
        internal.setBeat(0, at);
        scheduler.start(0);
        emit({ type: 'start', at });
      } else {
        const beat = clock.beatAt(t);
        const q = opts.quantize;
        const from = q && q > 0 ? Math.ceil(beat / q - 1e-9) * q : beat;
        scheduler.start(from);
        emit({ type: 'start', at: clock.timeAt(from) });
      }
    },

    stop() {
      if (!scheduler.running) return;
      scheduler.stop();
      emit({ type: 'stop', at: now() });
    },

    setTempo(bpm) {
      const at = scheduler.running ? scheduler.horizon : now();
      internal.setTempo(bpm, at);
      if (clock === internal) emit({ type: 'tempo', bpm: internal.bpm, at });
    },

    setSwing(pct) {
      internal.setSwing(pct);
    },

    follow(next) {
      if (next === clock || (next === null && clock === internal)) return;
      const at = scheduler.running ? scheduler.horizon : now();
      if (next === null) {
        // Back to the internal clock, carrying on from where the followed clock was: no jump.
        internal.setBeat(clock.beatAt(at), at, clock.bpm);
        internal.setSwing(clock.swing);
        clock = internal;
      } else {
        clock = next;
      }
      scheduler.clock = clock;
      emit({ type: 'tempo', bpm: clock.bpm, at });
    },

    panic() {
      arp.clear();
      scheduler.panic();
    },

    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    state() {
      return { bpm: internal.bpm, swing: internal.swing, arp: { ...arp.settings, ratchets: arp.settings.ratchets?.slice() ?? null }, pattern: steps.toJSON() };
    },

    load(s) {
      if (s.bpm !== undefined) seq.setTempo(s.bpm);
      if (s.swing !== undefined) internal.setSwing(s.swing);
      if (s.arp) arp.set(s.arp);
      if (s.pattern) steps.load(s.pattern);
    },

    tick() { scheduler.tick(); },
  };
  return seq;
}

