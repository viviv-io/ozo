// Playable: what lets a hand (the ozo logo's powers) mess with whatever is playing, gently. Two parts:
//  - TapeDeck, a native-node insert ({ input, output }) for an engine's output: a Doppler delay line (moving the read
//    point bends the tape speed: scratch, spin-back, tape stop, warp), a lowpass and highpass (sweeps, accents,
//    risers) and a gate (stutter edges). Idle it is transparent: dry at unity, wet silent, filters wide open.
//    Every change ramps (never a jump on an audible path) and every action ends back at idle.
//  - the registry: the engine playing now registers itself (its deck, tempo, bar grid and musical extras such as a
//    modom mood visit), and the logo acts on whatever is registered and playing.
// No router import, so it never makes an AudioContext. Registered as the 'playable' insert for the Console's slots.
import { registerInsert, type LiveInsert } from './inserts';
import { setTempoSource } from './level';

// ---------- automation with a mirror ----------

/** Crossfade between the dry path and the delay line (seconds). Over 10.4 ms, so a 0..1 swap stays under MAX_STEP. */
export const XF = 0.03;
/** A gate edge (seconds): the shortest full swing that stays under the bus's MAX_STEP at 48 kHz. */
export const EDGE = 0.011;
/** The delay line's resting read point (seconds behind live) while the wet path is in. */
export const BASE = 0.04;
/** The longest look-back the line keeps. */
export const MAX_DELAY = 3.5;
/** Tape speed limits for scratching (1 = normal, negative = backwards). */
export const RATE_MIN = -3;
export const RATE_MAX = 2.5;
export const LP_OPEN = 20000;
export const HP_OPEN = 10;

interface Pt { at: number; v: number; ramp: boolean }
type Param = Pick<AudioParam, 'setValueAtTime' | 'linearRampToValueAtTime' | 'cancelScheduledValues'> & { value: number };

/** One AudioParam plus a mirror of what is scheduled, so an interruption can hold the exact value it had. */
export class Lane {
  private pts: Pt[];
  constructor(readonly p: Param, v0: number) { p.value = v0; this.pts = [{ at: 0, v: v0, ramp: false }]; }
  valueAt(t: number): number {
    const pts = this.pts;
    let j = 0;
    while (j + 1 < pts.length && pts[j + 1]!.at <= t) j++;
    const a = pts[j]!, b = pts[j + 1];
    if (b && b.ramp && b.at > a.at) return a.v + (b.v - a.v) * ((t - a.at) / (b.at - a.at));
    return a.v;
  }
  /** Drop what is scheduled from t on and stay at the value it had then. */
  hold(t: number): number {
    const v = this.valueAt(t);
    // cancelScheduledValues drops a ramp that ends after t, which would leave the value back at the ramp's start
    // (a jump); a ramp to v at t redraws the same line up to t, so the value stays exactly on course.
    this.p.cancelScheduledValues(t);
    this.p.linearRampToValueAtTime(v, t);
    while (this.pts.length > 1 && this.pts[this.pts.length - 1]!.at >= t) this.pts.pop();
    this.pts.push({ at: t, v, ramp: true });
    // keep the mirror short: what is long past no longer matters
    if (this.pts.length > 256) this.pts.splice(0, this.pts.length - 128);
    return v;
  }
  set(v: number, at: number) { this.p.setValueAtTime(v, at); this.pts.push({ at, v, ramp: false }); }
  ramp(v: number, at: number) { this.p.linearRampToValueAtTime(v, at); this.pts.push({ at, v, ramp: true }); }
  /** The last scheduled time (when this lane goes still). */
  get end(): number { return this.pts[this.pts.length - 1]!.at; }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Frequency along a log sweep, t in 0..1. Pure. */
export const logSweep = (from: number, to: number, t: number) => from * (to / from) ** clamp(t, 0, 1);

// ---------- the deck ----------

type Ctx = Pick<BaseAudioContext, 'currentTime' | 'createGain' | 'createDelay' | 'createBiquadFilter'>;

export type DeckState = 'idle' | 'scratch' | 'stopped' | 'busy';

export class TapeDeck implements LiveInsert {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly lanes: { dry: Lane; wet: Lane; delay: Lane; lp: Lane; hp: Lane; gate: Lane };
  readonly latency = 0;
  state: DeckState = 'idle';
  /** When the last scheduled action is over (back at idle). */
  busyUntil = 0;
  private riserFrom = 0;

