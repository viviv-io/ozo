// The step sequencer: a pattern of lanes, each lane a Source on its own grid with its own target, length, rate and
// transpose. Patterns are plain JSON (save, load, send over the stream).

import { SCALES, type ScaleDef, scaleById, scalePitchClasses } from 'theory';
import { type Clock, RATES, type Rate } from './clock';
import { Grid } from './grid';
import { hash32, unit } from './rng';
import type { NoteEvent, PullWindow, Source } from './scheduler';

/** The scales the Keys page offers (same filter), so both pages show the same list. */
export const SCALE_CHOICES: readonly ScaleDef[] = SCALES.filter((s) => s.steps.length >= 5 && s.steps.length <= 8);

/**
 * When a step plays, counted in passes through its lane (bar 1 = the first pass after start):
 * `{every: N, offset: k}` plays on passes where (pass - k) is a multiple of N, so {every: 4} plays on 4, 8, 12 and
 * {every: 4, offset: 1} on 1, 5, 9. 'first' only on pass 1, 'not-first' on every pass but 1, 'fill' / 'not-fill' with
 * the pattern's fill switch.
 */
export type Condition = { every: number; offset?: number } | 'first' | 'not-first' | 'fill' | 'not-fill';

export interface Step {
  on: boolean;
  /** MIDI note before the lane's transpose and the scale lock. */
  note: number;
  /** 0..1 */
  velocity: number;
  /** Note length in percent of the step (or of the ratchet hit), 1..200. */
  gate: number;
  /** Chance to play, 0..1 (seeded, so a pattern plays the same way each time from its seed). */
  probability: number;
  /** Hold into the next step: the next note starts before this one ends (glide on engines that support it). */
  slide: boolean;
  /** Velocity boost by the pattern's accent amount. */
  accent: boolean;
  /** Repeats inside the step, 1..4. */
  ratchet: number;
  condition: Condition | null;
}

export interface Lane {
  id: string;
  name: string;
  /** Target name (an engine or channel); the default target when null. */
  target: string | null;
  /** Steps played before the lane loops, 1..64. */
  length: number;
  rate: Rate;
  transpose: number;
  /** Swing percent 50..75; null follows the clock. */
  swing: number | null;
  mute: boolean;
  /** Always 64 steps; only the first `length` play. */
  steps: Step[];
}

export interface ScaleLock {
  /** Tonic pitch class 0..11 (0 = C). */
  root: number;
  /** A scale id from theory (SCALES), e.g. 'minor', 'dorian'. */
  scale: string;
}

export interface Pattern {
  version: 1;
  lanes: Lane[];
  scale: ScaleLock | null;
  seed: number;
  /** Velocity added on accented steps, 0..1. */
  accent: number;
  /** Fill switch for 'fill' / 'not-fill' conditions. */
  fill: boolean;
}

/** A lane as JSON or a caller writes it: any field may be left out, steps may be partial and fewer than 64. */
export type LaneInput = Omit<Partial<Lane>, 'steps'> & { steps?: readonly Partial<Step>[] };
/** A pattern as JSON or a caller writes it. */
export type PatternInput = Omit<Partial<Pattern>, 'lanes' | 'version'> & { version?: number; lanes?: readonly LaneInput[] };

export const MAX_STEPS = 64;
/** A slid note ends this fraction of a step after the next step starts. */
export const SLIDE_OVERLAP = 0.1;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clampInt = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(v)));
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export const emptyStep = (note = 60): Step => ({
  on: false, note, velocity: 0.8, gate: 80, probability: 1, slide: false, accent: false, ratchet: 1, condition: null,
});

function normaliseCondition(c: unknown): Condition | null {
  if (c === 'first' || c === 'not-first' || c === 'fill' || c === 'not-fill') return c;
  if (c && typeof c === 'object' && 'every' in c) {
    const o = c as { every: unknown; offset?: unknown };
    const every = clampInt(num(o.every, 1), 1, 64);
    const offset = clampInt(num(o.offset, 0), 0, every);
    return offset ? { every, offset } : { every };
  }
  return null;
}

export function normaliseStep(s: Partial<Step> = {}): Step {
  const d = emptyStep();
  return {
    on: Boolean(s.on ?? d.on),
    note: clampInt(num(s.note, d.note), 0, 127),
    velocity: clamp(num(s.velocity, d.velocity), 0, 1),
    gate: clamp(num(s.gate, d.gate), 1, 200),
    probability: clamp(num(s.probability, d.probability), 0, 1),
    slide: Boolean(s.slide),
    accent: Boolean(s.accent),
    ratchet: clampInt(num(s.ratchet, 1), 1, 4),
    condition: normaliseCondition(s.condition),
  };
}

