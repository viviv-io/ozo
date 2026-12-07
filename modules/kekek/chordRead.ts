// kekek's readout: what you hold, named with the repo's theory package (theory nameChord), and whether it sits
// in the key fm is playing. Pure, so tests feed it chords.
import { nameChord, pcName } from 'theory';

export type Fit = 'in key' | 'outside' | 'partly outside' | '';
export interface Readout {
  /** "Am7", "C/E", a single note's name ("A"), or "" when nothing is held. */
  label: string;
  /** Other likely names (up to two), for the strip's small print. */
  also: string[];
  fit: Fit;
  /** Pitch classes of the held notes that are outside the key. */
  outside: number[];
  /** Pitch classes of the chord's sounding tones (to dot on the keys). */
  pcs: number[];
  /** The whole line, for screen readers: "Am7, in key". */
  spoken: string;
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

export function readHeld(held: Iterable<number>, keyPcs: readonly number[]): Readout {
  const notes = [...new Set(held)].sort((a, b) => a - b);
  if (!notes.length) return { label: '', also: [], fit: '', outside: [], pcs: [], spoken: 'Nothing held' };
  const pcs = [...new Set(notes.map(mod12))];
  const inKey = new Set(keyPcs.map(mod12));
  const outside = pcs.filter((p) => !inKey.has(p));
  const fit: Fit = outside.length === 0 ? 'in key' : outside.length === pcs.length ? 'outside' : 'partly outside';
  let label: string, also: string[] = [];
  if (pcs.length === 1) label = pcName(pcs[0]!);
  else if (pcs.length === 2) label = pcs.map((p) => pcName(p)).join(' + ');
  else {
    const c = nameChord(notes, { limit: 3, rootless: false });
    label = c[0]?.symbol ?? pcs.map((p) => pcName(p)).join(' + ');
    also = c.slice(1, 3).map((x) => x.symbol);
  }
  return { label, also, fit, outside, pcs, spoken: `${label}, ${fit}` };
}
