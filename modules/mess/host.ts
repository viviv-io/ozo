// punup's audio-thread side as a plain class: one kerek FxRack (rack.ts) driven by one nobon (fx/macro.ts), a beat
// clock, the quantiser, a schedule of presses and releases on beats, the safety stage and the message protocol. The
// worklet only wraps this, so every move is tested sample for sample in bun.
import { FxRack } from '../fx/rack';
import { Nobon } from '../fx/macro';
import { type MessClock, freeClock } from './core';
import { MOVES, NUDGE, messLookup, messMacros, messRack, moveById, transitionOf } from './rack';

/** Page -> audio thread. Beats are on the host clock. */
export type MessMessage =
  /** Tempo, whether the transport runs, and a beat anchor (`beat` at audio frame `frame`; omit both to keep the phase). */
  | { t: 'clock'; bpm: number; running: boolean; beat?: number; frame?: number }
  /** Quantise grid in beats while the transport runs: 0 free, 1 the next beat, 4 the next bar. */
  | { t: 'quantize'; beats: number }
  /** Punch in. `v` (0..1) is how far (the XY pad); `now` skips the quantiser (a pad already on the grid, a replay). */
  | { t: 'press'; move: string; v?: number; at?: number }
  | { t: 'release'; move: string; at?: number }
  /** A held move's amount from the XY pad, at once. */
  | { t: 'amount'; move: string; v: number }
  | { t: 'param'; slot: string; id: string; v: number }
  /** Ride a macro by hand (the transition knob, the speed nudge). */
  | { t: 'macro'; id: string; v: number }
  | { t: 'launch'; transition: string; bars?: number; at?: number }
  /** Back to dry: every move, transition and tail out within 50 ms. */
  | { t: 'dry' }
  | { t: 'ceiling'; db: number };

/** Audio thread -> page. */
export type MessReply =
  | { t: 'values'; beat: number; running: boolean; values: Record<string, number>; peak: number; nan: number; clips: number }
  | { t: 'engaged'; move: string; beat: number }
  | { t: 'released'; move: string; beat: number }
  | { t: 'launched'; transition: string; start: number; end: number }
  | { t: 'error'; message: string };

const TICK = 32;
/** A press this close after a grid line still counts as on it (a late finger), in beats. */
export const FORGIVE = 1 / 16;
/** Releases land on the next 1/16 while the transport runs. */
export const RELEASE_GRID = 0.25;
/** How long nobon glides a released move back, in beats. */
export const RELEASE_BEATS = 0.125;

/** Where a press lands: now when free-running, else the next grid line (or the one just passed, within FORGIVE). */
export function engageBeat(now: number, grid: number, running: boolean): number {
  if (!running || grid <= 0) return now;
  const prev = Math.floor(now / grid + 1e-9) * grid;
  if (now - prev <= FORGIVE) return now;
  return prev + grid;
}
/** Where a release lands: now when free-running, else the next 1/16 (or now, just after one). */
export function releaseBeat(now: number, running: boolean): number { return engageBeat(now, running ? RELEASE_GRID : 0, running); }

interface Due { beat: number; seq: number; run: () => void }

export class MessHost {
  readonly rack: FxRack;
  readonly nobon: Nobon;
  readonly clock: MessClock = freeClock();
  private anchorBeat = 0;
  private anchorFrame = 0;
  private grid = 1;
  private queue: Due[] = [];
  private seq = 0;
  private held = new Set<string>();
  private sinceReport = 0;
  private killFrames = 0;
  private ceiling = 10 ** (-1 / 20);
  private peak = 0;
  nan = 0;
  clips = 0;

  constructor(readonly sampleRate: number, private readonly reply: (m: MessReply) => void = () => {}) {
    this.rack = new FxRack(sampleRate, messLookup(this.clock));
    this.rack.load(messRack());
    this.nobon = new Nobon(this.rack, messMacros());
    this.nobon.releaseBeats = RELEASE_BEATS;
  }

  beatAt(frame: number): number { return this.anchorBeat + ((frame - this.anchorFrame) / this.sampleRate) * (this.clock.bpm / 60); }
  get running(): boolean { return this.clock.running; }
  isHeld(move: string): boolean { return this.held.has(move); }