export function normaliseLane(l: LaneInput = {}, fallbackId = 'lane-1'): Lane {
  const steps = Array.from({ length: MAX_STEPS }, (_, i) => normaliseStep(l.steps?.[i]));
  return {
    id: typeof l.id === 'string' && l.id ? l.id : fallbackId,
    name: typeof l.name === 'string' ? l.name : '',
    target: typeof l.target === 'string' && l.target ? l.target : null,
    length: clampInt(num(l.length, 16), 1, MAX_STEPS),
    rate: RATES.includes(l.rate as Rate) ? (l.rate as Rate) : '1/16',
    transpose: clampInt(num(l.transpose, 0), -48, 48),
    swing: l.swing == null ? null : clamp(num(l.swing, 50), 50, 75),
    mute: Boolean(l.mute),
    steps,
  };
}

export function normalisePattern(p: PatternInput = {}): Pattern {
  const ids = new Set<string>();
  const lanes = (p.lanes ?? []).map((l, i) => {
    let lane = normaliseLane(l, `lane-${i + 1}`);
    if (ids.has(lane.id)) lane = { ...lane, id: `${lane.id}-${i + 1}` };
    ids.add(lane.id);
    return lane;
  });
  const sc = p.scale && scaleById(p.scale.scale) ? { root: clampInt(num(p.scale.root, 0), 0, 11) % 12, scale: p.scale.scale } : null;
  return { version: 1, lanes, scale: sc, seed: Math.floor(num(p.seed, 1)), accent: clamp(num(p.accent, 0.25), 0, 1), fill: Boolean(p.fill) };
}

/**
 * Snap a note to the nearest note of `scale` on `root` (a pitch class). At equal distance the lower note wins.
 * Unknown scale ids leave the note as it is.
 */
export function quantise(note: number, root: number, scaleId: string): number {
  const def = scaleById(scaleId);
  if (!def) return note;
  const pcs = new Set(scalePitchClasses(def, ((root % 12) + 12) % 12));
  const pc = (n: number): number => ((n % 12) + 12) % 12;
  for (let d = 0; d <= 6; d++) {
    if (pcs.has(pc(note - d))) return clampInt(note - d, 0, 127);
    if (pcs.has(pc(note + d))) return clampInt(note + d, 0, 127);
  }
  return note;
}

/** Does a step with this condition play on pass `bar` (1-based)? */
export function conditionPasses(c: Condition | null, bar: number, fill: boolean): boolean {
  if (!c) return true;
  if (c === 'first') return bar === 1;
  if (c === 'not-first') return bar !== 1;
  if (c === 'fill') return fill;
  if (c === 'not-fill') return !fill;
  return (((bar - (c.offset ?? 0)) % c.every) + c.every) % c.every === 0;
}

/** A playhead event: the lane reached a step (whether or not it plays). */
export interface StepEvent {
  lane: string;
  index: number;
  /** Pass through the lane, 1-based. */
  bar: number;
  at: number;
  played: boolean;
}

class LaneSource implements Source {
  readonly id: string;
  private grid: Grid;
  private slidFrom = false;
  private laneHash: number;

  constructor(
    readonly laneId: string,
    private get: () => { lane: Lane; pattern: Pattern } | null,
    private clock: () => Clock | null,
    private onStep: (e: StepEvent) => void,
  ) {
    this.id = `lane:${laneId}`;
    const l = get()!.lane;
    this.grid = new Grid(l.rate, l.swing);
    this.laneHash = hash32(...[...laneId].map((c) => c.charCodeAt(0)));
  }

  regrid(lane: Lane): void {
    const clock = this.clock();
    if (clock) this.grid.set(lane.rate, lane.swing, clock);
    else this.grid = new Grid(lane.rate, lane.swing);
  }

  reset(beat: number): void {
    const clock = this.clock();
    if (clock) this.grid.reset(beat, clock);
    this.slidFrom = false;
  }

  pull(w: PullWindow): NoteEvent[] {
    const out: NoteEvent[] = [];
    for (const g of this.grid.steps(w)) {
      const cur = this.get();
      if (!cur) break;
      const { lane, pattern } = cur;
      const index = g.n % lane.length;
      const bar = Math.floor(g.n / lane.length) + 1;
      const step = lane.steps[index]!;
      const plays = !lane.mute && step.on && conditionPasses(step.condition, bar, pattern.fill)
        && (step.probability >= 1 || unit(pattern.seed, this.laneHash, g.n) < step.probability);
      this.onStep({ lane: lane.id, index, bar, at: g.at, played: plays });
      const glideIn = this.slidFrom;
      this.slidFrom = false;
      if (!plays) continue;
      let note = clampInt(step.note + lane.transpose, 0, 127);
      if (pattern.scale) note = quantise(note, pattern.scale.root, pattern.scale.scale);
      const velocity = clamp(step.velocity + (step.accent ? pattern.accent : 0), 0, 1);
      const len = g.nextAt - g.at;
      const sub = len / step.ratchet;
      for (let k = 0; k < step.ratchet; k++) {
        const at = g.at + k * sub;
        const last = k === step.ratchet - 1;
        const off = step.slide && last ? g.nextAt + len * SLIDE_OVERLAP : at + (sub * step.gate) / 100;
        out.push({
          note, velocity, at, off,
          ...(glideIn && k === 0 ? { slide: true } : {}),
          ...(lane.target ? { target: lane.target } : {}),
        });
      }
      this.slidFrom = step.slide;
    }
    return out;
  }
}

