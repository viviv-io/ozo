// The one global "Experimental · 4D" switch: on by default across ozo, remembered per machine (localStorage), shared by
// every engine's Space panel, Setup and the shortcut. Owner, 6 Dec 2026: "maybe an experimental on by default and able
// to be turned off, but made noticeable".
export const FOUR_D_KEY = 'ozo.space.4d';
export const FOUR_D_LABEL = 'Experimental · 4D';
/** The shortcut (registered with the app's shortcut registry when it is there). */
export const FOUR_D_KEYS = ['Mod+Alt+4'] as const;

type G = { __ozoSpace4d?: { on: boolean; subs: Set<(on: boolean) => void> } };
const g = globalThis as G;

function read(): boolean {
  try { return globalThis.localStorage?.getItem(FOUR_D_KEY) !== 'off'; } catch { return true; }
}
const state = (g.__ozoSpace4d ??= { on: read(), subs: new Set() });

export const fourDOn = (): boolean => state.on;

export function setFourD(on: boolean): void {
  state.on = on;
  try { globalThis.localStorage?.setItem(FOUR_D_KEY, on ? 'on' : 'off'); } catch { /* private mode: this session only */ }
  for (const f of state.subs) f(on);
}

export const toggleFourD = (): void => setFourD(!state.on);

export function onFourD(f: (on: boolean) => void): () => void {
  state.subs.add(f);
  return () => { state.subs.delete(f); };
}
