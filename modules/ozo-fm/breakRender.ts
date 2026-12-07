// A break plan (colour.ts) rendered with tumut's break builder modules, unchanged: the bank source played by the
// plan's kit through DrumCore, chopped by rechop for its style and seed, the phrase-end edits, grit. Then fm's own
// tape stop over the last eighth when the plan asks. Pure: used by the worker (breaks.worker.ts) and offline tests.
import { BREAKS, applyGrit, arrange, initialBreak, rechop, renderSource, type BreakState, type Stereo } from '../synths/drums/breaks';
import { planCells, type BreakPlan } from './colour';

export function planState(plan: BreakPlan): BreakState {
  const base = initialBreak(plan.style, BREAKS[plan.source % BREAKS.length]!.name);
  const s: BreakState = { ...base, kit: plan.kit, bpm: plan.bpm, swing: plan.swing, ghost: plan.ghost, seed: plan.chop, grit: { ...plan.grit } };
  return { ...s, cells: planCells(rechop(s, plan.chop), plan) };
}

const sourceKey = (s: BreakState, sr: number) => `${s.source}|${s.kit}|${s.bpm}|${s.swing}|${s.ghost}|${sr}`;

/** Render a plan; sources (the slow part) are cached by source, kit, tempo, swing and ghost level. */
export function renderPlan(plan: BreakPlan, sr: number, cache: Map<string, Stereo> = new Map()): Stereo {
  const s = planState(plan);
  const k = sourceKey(s, sr);
  let src = cache.get(k);
  if (!src) {
    src = renderSource(s, sr);
    cache.set(k, src);
    if (cache.size > 6) cache.delete(cache.keys().next().value!);
  }
  const out = applyGrit(arrange(src, s.cells), s.grit, s.seed);
  if (plan.tapeStop) tapeStop(out, Math.floor((out.left.length * 14) / 16));
  return out;
}

/** Slow the tail from `from` to the end down to a stop, as a tape would (and fade the last few ms). */
export function tapeStop(a: Stereo, from: number): void {
  const n = a.left.length, len = n - from;
  if (len < 16) return;
  const L = a.left.slice(from), R = a.right.slice(from);
  let pos = 0;
  for (let i = 0; i < len; i++) {
    const rate = 1 - i / len, p = Math.floor(pos), f = pos - p;
    const g = i > len - 64 ? (len - i) / 64 : 1;
    a.left[from + i] = ((L[p] ?? 0) * (1 - f) + (L[p + 1] ?? 0) * f) * g;
    a.right[from + i] = ((R[p] ?? 0) * (1 - f) + (R[p + 1] ?? 0) * f) * g;
    pos += rate;
  }
}

/** The same render's identity, for caching rendered loops (everything but the level). */
export const planKey = (p: BreakPlan): string => JSON.stringify({ ...p, w: 0 });
