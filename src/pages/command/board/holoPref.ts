// The Card Board's Experimental switch for holo foil cards: on for the Command Center's cards by default, off everywhere
// else until a page opts in (a page reads useHoloFoil() and passes it to maia-ui's HoloFoil as `enabled`). Per machine.
import { useSyncExternalStore } from 'react';

export const HOLO_KEY = 'ozo.holoFoil';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** "0" turns it off; anything else (nothing saved included) leaves it on. */
export const parseHolo = (raw: string | null | undefined) => raw !== '0';

const subs = new Set<() => void>();
const store = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
export const holoState = (s: Store | null = store()) => { try { return parseHolo(s?.getItem(HOLO_KEY)); } catch { return true; } };
export function setHolo(on: boolean, s: Store | null = store()) {
  try { s?.setItem(HOLO_KEY, on ? '1' : '0'); } catch { /* private mode: the switch lasts until reload */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); const h = (e: StorageEvent) => { if (e.key === HOLO_KEY) f(); }; addEventListener('storage', h); return () => { subs.delete(f); removeEventListener('storage', h); }; };

/** [on, set]: whether holo foil shows on the Command Center's cards. */
export function useHoloFoil(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, () => holoState(), () => true), setHolo];
}
