/**
 * The felt-tempo clock. Tempo lives on a circle in log2 space: 87 BPM and
 * 174 BPM are the same place, played with twice the steps per beat. The
 * engine ticks 32nds of the felt beat (8 ticks per beat); an anchor written at
 * tempo T is played at octave k = round(log2(T / felt)), so one written 16th
 * lasts 2^(1 - k) ticks. Blends take the shorter way round the circle.
 */

export const TICKS_PER_BEAT = 8;
/** Felt tempo is kept inside this band; outside it the clock folds by an octave at a cycle start. */
export const FELT_MIN = 55;
export const FELT_MAX = 150;
/** Highest written tempo an anchor may use. */
export const TEMPO_MAX = 180;

export type Octave = -1 | 0 | 1;

/** How many octaves above the felt tempo a written tempo sits, clamped to -1..1. */
export function octaveOf(written: number, felt: number): Octave {
  const k = Math.round(Math.log2(written / felt));
  return (k < -1 ? -1 : k > 1 ? 1 : k) as Octave;
}

/** Ticks per written 16th for an anchor at octave k: 1, 2 or 4. */
export function stepTicks(k: Octave): number {
  return 2 ** (1 - k);
}

/**
 * Where the weighted tempos meet, near `felt`. Each written tempo is first
 * moved by whole octaves to sit closest to the current felt tempo; then the
 * weighted mean is taken in log2 space. Moving between 76 and 122 therefore
 * goes down to 61 (-20%), not up through the 90s (+60%).
 */
export function feltTarget(items: readonly { weight: number; tempo: number }[], felt: number): number {
  let sum = 0;
  let total = 0;
  const ref = Math.log2(felt);
  for (const { weight, tempo } of items) {
    if (weight <= 0) continue;
    const l = Math.log2(tempo);
    const unwrapped = l - Math.round(l - ref);
    sum += weight * unwrapped;
    total += weight;
  }
  return total > 0 ? 2 ** (sum / total) : felt;
}

/** Move toward `target` by at most `maxRatio` (e.g. 0.004 = 0.4%) in log space. */
export function slew(current: number, target: number, maxRatio: number): number {
  const d = Math.log2(target / current);
  const m = Math.log2(1 + maxRatio);
  return current * 2 ** Math.max(-m, Math.min(m, d));
}

/** Fold a felt tempo into the band by octaves. Only call at a cycle start, where tick 0 means the same in both. */
export function fold(felt: number): number {
  let f = felt;
  while (f > FELT_MAX) f /= 2;
  while (f < FELT_MIN) f *= 2;
  return f;
}