  constructor(private ctx: Ctx) {
    const c = ctx as BaseAudioContext;
    this.input = c.createGain();
    const dry = c.createGain(), wet = c.createGain(), sum = c.createGain(), gate = c.createGain();
    const delay = c.createDelay(MAX_DELAY + 0.5);
    const lp = c.createBiquadFilter(), hp = c.createBiquadFilter();
    lp.type = 'lowpass'; hp.type = 'highpass';
    lp.Q.value = 0.9; hp.Q.value = 0.9;
    this.output = c.createGain();
    this.input.connect(dry).connect(sum);
    this.input.connect(delay).connect(wet).connect(sum);
    sum.connect(lp).connect(hp).connect(gate).connect(this.output);
    this.lanes = {
      dry: new Lane(dry.gain, 1), wet: new Lane(wet.gain, 0), delay: new Lane(delay.delayTime, BASE),
      lp: new Lane(lp.frequency, LP_OPEN), hp: new Lane(hp.frequency, HP_OPEN), gate: new Lane(gate.gain, 1),
    };
  }

  get now(): number { return this.ctx.currentTime; }
  /** Free for a new one-shot power (scratching, a freeze or a charge hold it until they let go). */
  get free(): boolean { return this.state === 'idle' || (this.state === 'busy' && this.now >= this.busyUntil); }
  private holdAll(t: number) { for (const l of Object.values(this.lanes)) l.hold(t); }

  /** Bring the delay line in (from dry), finishing by `by`. The line starts at BASE if it was silent. */
  private engage(t: number, by = t + XF) {
    const L = this.lanes;
    if (L.wet.valueAt(t) < 1e-3) L.delay.set(BASE, t);
    L.wet.ramp(1, Math.max(by, t + XF));
    L.dry.ramp(0, Math.max(by, t + XF));
  }

  /** Back to idle from `t`: crossfade to dry, reset the line once it is silent, filters open, gate up. */
  private settle(t: number, fade = 0.06, filters = 0.25): number {
    const L = this.lanes;
    const f = Math.max(fade, XF);
    L.wet.hold(t); L.dry.hold(t); L.gate.hold(t);
    L.wet.ramp(0, t + f); L.dry.ramp(1, t + f);
    L.delay.hold(t + f + 0.005); L.delay.set(BASE, t + f + 0.006);
    if (L.gate.valueAt(t) < 1) L.gate.ramp(1, t + Math.max(EDGE, f));
    L.lp.hold(t); L.lp.ramp(LP_OPEN, t + filters);
    L.hp.hold(t); L.hp.ramp(HP_OPEN, t + filters);
    this.busyUntil = t + Math.max(f, filters);
    return this.busyUntil;
  }

  // ----- powers -----

  /** Scratch: tape speed `rate` (1 normal, 0 held, negative backwards) for the next `dt` seconds. Call on every move. */
  scratch(rate: number, dt = 1 / 60): void {
    const t = this.now, L = this.lanes;
    if (this.state !== 'scratch') { this.holdAll(t); this.engage(t, t + XF); this.state = 'scratch'; }
    else L.delay.hold(t);
    const d = L.delay.valueAt(t);
    const r = clamp(rate, RATE_MIN, RATE_MAX);
    const next = clamp(d + (1 - r) * dt, 0.005, MAX_DELAY);
    L.delay.ramp(next, t + dt);
  }
  /** Let go of a scratch: the tape springs back to live. */
  scratchEnd(): void { if (this.state === 'scratch') { this.state = 'busy'; this.settle(this.now + 0.005, 0.08, 0.1); } }

  /** Freeze: tape stop over `seconds` (speed falls to nothing, the top closes, the sound dies), then held silent. */
  tapeStop(seconds = 0.9): void {
    const t = this.now, L = this.lanes, T = Math.max(0.2, seconds);
    this.holdAll(t);
    this.engage(t, t + XF);
    const n = 16;
    for (let i = 1; i <= n; i++) { const u = (i / n) * T; L.delay.ramp(L.delay.valueAt(t) + (u * u) / (2 * T), t + u); }
    L.wet.ramp(1, t + T * 0.6); L.wet.ramp(0, t + T);
    L.lp.ramp(LP_OPEN, t + T * 0.2); L.lp.ramp(380, t + T);
    this.state = 'stopped';
    this.busyUntil = Infinity;
  }
  /** Out of a freeze: the sound comes back up (the top opening as it spins up). */
  spinUp(seconds = 0.35): void {
    const t = this.now, L = this.lanes;
    this.holdAll(t);
    L.wet.ramp(0, t + XF); L.delay.set(BASE, t + XF + 0.005);
    L.dry.ramp(1, t + Math.max(XF, seconds));
    L.lp.ramp(LP_OPEN, t + Math.max(XF, seconds) + 0.15);
    L.hp.ramp(HP_OPEN, t + 0.1);
    if (L.gate.valueAt(t) < 1) L.gate.ramp(1, t + EDGE);
    this.state = 'idle';
    this.busyUntil = t + seconds + 0.15;
  }

