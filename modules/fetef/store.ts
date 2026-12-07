// fetef's state in the browser: open or closed (the overlay), the query it opens with, and what it remembers per
// machine (localStorage): picks (for Recent and habits), pins, macros and the macro being recorded. On globalThis, so a
// hot update keeps it; plain subscribe/version, so any module can open fetef without importing React.
import type { Macro, Step, Use } from './core';
import { noteUse } from './core';
import type { Design } from './designs';

interface Saved { uses: Record<string, Use>; pins: string[]; macros: Macro[] }
interface State extends Saved { open: boolean; q: string; scope: string | null; draft: Step[] | null }
const KEY = 'ozo.fetef.v1';
const MAX_USES = 300;

function load(): Saved {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return { uses: j.uses ?? {}, pins: Array.isArray(j.pins) ? j.pins : [], macros: Array.isArray(j.macros) ? j.macros : [] };
  } catch { return { uses: {}, pins: [], macros: [] }; }
}

const G = globalThis as { __ozoFetef?: { s: State; subs: Set<() => void>; v: number } };
const box = G.__ozoFetef ??= { s: { ...(typeof localStorage === 'undefined' ? { uses: {}, pins: [], macros: [] } : load()), open: false, q: '', scope: null, draft: null }, subs: new Set(), v: 0 };

function set(p: Partial<State>, persist = false) {
  box.s = { ...box.s, ...p }; box.v++;
  if (persist) { try { localStorage.setItem(KEY, JSON.stringify({ uses: box.s.uses, pins: box.s.pins, macros: box.s.macros })); } catch { /* private mode */ } }
  box.subs.forEach((f) => f());
}

export const fetef = {
  get: (): State => box.s,
  subscribe: (f: () => void) => { box.subs.add(f); return () => { box.subs.delete(f); }; },
  version: () => box.v,
  open: (q = '', scope: string | null = null) => set({ open: true, q, scope }),
  close: () => set({ open: false }),
  toggle: () => set({ open: !box.s.open, q: '', scope: null }),
  setQ: (q: string) => set({ q }),
  setScope: (scope: string | null) => set({ scope }),
  /** A pick: remembered for Recent and habits (the newest 300 are kept). */
  used(id: string) {
    const uses = { ...box.s.uses, [id]: noteUse(box.s.uses[id], Date.now()) };
    const keep = Object.entries(uses).sort((a, b) => b[1].t - a[1].t).slice(0, MAX_USES);
    set({ uses: Object.fromEntries(keep) }, true);
  },
  pinned: (id: string) => box.s.pins.includes(id),
  togglePin(id: string) { set({ pins: box.s.pins.includes(id) ? box.s.pins.filter((x) => x !== id) : [id, ...box.s.pins].slice(0, 40) }, true); },
  forget() { set({ uses: {} }, true); },
  /* Macros */
  startDraft: () => set({ draft: [] }),
  addStep: (s: Step) => set({ draft: [...(box.s.draft ?? []), s] }),
  dropDraft: () => set({ draft: null }),
  saveDraft(name: string): Macro | null {
    const steps = box.s.draft ?? [];
    if (!steps.length || !name.trim()) return null;
    const m: Macro = { id: `${Date.now().toString(36)}`, name: name.trim(), steps };
    set({ macros: [m, ...box.s.macros], draft: null }, true);
    return m;
  },
  deleteMacro(id: string) { set({ macros: box.s.macros.filter((m) => m.id !== id), pins: box.s.pins.filter((p) => p !== `macro:${id}`) }, true); },
};

/** Open fetef from anywhere (the command station, the HUD, a page button). */
export const openFetef = (q = '', scope: string | null = null) => fetef.open(q, scope);

/* Designs waiting for a pick (GET /api/fetef/designs, dev server only). Shared by the HUD chip and fetef's empty view.
   Refreshed when either asks (fetef opening, the window getting focus, every few minutes while the HUD is mounted). */
const D = globalThis as { __ozoDesigns?: { list: Design[]; at: number; subs: Set<() => void>; v: number } };
const dbox = D.__ozoDesigns ??= { list: [], at: 0, subs: new Set(), v: 0 };
export const designs = {
  list: (): Design[] => dbox.list,
  subscribe: (f: () => void) => { dbox.subs.add(f); return () => { dbox.subs.delete(f); }; },
  version: () => dbox.v,
  async refresh(maxAgeMs = 15_000): Promise<void> {
    if (!__OZO_DEV__ || Date.now() - dbox.at < maxAgeMs) return;
    dbox.at = Date.now();
    try {
      const r = await fetch('/api/fetef/designs');
      if (!r.ok) return;
      const j = (await r.json()) as { designs?: Design[] };
      dbox.list = j.designs ?? []; dbox.v++; dbox.subs.forEach((f) => f());
    } catch { /* not the dev server, or it is down: keep what we had */ }
  },
};
/** Opens the top design (blocking first, then oldest) in a new tab of this browser. Never brings another app forward. */
export function openNextDesign(): boolean {
  const d = dbox.list[0];
  if (!d) return false;
  window.open(d.url, '_blank', 'noopener');
  return true;
}
