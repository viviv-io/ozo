// The cheat-sheet dock's state, per machine (no React needed to change it): open, where it docks, how big, which
// sheet (null follows the page), and a param to scroll to ("Explain this knob").
import type { DockSide, DockState } from 'maia-ui';

export interface SheetsState { open: boolean; side: DockSide; state: DockState; at?: { x: number; y: number }; sheet: string | null; focus: string | null }
const KEY = 'ozo.sheets.v1';
const DEFAULT: SheetsState = { open: false, side: 'right', state: 'open', sheet: null, focus: null };
const G = globalThis as { __ozoSheets?: { v: SheetsState; subs: Set<() => void> } };
const s = G.__ozoSheets ??= {
  v: (() => { try { const { side, state, at } = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return { ...DEFAULT, ...(side && { side }), ...(state && { state }), ...(at && { at }) }; } catch { return DEFAULT; } })(),
  subs: new Set(),
};

export const sheets = {
  get: () => s.v,
  set(p: Partial<SheetsState>) {
    s.v = { ...s.v, ...p };
    try { localStorage.setItem(KEY, JSON.stringify({ side: s.v.side, state: s.v.state, at: s.v.at })); } catch { /* memory only */ }
    for (const f of s.subs) f();
  },
  toggle() { sheets.set({ open: !s.v.open, focus: null, sheet: s.v.open ? s.v.sheet : null }); },
  open(sheet: string | null, focus: string | null = null) { sheets.set({ open: true, sheet, focus, state: s.v.state === 'tab' ? 'open' : s.v.state }); },
  subscribe(f: () => void) { s.subs.add(f); return () => { s.subs.delete(f); }; },
};
