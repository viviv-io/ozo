// Stay in key (AGENTS.md): a tonal sound plays only when its measured key fits the song's key and mode, or once it is
// transposed to fit; drums and noise are exempt; a low-confidence key is left out, never guessed. Every decision is
// returned with its reason so the play log can keep it.

import type { Key } from './flow/harmony';
import { MODES } from './flow/scales';
import type { IndexRow } from './genindex';

export const LOW_CONFIDENCE = 0.15;
/** The furthest a sample is repitched (semitones, by playback rate). Further than this it is left out. */
export const MAX_SHIFT = 5;

export interface KeyDecision { play: boolean; semitones: number; reason: string }

const family = (mode: string): 'major' | 'minor' | null => {
  const m = (MODES as Record<string, number[]>)[mode];
  if (!m) return mode === 'major' || mode === 'minor' ? mode : null;
  return m[2] === 4 ? 'major' : m[2] === 3 ? 'minor' : null;
};

const wrap = (n: number) => { const x = ((n % 12) + 12) % 12; return x > 6 ? x - 12 : x; };

export function keyFit(row: IndexRow, song: Key): KeyDecision {
  if (!row.tonal) return { play: true, semitones: 0, reason: 'exempt: drum or noise' };
  const k = row.key;
  if (!k || (row.key_confidence ?? 0) < LOW_CONFIDENCE) return { play: false, semitones: 0, reason: `left out: key ${k ? 'low confidence' : 'not measured'}` };
  const want = family(song.mode);
  const have = k.mode === 'major' || k.mode === 'minor' ? k.mode : null;
  if (!want || !have) return { play: false, semitones: 0, reason: `left out: no ${song.mode} match for ${k.name}` };
  // A major sample fits a minor song through its relative minor (three semitones below), and the reverse.
  const tonic = have === want ? k.tonic : have === 'major' ? k.tonic - 3 : k.tonic + 3;
  const shift = wrap(song.tonic - tonic);
  if (shift === 0) return { play: true, semitones: 0, reason: `in key: ${k.name}` };
  if (Math.abs(shift) <= MAX_SHIFT) return { play: true, semitones: shift, reason: `transposed ${shift > 0 ? '+' : ''}${shift} from ${k.name}` };
  return { play: false, semitones: 0, reason: `left out: ${k.name} is ${shift} semitones away` };
}
