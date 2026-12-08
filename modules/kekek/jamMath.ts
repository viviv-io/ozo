// Jam on air's maths (kekek → the stream page): snap a note to the station's key, quantize a time to the stream's bar
// grid, and shape velocity. Pure, so tests feed them numbers.
import type { JamCurve, JamQuantize } from '../../station-virtual/core/jam';

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** The nearest note of the scale (pitch classes) to `note`; in-key notes stay. A tie (a note a semitone from two scale
 *  notes) goes down, so a passing note resolves the way a bass line would. An empty scale leaves the note as it is. */
export function snapToKey(note: number, pcs: readonly number[]): number {
  if (!pcs.length) return note;
  const set = new Set(pcs.map(mod12));
  if (set.has(mod12(note))) return note;
  for (let d = 1; d <= 6; d++) {
    if (note - d >= 0 && set.has(mod12(note - d))) return note - d;
    if (note + d <= 127 && set.has(mod12(note + d))) return note + d;
  }
  return note;
}

/** The stream's bar grid, in the page's ms clock: the start of row `n` (a sixteenth; 16 rows to a bar, row 0 a bar's
 *  first) and how long a row lasts. */
export interface Grid { t: number; n: number; rowMs: number }

/** A note-on time on the grid: the nearest sixteenth (or eighth, counted from the bar line), but never before
 *  `earliest` (what can still be played): a grid point already gone moves to the next one. Off or no grid: as it was. */
export function quantizeAt(t: number, grid: Grid | null, q: JamQuantize, earliest = -Infinity): number {
  if (!q || !grid || !(grid.rowMs > 0)) return Math.max(t, earliest);
  const step = q === 8 ? 2 : 1;
  const rows = (t - grid.t) / grid.rowMs + grid.n; // rows since the grid's origin, fractional
  const k = Math.round(rows / step) * step;
  const at = (k2: number) => grid.t + (k2 - grid.n) * grid.rowMs;
  let out = at(k);
  for (let i = 1; out < earliest && i < 64; i++) out = at(k + i * step);
  return out;
}

/** Velocity 0..1 through a curve: soft lifts quiet playing, hard asks for a firmer hand. */
export function velocityCurve(v: number, curve: JamCurve): number {
  const x = Math.max(0, Math.min(1, v));
  if (curve === 'soft') return Math.sqrt(x);
  if (curve === 'hard') return x * x;
  return x;
}
