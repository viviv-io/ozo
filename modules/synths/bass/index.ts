// Bass presets across ozo's engines, in one place (6 Dec 2026, from the owner's Live sets and Sub 37 takes: see
// README.md here). Each engine keeps its own in <engine>/bass.ts, appended to its
// PRESETS and tagged 'bass' plus a family; this index lists them by instrument id, so a picker (senes' detail area,
// the Instruments player, the marketplace) can offer a Bass group without loading any engine.
import { BASS_PRESETS as FM } from '../fm/bass';
import { BASS_PRESETS as MACRO } from '../macro-osc/bass';
import { BASS_PRESETS as SUB37 } from '../sub37/bass';
import { BASS_PRESETS as THREE } from '../three-osc/bass';
import { BASS_PRESETS as WAVE } from '../wavetable/bass';
import { BASS_FAMILIES, type BassFamily, type BassPreset } from './types';

export { BASS_FAMILIES, type BassFamily, type BassPreset } from './types';

/** The new bass presets, by Instruments registry id. */
export const BASS_BY_INSTRUMENT: Readonly<Record<string, readonly BassPreset[]>> = {
  sub37: SUB37, fm: FM, 'macro-osc': MACRO, 'three-osc': THREE, wavetable: WAVE,
};

/** Bass presets that were in the engines before this set (untagged there), so the Bass group holds them too. */
export const EARLIER_BASS: Readonly<Record<string, readonly { name: string; family: BassFamily }[]>> = {
  sub37: [
    { name: 'Tar Floor', family: 'growl' }, { name: 'Rubber Acid', family: 'acid' }, { name: 'Basement Sub', family: 'sub' },
    { name: 'Wobble Wub', family: 'growl' }, { name: 'Twin Reese', family: 'reese' }, { name: 'Rush Reese 174', family: 'reese' },
  ],
  fm: [{ name: 'Iron Bass', family: 'fm grit' }],
  'macro-osc': [{ name: 'Wave Bass', family: 'sub' }],
  'three-osc': [{ name: 'Round Bass', family: 'sub' }],
  wavetable: [{ name: 'Talking Bass', family: 'acid' }],
};

/** Every bass preset name an instrument has (new ones first), for a "Bass" group in a preset picker. */
export function bassPresetNames(instrumentId: string): string[] {
  return [...(BASS_BY_INSTRUMENT[instrumentId] ?? []).map((p) => p.name), ...(EARLIER_BASS[instrumentId] ?? []).map((p) => p.name)];
}

/** The family of a preset, if it is a bass preset of that instrument. */
export function bassFamily(instrumentId: string, preset: string): BassFamily | null {
  return BASS_BY_INSTRUMENT[instrumentId]?.find((p) => p.name === preset)?.family
    ?? EARLIER_BASS[instrumentId]?.find((p) => p.name === preset)?.family ?? null;
}

/** All bass presets with their instrument, grouped by family in BASS_FAMILIES order. */
export function bassByFamily(): { family: BassFamily; presets: { instrument: string; preset: BassPreset }[] }[] {
  return BASS_FAMILIES.map((family) => ({
    family,
    presets: Object.entries(BASS_BY_INSTRUMENT).flatMap(([instrument, list]) => list.filter((p) => p.family === family).map((preset) => ({ instrument, preset }))),
  })).filter((g) => g.presets.length);
}
