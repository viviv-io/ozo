// The top rail's setting, saved per machine (localStorage): where the rail shows. 'command' is the default: on the
// Command places (every place in src/railMap.ts) and nowhere else; 'everywhere' adds it to every page (the left rail stays
// either way); 'off' hides it. One small store, read with useSyncExternalStore, so Preferences and the rail agree.

export type TopRailMode = 'command' | 'everywhere' | 'off';
export const TOP_RAIL_MODES: readonly TopRailMode[] = ['command', 'everywhere', 'off'];
const KEY = 'ozo.toprail';

/** A saved value, cleaned: anything unknown is the default. */
export function parseTopRail(raw: string | null): TopRailMode {
  try { const v = JSON.parse(raw ?? 'null') as { mode?: unknown } | null; return TOP_RAIL_MODES.find((m) => m === v?.mode) ?? 'command'; } catch { return 'command'; }
}

/** Whether the rail shows: `onMap` is whether the page belongs to a place in the route map. */
export const showsRail = (mode: TopRailMode, onMap: boolean): boolean => mode === 'everywhere' || (mode === 'command' && onMap);

const store = typeof localStorage === 'undefined' ? null : localStorage;
let mode = parseTopRail(store?.getItem(KEY) ?? null);
const subs = new Set<() => void>();

export const topRail = {
  get: (): TopRailMode => mode,
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  set(next: TopRailMode) {
    if (next === mode) return;
    mode = next;
    try { store?.setItem(KEY, JSON.stringify({ mode })); } catch { /* storage full or blocked: keep it for this visit */ }
    subs.forEach((f) => f());
  },
};