  handle(m: MessMessage, frame: number): void {
    try {
      const now = this.beatAt(frame);
      switch (m.t) {
        case 'clock': {
          const beat = m.beat ?? now;
          this.anchorFrame = m.frame ?? frame; this.anchorBeat = beat;
          this.clock.bpm = Math.min(300, Math.max(20, m.bpm || 120));
          this.clock.running = m.running;
          this.rack.setTempo(this.clock.bpm);
        this.nobon.bpm = this.clock.bpm; // nobon's beat-synced LFOs follow the transport
          break;
        }
        case 'quantize': this.grid = Math.max(0, m.beats); break;
        case 'press': {
          const mv = moveById(m.move);
          if (!mv) throw new Error(`no move ${m.move}`);
          const at = m.at ?? engageBeat(now, this.grid, this.running);
          this.at(at, () => this.engage(m.move, m.v ?? 1, at));
          break;
        }
        case 'release': {
          if (!moveById(m.move)) throw new Error(`no move ${m.move}`);
          const at = m.at ?? releaseBeat(now, this.running);
          this.at(at, () => this.disengage(m.move, at));
          break;
        }
        case 'amount': {
          const mv = moveById(m.move);
          if (mv && this.held.has(m.move)) this.nobon.hold(mv.macro.id, m.v);
          break;
        }
        case 'param': this.rack.setParam(m.slot, m.id, m.v); break;
        case 'macro': this.nobon.set(m.id, m.v); break;
        case 'launch': {
          const t = transitionOf(m.transition);
          if (!t) throw new Error(`no transition ${m.transition}`);
          const start = m.at ?? engageBeat(now, this.running ? 4 : 0, this.running);
          const r = this.nobon.launch(t, start, { bars: m.bars });
          this.reply({ t: 'launched', transition: t.id, ...r });
          break;
        }
        case 'dry': this.dry(); break;
        case 'ceiling': this.ceiling = 10 ** (Math.min(0, Math.max(-12, m.db)) / 20); this.rack.setParam('lim', 'ceiling', m.db); break;
      }
    } catch (e) {
      this.reply({ t: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  private at(beat: number, run: () => void): void {
    this.queue.push({ beat, seq: this.seq++, run });
    this.queue.sort((a, b) => a.beat - b.beat || a.seq - b.seq);
  }

  private engage(id: string, v: number, beat: number): void {
    const mv = moveById(id)!;
    for (const p of mv.press ?? []) this.rack.setParam(p.slot, p.param, p.value);
    this.held.add(id);
    if (mv.rise > 0) this.nobon.ramp(mv.macro.id, this.nobon.value(mv.macro.id), Math.min(1, Math.max(0, v)), beat, beat + mv.rise, 'exp', 'hold');
    else this.nobon.hold(mv.macro.id, v);
    this.reply({ t: 'engaged', move: id, beat });
  }

  private disengage(id: string, beat: number): void {
    const mv = moveById(id)!;
    if (!this.held.delete(id)) return;
    this.nobon.release(mv.macro.id, beat);
    if (mv.rise > 0) this.nobon.ramp(mv.macro.id, this.nobon.value(mv.macro.id), 0, beat, beat + Math.max(RELEASE_BEATS, mv.rise / 4), 'scurve');
    this.reply({ t: 'released', move: id, beat });
  }

  /** Back to dry: cancel what is queued, every macro to rest (holds, ramps, mods), tails cut. Everything smooths. */
  dry(): void {
    this.queue = [];
    this.held.clear();
    this.nobon.reset();
    this.nobon.set(NUDGE.id, NUDGE.rest ?? 0.5);
    for (const s of ['tD', 'tB', 'tM', 'tV', 'tC']) this.rack.setParam(s, 'kill', 1);
    this.killFrames = Math.round(0.08 * this.sampleRate);
  }

  /** Gates from patch cables, one per move in MOVES order (Playground ports): rising edge presses, falling releases. */
  private gateLast: boolean[] = MOVES.map(() => false);
  applyGates(values: readonly number[]): void {
    MOVES.forEach((m, i) => {
      const v = values[i];
      const on = v !== undefined && Number.isFinite(v) && v > 0.3;
      if (on === this.gateLast[i]) return;
      this.gateLast[i] = on;
      this.handle(on ? { t: 'press', move: m.id } : { t: 'release', move: m.id }, this.frameNow);
    });
  }
  private frameNow = 0;

  /** Process one block in place; `frame` is the audio frame of its first sample. */
  process(l: Float32Array, r: Float32Array, n: number, frame: number): void {
    this.frameNow = frame;
    const perFrame = this.clock.bpm / 60 / this.sampleRate;
    for (let i = 0; i < n; i += TICK) {
      const k = Math.min(TICK, n - i);
      const beat = this.beatAt(frame + i);
      // Everything due before the end of this sub-block runs now (at most 32 frames, 0.7 ms, early).
      while (this.queue.length && this.queue[0]!.beat < beat + k * perFrame) this.queue.shift()!.run();
      this.clock.beat = beat;
      this.nobon.tick(beat);
      this.rack.process(l.subarray(i, i + k), r.subarray(i, i + k), k);
    }
    if (this.killFrames > 0) {
      this.killFrames -= n;
      if (this.killFrames <= 0) for (const s of ['tD', 'tB', 'tM', 'tV', 'tC']) this.rack.setParam(s, 'kill', 0);
    }
    // Safety: never pass on a NaN, never past the ceiling (the limiter keeps it under; this only counts if it didn't).
    let bad = false;
    for (let i = 0; i < n; i++) if (!Number.isFinite(l[i]!) || !Number.isFinite(r[i]!)) { bad = true; break; }
    if (bad) { this.nan++; l.fill(0, 0, n); r.fill(0, 0, n); this.dry(); }
    const c = this.ceiling * 1.012; // the limiter's own target sits under it; 0.1 dB of room for its interpolation
    for (let i = 0; i < n; i++) {
      const a = l[i]!, b = r[i]!;
      const p = Math.max(Math.abs(a), Math.abs(b));
      if (p > this.peak) this.peak = p;
      if (p > c) { this.clips++; l[i] = Math.max(-c, Math.min(c, a)); r[i] = Math.max(-c, Math.min(c, b)); }
    }
    this.sinceReport += n;
    if (this.sinceReport >= this.sampleRate / 30) {
      this.sinceReport = 0;
      this.reply({ t: 'values', beat: this.beatAt(frame), running: this.running, values: this.nobon.values(), peak: this.peak, nan: this.nan, clips: this.clips });
      this.peak = 0;
    }
  }
}
