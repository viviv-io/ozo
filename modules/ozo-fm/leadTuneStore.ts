// Saved per-station tunes and notes (this machine only): one small JSON, `ozo:fm:lead-tune:v1`, next to the pool
// overrides (leadPoolsStore.ts). No audio, no names: station ids, voice ids and the listener's own words.
import { defaultTune, isNeutral, readTune, type StationTune } from './leadTune';
import { loadPools } from './leadPoolsStore';
import type { LeadPools } from './leadPick';
import REFS from './leadReferences.json';

export const TUNE_KEY = 'ozo:fm:lead-tune:v1';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const defStore = (): Store | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

export function loadAll(store: Store | undefined = defStore()): Record<string, StationTune> {
  try {
    const raw = JSON.parse(store?.getItem(TUNE_KEY) ?? '{}') as { stations?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(raw.stations ?? {}).map(([k, v]) => [k, readTune(v)]));
  } catch { return {}; }
}
export const loadTune = (station: string, store?: Store): StationTune => loadAll(store)[station] ?? defaultTune();

/** Saves one station's tune (a neutral one removes its entry). */
export function saveTune(station: string, t: StationTune, store: Store | undefined = defStore()): void {
  const all = loadAll(store);
  if (isNeutral(t) && t.on) delete all[station]; else all[station] = t;
  try { if (Object.keys(all).length) store?.setItem(TUNE_KEY, JSON.stringify({ v: 1, stations: all })); else store?.removeItem(TUNE_KEY); } catch { /* storage full or private */ }
}

/** The notes file a later agent can read: every station's tune, notes and keep/drop, with the pool overrides. */
export function notesJson(pools: LeadPools = loadPools(), store?: Store): string {
  const stations = loadAll(store);
  return JSON.stringify({ v: 1, references: REFS.references, about: 'ozo fm instrument tuning: per station the chosen lead, macros (-1..1), mix (0..2), a note, and per voice a note and keep/drop; pools are per genre [voice, weight]', stations, pools }, null, 1);
}