/** What the steps editor needs from the sequencer. */
export interface StepsHost {
  add(source: Source): void;
  remove(id: string): void;
  release(id: string): void;
  clock(): Clock | null;
  onStep(e: StepEvent): void;
}

/** The step sequencer's editing API. Every change is a plain call with plain data. */
export class Steps {
  private p: Pattern;
  private sources = new Map<string, LaneSource>();
  private host: StepsHost | null = null;

  constructor(pattern: PatternInput = {}) {
    this.p = normalisePattern(pattern);
  }

  /** Connect to a scheduler host (the sequencer does this). */
  attach(host: StepsHost): void {
    this.host = host;
    for (const lane of this.p.lanes) this.mount(lane.id);
  }

  /** The pattern as JSON-safe data (a copy). */
  toJSON(): Pattern { return structuredClone(this.p); }
  get pattern(): Readonly<Pattern> { return this.p; }
  lane(id: string): Readonly<Lane> | undefined { return this.p.lanes.find((l) => l.id === id); }

  /** Replace the whole pattern: every sounding note is switched off first. */
  load(pattern: PatternInput | string): void {
    const data = typeof pattern === 'string' ? (JSON.parse(pattern) as PatternInput) : pattern;
    for (const id of [...this.sources.keys()]) this.unmount(id);
    this.p = normalisePattern(data);
    for (const lane of this.p.lanes) this.mount(lane.id);
  }

  addLane(lane: LaneInput = {}): string {
    let n = this.p.lanes.length + 1;
    while (this.p.lanes.some((l) => l.id === `lane-${n}`)) n++;
    let next = normaliseLane(lane, `lane-${n}`);
    if (this.p.lanes.some((l) => l.id === next.id)) next = { ...next, id: `lane-${n}` };
    this.p.lanes.push(next);
    this.mount(next.id);
    return next.id;
  }

  /** Take a lane out; its sounding notes are switched off. */
  removeLane(id: string): void {
    this.unmount(id);
    this.p.lanes = this.p.lanes.filter((l) => l.id !== id);
  }

  setLane(id: string, patch: Partial<Omit<Lane, 'id' | 'steps'>>): void {
    const i = this.p.lanes.findIndex((l) => l.id === id);
    if (i < 0) throw new Error(`steps: no lane ${id}`);
    const old = this.p.lanes[i]!;
    const next = normaliseLane({ ...old, ...patch, id, steps: old.steps }, id);
    this.p.lanes[i] = next;
    if (old.rate !== next.rate || old.swing !== next.swing) this.sources.get(id)?.regrid(next);
    if (old.transpose !== next.transpose || old.target !== next.target || (!old.mute && next.mute)) this.host?.release(`lane:${id}`);
  }

  setStep(laneId: string, index: number, patch: Partial<Step>): void {
    const lane = this.p.lanes.find((l) => l.id === laneId);
    if (!lane) throw new Error(`steps: no lane ${laneId}`);
    if (!(index >= 0 && index < MAX_STEPS)) throw new Error(`steps: step ${index} out of range`);
    lane.steps[index] = normaliseStep({ ...lane.steps[index], ...patch });
  }

  /** Lock notes to a key and scale (root pitch class, a theory scale id), or null for no lock. */
  setScale(lock: ScaleLock | null): void {
    this.p.scale = normalisePattern({ scale: lock }).scale;
    for (const id of this.sources.keys()) this.host?.release(`lane:${id}`);
  }

  setFill(on: boolean): void { this.p.fill = on; }
  setSeed(seed: number): void { this.p.seed = Math.floor(seed); }
  setAccent(amount: number): void { this.p.accent = clamp(amount, 0, 1); }

  private mount(id: string): void {
    if (!this.host || this.sources.has(id)) return;
    const src = new LaneSource(
      id,
      () => {
        const lane = this.p.lanes.find((l) => l.id === id);
        return lane ? { lane, pattern: this.p } : null;
      },
      () => this.host?.clock() ?? null,
      (e) => this.host?.onStep(e),
    );
    this.sources.set(id, src);
    this.host.add(src);
  }

  private unmount(id: string): void {
    if (!this.sources.has(id)) return;
    this.sources.delete(id);
    this.host?.remove(`lane:${id}`);
  }
}
