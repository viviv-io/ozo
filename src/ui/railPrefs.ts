// The rail's own settings, saved per machine (localStorage): its width (an icons-only width at the narrow end), which
// groups are folded, and the pinned pages in order. One small store so the rail, its right-click menu and the ⌘K
// commands share it. No React here; the rail reads it with useSyncExternalStore.

export const RAIL_WIDTH = { min: 180, max: 360, collapsed: 60, default: 216 } as const;
export const RAIL_BOUNDS = { min: RAIL_WIDTH.min, max: RAIL_WIDTH.max, collapsed: RAIL_WIDTH.collapsed };
export const PINNED_GROUP = 'Pinned';
const KEY = 'ozo.rail';

export interface RailState { width: number; folded: string[]; pins: string[] }
const DEFAULTS: RailState = { width: RAIL_WIDTH.default, folded: [], pins: [] };

const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);

/** A saved state, cleaned: unknown or broken values fall back to the defaults. */
export function parseRail(raw: string | null): RailState {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<RailState> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULTS };
    const w = Number(v.width);
    const width = !Number.isFinite(w) ? DEFAULTS.width : w <= RAIL_WIDTH.collapsed ? RAIL_WIDTH.collapsed : Math.min(RAIL_WIDTH.max, Math.max(RAIL_WIDTH.min, Math.round(w)));
    return { width, folded: strings(v.folded), pins: strings(v.pins) };
  } catch { return { ...DEFAULTS }; }
}

export const isIcons = (s: RailState) => s.width <= RAIL_WIDTH.collapsed;
export const withWidth = (s: RailState, width: number): RailState => ({ ...s, width });
export const withFold = (s: RailState, group: string, open: boolean): RailState => ({ ...s, folded: open ? s.folded.filter((g) => g !== group) : [...new Set([...s.folded, group])] });
export const withPin = (s: RailState, path: string, on: boolean): RailState => ({ ...s, pins: on ? (s.pins.includes(path) ? s.pins : [...s.pins, path]) : s.pins.filter((p) => p !== path) });
export const withPins = (s: RailState, pins: string[]): RailState => ({ ...s, pins: strings(pins) });
/** The group holding the current page opens itself (its own group, never the Pinned copy). */
export const openFor = (s: RailState, group: string | undefined): RailState => (group && s.folded.includes(group) ? withFold(s, group, true) : s);

const store = typeof localStorage === 'undefined' ? null : localStorage;
let state = parseRail(store?.getItem(KEY) ?? null);
const subs = new Set<() => void>();

export const rail = {
  get: (): RailState => state,
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  set(next: RailState) {
    if (next === state) return;
    state = next;
    try { store?.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or blocked: keep it for this visit */ }
    subs.forEach((f) => f());
  },
  width: (w: number) => rail.set(withWidth(state, w)),
  fold: (group: string, open: boolean) => rail.set(withFold(state, group, open)),
  pin: (path: string, on: boolean) => rail.set(withPin(state, path, on)),
  pins: (pins: string[]) => rail.set(withPins(state, pins)),
  openFor: (group: string | undefined) => rail.set(openFor(state, group)),
};
