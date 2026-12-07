// starfield sky: the state library. The JSON files in ./states (the three purple melds and iris-lab's Iris Eye) are
// bundled; states saved with "Save this state" live in localStorage (and are downloaded as a file to add here).
import { BUILTIN_PRESETS, parseSkyState, stateToPreset, wormholePresets, type Preset, type SkyState } from './look';

const files = import.meta.glob<unknown>('./states/*.json', { eager: true, import: 'default' });
export const FILE_STATES: SkyState[] = Object.values(files).flatMap((v) => { try { return [parseSkyState(v)]; } catch { return []; } });
/** Nebula Glass (the default: the state the owner loved), the purple melds (Violet Hour, Undertow, Orchid Meld),
 *  then Calm, Gravity and starfield classic, then the rest. */
export const DEFAULT_STATE = 'Nebula Glass';
const PURPLE = [DEFAULT_STATE, 'Violet Hour', 'Undertow', 'Orchid Meld'];
export const WORMHOLE_PRESETS = wormholePresets(FILE_STATES);

export const PRESETS: Preset[] = [
  ...PURPLE.flatMap((n) => FILE_STATES.filter((s) => s.name === n).map(stateToPreset)),
  ...WORMHOLE_PRESETS,
  ...BUILTIN_PRESETS,
  ...FILE_STATES.filter((s) => !PURPLE.includes(s.name)).map(stateToPreset),
];

export const SAVED_KEY = 'starfield.sky.saved.v1';
export function savedStates(): SkyState[] {
  try { const a = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]'); return Array.isArray(a) ? a.flatMap((v) => { try { return [parseSkyState(v)]; } catch { return []; } }) : []; } catch { return []; }
}
export function storeState(s: SkyState): SkyState[] {
  const list = [s, ...savedStates().filter((x) => x.name !== s.name)].slice(0, 40);
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  return list;
}
