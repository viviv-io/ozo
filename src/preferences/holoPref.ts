// The Card Board's holo foil settings (an Experimental piece: on for the Command Center's cards by default, off elsewhere until a
// page opts in). One shared setting for all cards plus an optional override per card, saved on this Mac. The settings model and
// the controls are maia-ui's (FoilSettings, FoilControls); Preferences → Look and feel edits them; a card reads its own through
// useCardFoil(id). Old saves ('ozo.holoFoil' = "0") still turn it off.
import { useSyncExternalStore } from 'react';
import { DEFAULT_FOIL, clampFoil, type FoilSettings } from 'maia-ui';

export const HOLO_KEY = 'ozo.holoFoil.settings';
export const HOLO_LEGACY_KEY = 'ozo.holoFoil';

/** The board's cards, in order: the id a card reads its foil by, and its name in the settings. */
export const BOARD_CARDS = [
  { id: 'voice', title: 'Voice Queue' }, { id: 'fp', title: 'Last Fingerprint' }, { id: 'qr', title: 'Sign In a Device' }, { id: 'pins', title: 'Pins' },
  { id: 'needs', title: 'Needs You' }, { id: 'deploys', title: 'Deploys' }, { id: 'baton', title: 'Baton' }, { id: 'designs', title: 'Designs' }, { id: 'go', title: 'Go To' },
] as const;

export interface HoloPrefs { all: FoilSettings; cards: Record<string, FoilSettings> }
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const defaultHolo = (): HoloPrefs => ({ all: { ...DEFAULT_FOIL }, cards: {} });

/** Parses what was saved: every field clamped, unknown cards dropped; the old on/off key is honoured when there is no new save. */
export function parseHolo(raw: string | null | undefined, legacy?: string | null): HoloPrefs {
  const d = defaultHolo();
  if (!raw) return legacy === '0' ? { ...d, all: { ...d.all, enabled: false } } : d;
  try {
    const v = JSON.parse(raw) as { all?: unknown; cards?: Record<string, unknown> };
    const all = clampFoil(v?.all);
    const cards: Record<string, FoilSettings> = {};
    for (const c of BOARD_CARDS) if (v?.cards && typeof v.cards === 'object' && c.id in v.cards) cards[c.id] = clampFoil(v.cards[c.id], all);
    return { all, cards };
  } catch { return d; }
}

/** The settings a card uses: its own override, else the shared one. */
export const foilFor = (p: HoloPrefs, id: string): FoilSettings => p.cards[id] ?? p.all;

const store = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
export function createHoloStore(s: Store | null = store()) {
  const subs = new Set<() => void>();
  let cur: HoloPrefs | null = null;
  const get = () => (cur ??= parseHolo(s?.getItem(HOLO_KEY), s?.getItem(HOLO_LEGACY_KEY)));
  const write = (next: HoloPrefs) => { cur = next; try { s?.setItem(HOLO_KEY, JSON.stringify(next)); } catch { /* private mode */ } subs.forEach((f) => f()); };
  return {
    get,
    /** Patch the shared settings (`id` null) or one card's (it starts from what that card uses now). */
    set(id: string | null, patch: Partial<FoilSettings>) {
      const p = get();
      if (id === null) write({ ...p, all: clampFoil({ ...p.all, ...patch }) });
      else write({ ...p, cards: { ...p.cards, [id]: clampFoil({ ...foilFor(p, id), ...patch }) } });
    },
    /** Reset the shared settings to the defaults, or drop a card's override so it follows the shared ones. */
    reset(id: string | null) {
      const p = get();
      if (id === null) write({ ...p, all: { ...DEFAULT_FOIL } });
      else { const { [id]: _drop, ...rest } = p.cards; write({ ...p, cards: rest }); }
    },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
export const holo = createHoloStore();

export const useHoloPrefs = (): HoloPrefs => useSyncExternalStore(holo.subscribe, holo.get, () => defaultHolo());
/** What one card uses, live. */
export function useCardFoil(id: string): FoilSettings {
  const p = useHoloPrefs();
  return foilFor(p, id);
}

/** [on, set]: the shared on/off, for pages that only need a switch (the Baton roster). Same saved setting as Preferences, Look and feel. */
export function useHoloFoil(): [boolean, (on: boolean) => void] {
  return [useHoloPrefs().all.enabled, (on) => holo.set(null, { enabled: on })];
}
