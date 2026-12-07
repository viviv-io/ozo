// ozo fm's page layout choices (7 Dec 2026, from the owner's design-pass picks): one player bar and one drawer (fm-layout A),
// the bar's controls (fm-controls: C "Two tiers" the default, B "Play, keep, Steer" an option) and where kekek, the
// jam keys, docks (fm-kekek-dock: C "Floating with snap" the default, A "Under the controls" an option). Every pick
// ships as a choice in Settings, the default first; the listener's choice is kept in this browser.
// kekek's floating dock only ever sits in a corner: a drop anywhere else snaps to the nearest one (nearestCorner), and
// the page keeps every corner clear of the player bar and the drawer (main.tsx measures them; fm.css places the zones).

export type ControlsStyle = 'C' | 'B';
export type KekekDock = 'C' | 'A';
export type DrawerTab = 'listen' | 'stations' | 'keep' | 'settings';

/** The choices, the default first. */
export const CONTROLS_STYLES: readonly { id: ControlsStyle; name: string; note: string }[] = [
  { id: 'C', name: 'Two tiers', note: 'Play, now playing, station and Keep on top; Sound unfolds the Steer pad, atmosphere and volume.' },
  { id: 'B', name: 'Play, keep, Steer', note: 'Only play, what is on and Keep; Steer opens one card with the rest.' },
];
export const KEKEK_DOCKS: readonly { id: KekekDock; name: string; note: string }[] = [
  { id: 'C', name: 'Floating', note: 'In a free corner (top right first); drag it to another corner and it snaps there.' },
  { id: 'A', name: 'Under the controls', note: 'Opens as part of the player, straight under the bar.' },
];
export const DRAWER_TABS: readonly { value: DrawerTab; label: string }[] = [
  { value: 'listen', label: 'Listen' }, { value: 'stations', label: 'Stations' }, { value: 'keep', label: 'Keep' }, { value: 'settings', label: 'Settings' },
];

export interface FmLayoutPrefs { controls: ControlsStyle; kekek: KekekDock }
export const DEFAULT_PREFS: FmLayoutPrefs = { controls: CONTROLS_STYLES[0]!.id, kekek: KEKEK_DOCKS[0]!.id };
const STORE = 'ozo.fm.layout.v1';

/** Read saved prefs; anything unknown falls back to the default. */
export function readPrefs(raw: string | null): FmLayoutPrefs {
  let v: Partial<Record<keyof FmLayoutPrefs, unknown>> = {};
  try { v = raw ? (JSON.parse(raw) as typeof v) : {}; } catch { /* broken: defaults */ }
  return {
    controls: CONTROLS_STYLES.some((s) => s.id === v.controls) ? (v.controls as ControlsStyle) : DEFAULT_PREFS.controls,
    kekek: KEKEK_DOCKS.some((s) => s.id === v.kekek) ? (v.kekek as KekekDock) : DEFAULT_PREFS.kekek,
  };
}
export function loadPrefs(): FmLayoutPrefs { try { return readPrefs(localStorage.getItem(STORE)); } catch { return { ...DEFAULT_PREFS }; } }
export function savePrefs(p: FmLayoutPrefs): void { try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { /* storage blocked */ } }

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
/** kekek's corners, the default first (the ⇆ button walks them in this order). */
export const CORNERS: readonly Corner[] = ['top-right', 'top-left', 'bottom-left', 'bottom-right'];

/** The corner nearest a panel whose top-left is at (x, y), size (w, h), in a (vw, vh) view (ties: top, right). */
export function nearestCorner(x: number, y: number, w: number, h: number, vw: number, vh: number): Corner {
  const right = x + w / 2 >= vw / 2;
  const bottom = y + h / 2 > vh / 2;
  return `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}` as Corner;
}
