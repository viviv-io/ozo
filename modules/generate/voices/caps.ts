// CPU caps. The station runs 24/7, so stream mode keeps fewer voices per part and thinner vovov choirs.
// Numbers are starting points from the browser measure (voices/measure.ts); see the generate-voices Parcel.
import type { CapMode, PartId } from './types';

export interface Caps {
  /** Notes sounding at once, per part (released notes count until their tail ends inside the engine). */
  voices: Record<PartId, number>;
  /** vovov: copies per note (choir voices x harmony), at most. */
  voxStack: number;
  /** vovov: notes at once in any part (each note is a stack of voices: the heaviest engine by far). */
  voxNotes: number;
}

export const CAPS: Readonly<Record<CapMode, Caps>> = {
  studio: { voices: { bass: 1, pad: 6, lead: 4, vocal: 2, chip: 3 }, voxStack: 4, voxNotes: 4 },
  stream: { voices: { bass: 1, pad: 4, lead: 3, vocal: 1, chip: 2 }, voxStack: 2, voxNotes: 2 },
};

/** A vovov style's choir and harmony cut down so one note makes at most `stack` voices. Returns a copy. */
export function capStyle<T extends { choir?: { voices?: number } & Record<string, unknown>; harmony?: number[] }>(style: T, stack: number): T {
  const out = { ...style };
  const harm = style.harmony?.length ? style.harmony.slice(0, Math.max(1, Math.min(style.harmony.length, stack))) : undefined;
  if (harm) out.harmony = harm;
  const per = Math.max(1, Math.floor(stack / (harm?.length ?? 1)));
  if (style.choir) out.choir = { ...style.choir, voices: Math.min(style.choir.voices ?? 1, per) };
  return out;
}

/** Copies one note of a style makes (choir voices x harmony). */
export const stackSize = (s: { choir?: { voices?: number }; harmony?: number[] }): number => Math.max(1, s.choir?.voices ?? 1) * Math.max(1, s.harmony?.length ?? 1);

/** A part's note cap for an engine (vovov is held to voxNotes as well). */
export const partCap = (mode: CapMode, part: PartId, engine: string): number =>
  engine === 'vox' ? Math.min(CAPS[mode].voices[part], CAPS[mode].voxNotes) : CAPS[mode].voices[part];