  /** Rewind: a spin-back (the tape runs backwards fast and fades), then back in on `backAt` (a beat line). */
  spinBack(backAt?: number, seconds = 0.6): void {
    const t = this.now, L = this.lanes, T = Math.max(0.3, seconds);
    this.holdAll(t);
    this.engage(t, t + XF);
    const top = 2.5; // backwards speed at full throw
    const n = 12, accel = 0.15;
    let d = L.delay.valueAt(t), prev = 0;
    for (let i = 1; i <= n; i++) {
      const u = (i / n) * T;
      const rate = (x: number) => (x < accel ? 1 - (1 + top) * (x / accel) : -top);
      // integrate (1 - rate) over the step (midpoint)
      d = Math.min(MAX_DELAY, d + (1 - rate((u + prev) / 2)) * (u - prev));
      L.delay.ramp(d, t + u);
      prev = u;
    }
    L.wet.ramp(1, t + T - 0.2); L.wet.ramp(0, t + T);
    L.lp.ramp(LP_OPEN, t + T * 0.3); L.lp.ramp(1500, t + T);
    const back = Math.max(t + T + 0.01, backAt ?? 0);
    L.delay.set(BASE, t + T + 0.005);
    L.dry.hold(back); L.dry.ramp(1, back + 0.02);
    L.lp.set(1500, back); L.lp.ramp(LP_OPEN, back + 0.12);
    this.state = 'busy';
    this.busyUntil = back + 0.12;
  }

  /** Warp: the tape sags then rushes (a pitch swoop down and up) over `seconds`, ending exactly in time. */
  warp(seconds = 1, depth = 0.28): void {
    const t = this.now, L = this.lanes, D = Math.max(0.3, seconds), k = clamp(depth, 0, 0.5);
    this.holdAll(t);
    this.engage(t, t + XF);
    const start = t + XF, n = 24;
    // rate(u) = 1 - k sin(2πu/D): the read point drifts back then catches up, net zero
    for (let i = 1; i <= n; i++) {
      const u = (i / n) * D;
      L.delay.ramp(BASE + ((k * D) / (2 * Math.PI)) * (1 - Math.cos((2 * Math.PI * u) / D)), start + u);
    }
    this.state = 'busy';
    this.settle(start + D + 0.005, XF, 0.05);
  }

  /** Spark: a stutter accent from `at` (a grid line): the slice repeats `repeats` times under a lowpass dip. */
  spark(at: number, slice = 0.12, repeats = 3): void {
    const t = this.now, L = this.lanes;
    const s = clamp(slice, EDGE * 4, 0.5), a = Math.max(at, t + XF + 0.002);
    this.holdAll(t);
    this.engage(t, a); // from idle: the line sits on BASE, so slice k reads BASE + k·s behind
    for (let k = 1; k <= repeats; k++) {
      const b = a + k * s;
      L.gate.ramp(1, b - EDGE); L.gate.ramp(0, b);
      L.delay.set(BASE + k * s, b);
      L.gate.ramp(1, b + EDGE);
    }
    const end = a + (repeats + 1) * s;
    L.lp.ramp(LP_OPEN, a); L.lp.ramp(900, a + s * 1.2); L.lp.ramp(LP_OPEN, end);
    this.state = 'busy';
    // the last repeat fades to dry right at its end
    L.gate.ramp(1, end - XF);
    this.settle(end - XF, XF, 0.05);
  }

