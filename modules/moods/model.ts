// Moods and transitions, as data (moods.json) plus the maths that plays them. Pure script, no model, no Web Audio.
//
// A mood is a target for six macros (0..1): brightness, space, grit, width, density, energy.
// A transition is a timed curve over N bars, started on a bar line: the "transition" knob (the one-knob FX tool, or
// a Transition rack in Live) follows its shape from 0 to 1, while the six macros glide from the old mood to the new.
// The same file drives the Live tools' transition script, so a "riser" or "dreamy" means the same in Live.
import data from './moods.json';

export const MACROS = ['brightness', 'space', 'grit', 'width', 'density', 'energy'] as const;
export type MacroName = (typeof MACROS)[number];
export type MacroState = Record<MacroName, number>;
/** Every name a sink may receive: the six mood macros plus the one transition knob. */
export type KnobName = MacroName | 'transition';

export type CurveShape = 'linear' | 'exp' | 'log' | 'scurve' | 'late';
export type Release = 'snap' | 'return' | 'hold';

export interface Mood { id: string; name: string; line: string; targets: MacroState }
export interface Transition { id: string; name: string; bars: number; shape: CurveShape; release: Release; rack: string; line: string }
export type Command = 'build' | 'drop' | 'breakdown' | 'rewind';
export type Nudge = keyof typeof data.nudges;

export const BEATS_PER_BAR = 4;

export const MOODS: Readonly<Record<string, Mood>> = Object.fromEntries(
  Object.entries(data.moods).map(([id, m]) => [id, { id, ...m, targets: m.targets as MacroState }]),
);
export const TRANSITIONS: Readonly<Record<string, Transition>> = Object.fromEntries(
  Object.entries(data.transitions).map(([id, t]) => [id, { id, ...t, shape: t.shape as CurveShape, release: t.release as Release }]),
);
export const NEUTRAL: MacroState = data.neutral as MacroState;
export const NUDGES = Object.keys(data.nudges) as Nudge[];

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The curve shapes, t and result in 0..1. Each starts at 0, ends at 1, is continuous and never goes backwards. */
export function shape(name: CurveShape, t: number): number {
  const x = clamp01(t);
  switch (name) {
    case 'linear': return x;
    case 'exp': return (2 ** (4 * x) - 1) / 15;
    case 'log': return 1 - (2 ** (4 * (1 - x)) - 1) / 15;
    case 'scurve': return x * x * (3 - 2 * x);
    case 'late': return x * x * x;
  }
}

/** The first bar line at or after `beat`, on a grid of `quantizeBars` bars (4 = the next phrase line). */
export function nextLine(beat: number, quantizeBars = 1, beatsPerBar = BEATS_PER_BAR): number {
  const grid = Math.max(1, quantizeBars) * beatsPerBar;
  const eps = 1e-9;
  return Math.ceil(beat / grid - eps) * grid + 0; // + 0 turns -0 into 0
}

export const lerpState = (a: MacroState, b: MacroState, k: number): MacroState =>
  Object.fromEntries(MACROS.map((m) => [m, a[m] + (b[m] - a[m]) * k])) as MacroState;

export interface Plan {
  transition: Transition | null;
  /** Bar-aligned start and end, in beats. */
  startBeat: number;
  endBeat: number;
  from: MacroState;
  to: MacroState;
  /** The mood the plan lands on, or null to keep the macros where they are. */
  toMood: string | null;
}

/** Plan a change from the current macros to a mood, carried by a transition, starting on the next line. */
export function planTransition(
  from: MacroState,
  opts: { transition?: string | null; toMood?: string | null; atBeat: number; bars?: number; quantizeBars?: number },
): Plan {
  const tr = opts.transition ? TRANSITIONS[opts.transition] ?? null : null;
  if (opts.transition && !tr) throw new Error(`unknown transition ${opts.transition}`);
  if (opts.toMood && !MOODS[opts.toMood]) throw new Error(`unknown mood ${opts.toMood}`);
  const bars = Math.max(1, Math.round(opts.bars ?? tr?.bars ?? data.mood_change.bars));
  const startBeat = nextLine(opts.atBeat, opts.quantizeBars ?? 1);
  return {
    transition: tr,
    startBeat,
    endBeat: startBeat + bars * BEATS_PER_BAR,
    from: { ...from },
    to: opts.toMood ? { ...MOODS[opts.toMood]!.targets } : { ...from },
    toMood: opts.toMood ?? null,
  };
}

/** The knob values at a beat: the transition knob (0..1) and the six macros. */
export function sampleAt(p: Plan, beat: number): { transition: number; macros: MacroState } {
  const len = p.endBeat - p.startBeat;
  const t = (beat - p.startBeat) / len;
  const macros = lerpState(p.from, p.to, shape(data.mood_change.shape as CurveShape, t));
  if (!p.transition || t < 0) return { transition: 0, macros };
  if (t <= 1) return { transition: shape(p.transition.shape, t), macros };
  const after = beat - p.endBeat;
  switch (p.transition.release) {
    case 'snap': return { transition: 0, macros };
    case 'hold': return { transition: 1, macros };
    case 'return': return { transition: 1 - shape('scurve', after / BEATS_PER_BAR), macros };
  }
}

/** When the plan is fully over (release included), in beats. */
export const planEnd = (p: Plan) => p.endBeat + (p.transition?.release === 'return' ? BEATS_PER_BAR : 0);

/** An owner command (!build, !drop, !breakdown, !rewind) as a plan. */
export function commandTransition(cmd: Command, from: MacroState, nowBeat: number): Plan {
  const c = data.commands[cmd];
  if (!c) throw new Error(`unknown command ${cmd}`);
  return planTransition(from, {
    transition: c.transition, toMood: c.then, atBeat: nowBeat, quantizeBars: c.quantize_bars,
    bars: 'bars' in c ? (c as { bars: number }).bars : undefined,
  });
}

/** A viewer poll word ("dreamier", "darker", "grittier", ...) as a small step toward that mood. */
export function nudge(state: MacroState, word: Nudge, steps = 1): MacroState {
  const n = data.nudges[word];
  if (!n) throw new Error(`unknown nudge ${word}`);
  const k = clamp01(n.step * steps);
  return lerpState(state, MOODS[n.toward]!.targets, k);
}

/** For a section change or genre switch: rising energy rises, falling energy washes out, level energy filters. */
export function pickTransition(from: MacroState, to: MacroState): string {
  const d = to.energy - from.energy;
  if (d > 0.15) return 'riser';
  if (d < -0.25) return 'space-out';
  if (d < -0.1) return 'washout';
  if (to.grit - from.grit > 0.4) return 'crush-out';
  return 'filter-drop';
}

/** Generate's steering dials (modules/generate/steer.ts Dials) from the mood macros. Width has no dial there. */
export function toDials(m: MacroState): { energy: number; brightness: number; density: number; tension: number; space: number } {
  return { energy: m.energy, brightness: m.brightness, density: m.density, tension: m.grit, space: m.space };
}

/** The VT Mood rack knob (0..127) in Live for a macro value: bipolar racks are neutral at the middle. */
export function liveKnob(macro: MacroName, value: number): number | null {
  const r = (data.mood_racks as Record<string, { from: string; bipolar: boolean }>)[macro];
  if (!r) return null;
  if (r.bipolar) return 127 * clamp01(value);
  const lo = MOODS[r.from]!.targets[macro];
  return lo >= 1 ? 0 : 127 * clamp01((value - lo) / (1 - lo));
}
