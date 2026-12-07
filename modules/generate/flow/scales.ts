import type { ModeName } from './types';

/** Semitone intervals from the tonic, ascending, starting at 0, within one octave. */
export const MODES: Record<ModeName, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

/** Equal-tempered pitch for a MIDI note, with A4 (69) = 440 Hz. */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * The MIDI note of `degree` in `mode` over `root`. Degrees wrap by octaves in
 * both directions: 0 is the root, one scale length up is the root + 12, and -1
 * is the highest scale note one octave below the root.
 */
export function scaleNote(mode: ModeName, root: number, degree: number): number {
  const intervals = MODES[mode];
  const length = intervals.length;
  const octave = Math.floor(degree / length);
  const step = ((degree % length) + length) % length;
  return root + octave * 12 + intervals[step];
}

/** Modes from bright to dark; neighbours differ by one note. */
export const MODE_LADDER: readonly ModeName[] = ['lydian', 'major', 'mixolydian', 'dorian', 'minor', 'phrygian'];

/**
 * Move one rung along the ladder toward `target`. A mode off the ladder (the
 * pentatonics, or any mode added later) jumps straight to the target, so a
 * walk always ends: it never returns undefined and never steps away.
 */
export function stepMode(current: ModeName, target: ModeName): ModeName {
  if (current === target) return target;
  const from = MODE_LADDER.indexOf(current);
  const to = MODE_LADDER.indexOf(target);
  if (from < 0 || to < 0) return target;
  return MODE_LADDER[from + Math.sign(to - from)];
}

/** Scale degrees forming a pentatonic field inside the mode (no leading tones). */
export function fieldDegrees(mode: ModeName): number[] {
  if (mode === 'pentatonic' || mode === 'minorPentatonic') return [0, 1, 2, 3, 4];
  if (mode === 'dorian' || mode === 'minor' || mode === 'phrygian') return [0, 2, 3, 4, 6];
  return [0, 1, 2, 4, 5];
}