  /** Charge: a riser while held (highpass climbing, a touch of resonance), up to `maxSeconds`. */
  charge(maxSeconds = 4): void {
    const t = this.now, L = this.lanes;
    this.holdAll(t);
    const from = Math.max(HP_OPEN, L.hp.valueAt(t));
    this.riserFrom = t;
    const n = 10;
    for (let i = 1; i <= n; i++) L.hp.ramp(logSweep(Math.max(from, 30), 2400, i / n), t + (i / n) * maxSeconds);
    this.state = 'busy';
    this.busyUntil = Infinity;
  }
  /** How long the charge has run (0 when not charging). */
  charged(): number { return this.busyUntil === Infinity && this.state === 'busy' ? this.now - this.riserFrom : 0; }
  /** Let go of a charge: a short breath, then it drops on `at` (a beat line). */
  drop(at?: number): void {
    const t = this.now, L = this.lanes;
    const a = Math.max(at ?? 0, t + 0.06);
    const breath = Math.min(0.12, a - t - EDGE);
    L.hp.hold(t); L.gate.hold(t);
    if (breath > EDGE) { L.gate.ramp(1, a - breath); L.gate.ramp(0.05, a - breath + EDGE); L.gate.ramp(0.05, a - EDGE); }
    L.gate.ramp(1, a);
    L.hp.ramp(L.hp.valueAt(t), a - 0.001); L.hp.ramp(HP_OPEN, a + 0.05);
    this.state = 'idle';
    this.busyUntil = a + 0.05;
  }

  /** Sweep: -1 (lowpass down) .. 0 (open) .. 1 (highpass up). Call as the wheel turns, and 0 when it stops. */
  sweep(amount: number, glide = 0.08): void {
    const t = this.now, L = this.lanes, a = clamp(amount, -1, 1);
    L.lp.hold(t); L.hp.hold(t);
    L.lp.ramp(a < 0 ? logSweep(LP_OPEN, 280, -a) : LP_OPEN, t + glide);
    L.hp.ramp(a > 0 ? logSweep(HP_OPEN * 3, 1800, a) : HP_OPEN, t + glide);
  }

  /** Everything back to idle now (safety: a page leaving, the engine stopping). */
  reset(): void { this.state = 'idle'; this.holdAll(this.now); this.settle(this.now, XF, 0.05); }

  dispose(): void { try { this.input.disconnect(); this.output.disconnect(); } catch { /* gone */ } }
}

/** Put a deck after an engine's own insert (or alone): { input, output } for an engine's insert hook. */
export function withDeck(stage: { input: AudioNode; output: AudioNode } | null, deck: TapeDeck): { input: AudioNode; output: AudioNode } {
  if (!stage) return { input: deck.input, output: deck.output };
  stage.output.connect(deck.input);
  return { input: stage.input, output: deck.output };
}

// ---------- the registry ----------

export interface Grid {
  /** Seconds per beat. */
  secPerBeat: number;
  /** The next grid line at or after `t` (context time), every `beats` beats (0.25 = a sixteenth). */
  next(t: number, beats: number): number;
}

export interface PlayableEngine {
  id: string;
  label: string;
  deck: TapeDeck | null;
  playing(): boolean;
  tempo?(): number | null;
  grid?(): Grid | null;
  /** Summon: a visit to another mood (comes back on its own). Returns what it said, or null if it can't. */
  summon?(): string | null;
  /** Called when the overload power fires (a big, temporary swing), and when it settles. */
  overload?(on: boolean): void;
}

const G = globalThis as unknown as { __ozoPlayables?: { list: PlayableEngine[]; subs: Set<() => void> } };
const reg = (G.__ozoPlayables ??= { list: [], subs: new Set() });

/** An engine offers itself to be played with. Returns the unregister. Newest first. */
export function registerPlayable(e: PlayableEngine): () => void {
  reg.list = [e, ...reg.list.filter((x) => x.id !== e.id)];
  reg.subs.forEach((f) => f());
  return () => { reg.list = reg.list.filter((x) => x !== e); e.deck?.reset(); reg.subs.forEach((f) => f()); };
}
/** The engine playing now (newest registered that is playing), or null: then the logo only reacts visually. */
export function nowPlayable(): PlayableEngine | null {
  for (const e of reg.list) { try { if (e.playing()) return e; } catch { /* skip */ } }
  return null;
}
export function subscribePlayables(f: () => void): () => void { reg.subs.add(f); return () => { reg.subs.delete(f); }; }

setTempoSource(() => nowPlayable()?.tempo?.() ?? null);

/** A beat grid from a bar's start time and length (Generate's MelodicBar). Pure. */
export function barGrid(barTime: number, barSeconds: number, beatsPerBar = 4): Grid {
  const spb = barSeconds / beatsPerBar;
  return {
    secPerBeat: spb,
    next(t, beats) {
      const step = spb * beats;
      if (step <= 0) return t;
      const k = Math.ceil((t - barTime) / step - 1e-6);
      return barTime + k * step;
    },
  };
}

registerInsert('playable', { name: 'Playable tape (scratch, stops, stutters)', create: (ctx) => new TapeDeck(ctx) });
