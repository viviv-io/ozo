// ozo's themes on maia-ui's theme system (maia-ui docs/themes.md). ozo adds its brand default, viviv dark, and keeps the
// choices on this machine (localStorage 'ozo:theme': global, per-engine overrides, imported schemes, wire prefs).
// The global theme is written on <html>; an engine page wraps itself in <EngineTheme engine="…"> for its own.
import { applyTheme, createThemeStore, resolveThemeId, ThemeRegistry, MAIA_DARK, SCHEMES, TRACK_COUNT, type Theme, type ThemeSpec } from 'maia-ui';

/** viviv dark: maia's ground and ink with viviv's ecto blue as the accent and the viviv spectrum leading the clip palette
 *  (the first seven are the Timeline's area colours, so the default look of every view stays as it was). */
export const VIVIV_DARK: ThemeSpec = {
  id: 'viviv-dark', name: 'viviv dark', type: 'dark', family: 'viviv',
  palette: {
    bg: '#040405', bgAlt: '#0c0c0f', overlay: '#141418', fg: '#f6f6f3', accent: '#7cf3ff', accent2: '#a99bff',
    red: '#ff8f8f', orange: '#ffb2b0', yellow: '#ffd59a', green: '#8affc1', cyan: '#7cf3ff', blue: '#8fd0ff', purple: '#a99bff', pink: '#ff8fd6',
    track: ['#7cf3ff', '#8fd0ff', '#a99bff', '#d39cf2', '#ff8fd6', '#ffb2b0', '#ffd59a', '#8affc1', '#c8f08a', '#7fe0d0', '#8fb3ff', '#ff9b9b'],
  },
};
export const DEFAULT_THEME = VIVIV_DARK.id;
export const APP_ID = 'ozo';

export const store = createThemeStore(typeof localStorage === 'undefined' ? null : localStorage, 'ozo:theme');

/** viviv dark first, then maia's bundled schemes, then the user's imports. */
export const registry = new ThemeRegistry([VIVIV_DARK, ...SCHEMES, MAIA_DARK]);
const addCustom = () => store.get().custom.forEach((s) => registry.has(s.id) || registry.add(s));
addCustom();

const has = (id: string) => registry.has(id);
export function themeFor(engine?: string): { theme: Theme; source: string } {
  const prefs = store.get();
  const { id, source } = resolveThemeId(prefs, { app: APP_ID, engine }, has, DEFAULT_THEME);
  return { theme: registry.get(id)!, source };
}
export const globalTheme = () => themeFor().theme;

/** A clip / track colour from the global theme as hex (for canvas and WebGL, which can't read CSS variables). */
export const trackHex = (i: number, theme: Theme = globalTheme()) =>
  theme.colors[`track.${((i % TRACK_COUNT) + TRACK_COUNT) % TRACK_COUNT}` as keyof Theme['colors']];

/** Install the global theme on <html> and keep it current; `preview` shows a theme until cleared (null). */
let undo: (() => void) | null = null;
let previewId: string | null = null;
function paint() {
  if (typeof document === 'undefined') return;
  undo?.();
  const t = (previewId && registry.get(previewId)) || globalTheme();
  undo = applyTheme(document.documentElement, t);
  listeners.forEach((f) => f(t));
}
const listeners = new Set<(t: Theme) => void>();
/** Called with the painted global theme whenever it changes (for views that bake colours, like the Timeline's WebGL). */
export const onGlobalTheme = (f: (t: Theme) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function previewGlobal(id: string | null) { previewId = id; paint(); }
let booted = false;
export function bootTheme() {
  addCustom(); paint();
  if (booted) return;
  booted = true;
  store.subscribe(() => { addCustom(); paint(); });
}
