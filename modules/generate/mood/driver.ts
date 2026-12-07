// modom in Generate: plans moods and transitions on Generate's bar grid and plays them on the MacroStage (filter,
// space, grit, width on the bus) and on Generate's own dials (toDials). Genre switches pick their transition with
// pickTransition; the station's build, drop, breakdown and rewind are modom's command curves; nudges ("dreamier")
// step toward a mood; drift (optional) wanders slowly around the genre's home mood. Script only (runs_on: script).
import {
  MOODS, NEUTRAL, TRANSITIONS, BEATS_PER_BAR, commandTransition, lerpState, nudge as nudgeState, pickTransition, planEnd, planTransition, toDials,
  type Command, type MacroState, type Nudge, type Plan, MACROS,
} from '../../moods';
import type { MelodicBar } from '../flow/engine';
import type { Dials } from '../steer';
import data from './genreMoods.json';
import { DEZIP, MacroStage } from './stage';

export const GENRE_MOODS: Readonly<Record<string, string>> = data.genres;
export const moodForGenre = (genre: string | null): string => (genre && GENRE_MOODS[genre]) || data.default;

export interface MoodHost {
  onBar(f: (b: MelodicBar) => void): () => void;
  /** Generate's dials, keeping the genre. */
  steer(d: Partial<Dials>, seconds: number): void;
  log(kind: 'mood', time: number, data: Record<string, unknown>): void;
  /** The audio clock now (null before play). */
  now(): number | null;
}

export interface PlanHooks { onStart?: (b: MelodicBar) => void; onLand?: (b: MelodicBar) => void }
type DialMode = 'all' | 'tone' | Partial<Dials> | null;

interface Run extends PlanHooks { plan: Plan; why: string; dials: DialMode; started: boolean; landed: boolean }

export interface MoodState {
  /** The mood the macros are heading to (nearest by distance) and the genre's home mood. */
  mood: string; home: string;
  macros: MacroState; target: MacroState;
  transition: { id: string; name: string; value: number; untilBar: number } | null;
  drift: { on: boolean; everyBars: number };
  queued: number;
}

/** The nearest named mood to a set of macros. */
export function nearestMood(m: MacroState): string {
  let best = 'neutral', d = Infinity;
  for (const [id, mo] of Object.entries(MOODS)) {
    const x = MACROS.reduce((s, k) => s + (mo.targets[k] - m[k]) ** 2, 0);
    if (x < d) { d = x; best = id; }
  }
  return best;
}

const TONE = (m: MacroState): Partial<Dials> => { const d = toDials(m); return { brightness: d.brightness, density: d.density, tension: d.tension, space: d.space }; };

export class MoodDriver {
  readonly stage = new MacroStage();
  private target: MacroState = { ...NEUTRAL };
  private home = 'neutral';
  private runs: Run[] = [];
  private last: MelodicBar | null = null;
  private driftOn = false;
  private driftEvery = 16;
  /** Sections hold drift off while they play. */
  hold = false;

  constructor(private host: MoodHost, private seed: number) { host.onBar((b) => this.bar(b)); }

  // ---------- what callers use ----------

  /** A genre switch: the macros travel to the genre's home mood, carried by the transition modom picks (max 4 bars). */
  genreChange(genre: string | null): Plan {
    const id = moodForGenre(genre);
    this.home = id;
    const to = MOODS[id]!.targets;
    const tr = pickTransition(this.target, to);
    return this.schedule({ transition: tr, toMood: id, bars: Math.min(TRANSITIONS[tr]!.bars, 4), quantize: 1, why: `genre ${genre ?? 'energy dial'}`, dials: 'all' });
  }

  /** An owner command as modom's curve. `bars` overrides the command's length; `dials` what Generate's dials do. */
  command(cmd: Command, o: PlanHooks & { bars?: number; dials?: DialMode } = {}): Plan {
    const p = commandTransition(cmd, this.target, this.nextBeat());
    if (o.bars) p.endBeat = p.startBeat + Math.max(1, Math.round(o.bars)) * BEATS_PER_BAR;
    return this.add(p, `!${cmd}`, o.dials === undefined ? 'all' : o.dials, o);
  }

  /** Straight to a mood (no transition knob), over `bars`. */
  setMood(id: string, bars = 4): Plan | null {
    if (!MOODS[id]) return null;
    return this.schedule({ toMood: id, bars, quantize: 1, why: `mood ${id}`, dials: 'tone' });
  }

  /** Back to a set of macros (a section ending). now: start on the bar being played (inside a bar listener). */
  moveTo(m: MacroState, bars = 4, o: PlanHooks & { now?: boolean; dials?: DialMode; why?: string } = {}): Plan {
    return this.schedule({ to: m, bars, quantize: 1, why: o.why ?? 'return', dials: o.dials ?? null, now: o.now, ...o });
  }

  /** A viewer or owner nudge ("dreamier", "darker", ...): a quarter of the way toward that mood, over 2 bars. */
  nudge(word: Nudge, steps = 1): Plan {
    return this.schedule({ to: nudgeState(this.target, word, steps), bars: 2, quantize: 1, why: `nudge ${word}`, dials: 'tone' });
  }

  /** Slow drift between moods around the genre's home mood, one move every `everyBars` (on phrase lines). */
  setDrift(on: boolean, everyBars = 16): void { this.driftOn = on; this.driftEvery = Math.max(4, Math.round(everyBars / 4) * 4); }

  get macros(): MacroState { return { ...this.target }; }

