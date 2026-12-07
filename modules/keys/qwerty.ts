// Computer keys as a piano: the home row plays white keys and the row above the black keys, from the base octave's C.
export const QWERTY = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'"] as const;

/** The MIDI note a computer key plays with the base octave's C at `(baseOctave + 1) * 12`, or null. */
export function qwertyNote(key: string, baseOctave: number): number | null {
  const i = (QWERTY as readonly string[]).indexOf(key.toLowerCase());
  return i < 0 ? null : (baseOctave + 1) * 12 + i;
}