  state(): MoodState {
    const now = this.host.now() ?? 0;
    const k = this.stage.timeline.knobsAt(now);
    const { transition, kind, ...macros } = k;
    const run = [...this.runs].reverse().find((r) => r.started && r.plan.transition);
    return {
      mood: nearestMood(this.target), home: this.home, macros, target: { ...this.target },
      transition: kind && transition > 1e-3 ? { id: kind, name: TRANSITIONS[kind]?.name ?? kind, value: transition, untilBar: run ? Math.ceil(planEnd(run.plan) / BEATS_PER_BAR) : 0 } : null,
      drift: { on: this.driftOn, everyBars: this.driftEvery }, queued: this.runs.filter((r) => !r.started).length,
    };
  }

  // ---------- inside ----------

  /** The next bar line, in beats (bar numbers are Generate's). */
  private nextBeat(): number { return this.last ? (this.last.bar + 1) * BEATS_PER_BAR : 0; }

  private schedule(o: PlanHooks & { transition?: string; toMood?: string; to?: MacroState; bars: number; quantize: number; why: string; dials: DialMode; now?: boolean }): Plan {
    const atBeat = o.now && this.last ? this.last.bar * BEATS_PER_BAR : this.nextBeat();
    const p = planTransition(this.target, { transition: o.transition ?? null, toMood: o.toMood ?? null, atBeat, bars: o.bars, quantizeBars: o.quantize });
    if (o.to) p.to = { ...o.to };
    return this.add(p, o.why, o.dials, o, o.now);
  }

  private add(p: Plan, why: string, dials: DialMode, hooks: PlanHooks, now = false): Plan {
    this.target = { ...p.to };
    const r: Run = { plan: p, why, dials, onStart: hooks.onStart, onLand: hooks.onLand, started: false, landed: false };
    this.runs.push(r);
    if (now && this.last) this.start(r, this.last);
    return p;
  }

  private bar(b: MelodicBar): void {
    this.last = b;
    const spb = b.barSeconds / BEATS_PER_BAR;
    this.stage.clock = { timeOf: (beat) => b.time + (beat - b.bar * BEATS_PER_BAR) * spb, secPerBeat: spb };
    const beat = b.bar * BEATS_PER_BAR;
    for (const r of this.runs) if (!r.started && r.plan.startBeat <= beat + 1e-9) this.start(r, b);
    for (const r of this.runs) if (r.started && !r.landed && r.plan.endBeat <= beat + 1e-9) { r.landed = true; this.safe(() => r.onLand?.(b)); }
    this.runs = this.runs.filter((r) => !(r.landed && planEnd(r.plan) <= beat));
    this.maybeDrift(b);
  }

  private start(r: Run, b: MelodicBar): void {
    const beat = b.bar * BEATS_PER_BAR;
    const late = beat - r.plan.startBeat;
    if (late > 0) { r.plan.startBeat += late; r.plan.endBeat += late; }
    r.started = true;
    const t = this.stage.clock.timeOf(r.plan.startBeat);
    const p = r.plan;
    if (p.transition) {
      // A new transition takes the knob: whatever was playing comes down to 0 first, in its own shape, so nothing jumps.
      this.stage.releaseTransition(Math.max(this.host.now() ?? t, t - this.stage.clock.secPerBeat), t);
      const t0 = t < (this.host.now() ?? 0) + DEZIP ? t + DEZIP : t;
      this.stage.setKind(p.transition.id);
      this.stage.timeline.put('transition', { t0, t1: this.stage.clock.timeOf(p.endBeat), to: 1, shape: p.transition.shape, kind: p.transition.id });
      const end = this.stage.clock.timeOf(p.endBeat);
      if (p.transition.release === 'snap') this.stage.timeline.put('transition', { t0: end, t1: end + DEZIP, to: 0, shape: 'linear', kind: p.transition.id });
      if (p.transition.release === 'return') this.stage.timeline.put('transition', { t0: end, t1: this.stage.clock.timeOf(p.endBeat + BEATS_PER_BAR), to: 0, shape: 'scurve', kind: p.transition.id });
    }
    // Every macro heads to the plan's target from wherever it actually is (an interrupted plan can't leave one stuck).
    for (const m of MACROS) {
      if (Math.abs(this.stage.timeline.valueAt(m, t) - p.to[m]) > 1e-6 || this.stage.timeline.list(m).some((s) => s.t1 > t)) {
        this.stage.rampMacro(m, 0, p.to[m], p.startBeat, p.endBeat, 'scurve');
      }
    }
    this.stage.touch(Math.min(t, this.host.now() ?? t));
    this.stage.commit();
    const seconds = (p.endBeat - p.startBeat) * this.stage.clock.secPerBeat;
    const d = r.dials === 'all' ? toDials(p.to) : r.dials === 'tone' ? TONE(p.to) : r.dials;
    if (d) this.safe(() => this.host.steer(d, seconds));
    this.host.log('mood', t, { why: r.why, transition: p.transition?.id ?? null, mood: nearestMood(p.to), bars: (p.endBeat - p.startBeat) / BEATS_PER_BAR, bar: b.bar, runs_on: 'script' });
    this.safe(() => r.onStart?.(b));
  }

  private maybeDrift(b: MelodicBar): void {
    if (!this.driftOn || this.hold || b.bar % this.driftEvery !== 0 || this.runs.some((r) => !r.landed)) return;
    const ids = Object.keys(MOODS).filter((id) => id !== 'neutral' && id !== nearestMood(this.target));
    const pick = ids[hash(this.seed, b.bar) % ids.length]!;
    const to = lerpState(MOODS[this.home]!.targets, MOODS[pick]!.targets, 0.45);
    this.schedule({ to, bars: 8, quantize: 1, why: `drift toward ${pick}`, dials: 'tone', now: true });
  }

  private safe(f: () => void): void { try { f(); } catch (err) { console.error('[modom] hook failed', err); } }
}

function hash(a: number, b: number): number {
  let h = (a * 2654435761) ^ (b * 1597334677);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 12)) >>> 0;
}
