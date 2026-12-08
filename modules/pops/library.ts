// The pops panel's list, pure (tested): every pop from the registry (pops.library()), pinned ones first in the order
// they were pinned, the rest by name; a search over name, line and keywords. Pins are kept per machine.
import { generatedGlyph } from './glyphGen';
import type { PopCategory, PopListing } from './registry';

export const PINS_KEY = 'ozo.pops.pins.v1';
export const SIDE_KEY = 'ozo.pops.panel.v1';

export function popRows(all: readonly PopListing[], pins: readonly string[], query = ''): PopListing[] {
  const q = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (p: PopListing) => { const t = [p.title, p.line, p.id, ...(p.keywords ?? [])].join(' ').toLowerCase(); return q.every((w) => t.includes(w)); };
  const rows = all.filter(hit);
  const pinned = pins.map((id) => rows.find((r) => r.id === id)).filter((r): r is PopListing => !!r);
  const rest = rows.filter((r) => !pins.includes(r.id)).sort((a, b) => a.title.localeCompare(b.title));
  return [...pinned, ...rest];
}

export function togglePin(pins: readonly string[], id: string): string[] {
  return pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
}

export function readPins(raw: string | null): string[] {
  try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : []; } catch { return []; }
}

/** The glyph a pop shows: its own (hand-made, always first), else its engine's (the title's first word, when that engine
 *  has a glyph), else one generated from its words (glyphGen.ts: 'gen:<motif>.<accent>.<corner>', the same every run). */
export function popGlyph(p: PopListing, hasEngine: (name: string) => boolean): string {
  if (p.glyph) return p.glyph;
  const first = p.title.split(/[\s·]+/)[0]?.toLowerCase() ?? '';
  return hasEngine(first) ? `engine:${first}` : generatedGlyph(p);
}

export interface PopGroup { id: string; title: string; rows: PopListing[] }
export interface PopSection { id: 'pinned' | 'tools' | 'effects'; title: string; rows: PopListing[]; /** Effects only: the rows split by category, in the families' order. */ groups?: PopGroup[] }
export interface PopFilter { query?: string; /** Effect category ids to show (empty or missing: all). Tools and Pinned are not filtered by it. */ categories?: readonly string[] }

const isFx = (p: PopListing) => (p.keywords ?? []).includes('effect');
export const UNSORTED: PopCategory = { id: 'other', label: 'Other', order: 999 };

/** Rows split by category: groups in category order (Other last), rows keep their order inside. */
export function groupByCategory(rows: readonly PopListing[]): PopGroup[] {
  const by = new Map<string, { cat: PopCategory; rows: PopListing[] }>();
  for (const r of rows) {
    const cat = r.category ?? UNSORTED;
    let g = by.get(cat.id);
    if (!g) by.set(cat.id, g = { cat, rows: [] });
    g.rows.push(r);
  }
  return [...by.values()].sort((a, b) => a.cat.order - b.cat.order).map((g) => ({ id: g.cat.id, title: g.cat.label, rows: g.rows }));
}

/** The category filter chips: every category among the effects that match the search, with its count, in order. A chip that is
 *  on stays even at zero so it can be switched off. */
export function categoryChips(all: readonly PopListing[], pins: readonly string[], query = '', selected: readonly string[] = []): { id: string; label: string; count: number; on: boolean }[] {
  const cats = new Map<string, PopCategory>();
  for (const r of all) if (isFx(r)) cats.set((r.category ?? UNSORTED).id, r.category ?? UNSORTED);
  const counts = new Map<string, number>();
  for (const r of popRows(all, pins, query)) if (!pins.includes(r.id) && isFx(r)) { const id = (r.category ?? UNSORTED).id; counts.set(id, (counts.get(id) ?? 0) + 1); }
  return [...cats.values()].sort((a, b) => a.order - b.order)
    .map((c) => ({ id: c.id, label: c.label, count: counts.get(c.id) ?? 0, on: selected.includes(c.id) }))
    .filter((c) => c.count > 0 || c.on);
}

/** The panel's sections: Pinned (in pin order), Tools (the rest that are not effects), Effects (kerek's effect pops,
 *  keyword 'effect', grouped by category; the category chips narrow them, the search narrows everything); empty sections left out. */
export function popSections(all: readonly PopListing[], pins: readonly string[], filter: PopFilter | string = {}): PopSection[] {
  const f: PopFilter = typeof filter === 'string' ? { query: filter } : filter;
  const rows = popRows(all, pins, f.query ?? '');
  const cats = f.categories ?? [];
  const fxRows = rows.filter((r) => !pins.includes(r.id) && isFx(r) && (!cats.length || cats.includes((r.category ?? UNSORTED).id)));
  const out: PopSection[] = [
    { id: 'pinned', title: 'Pinned', rows: rows.filter((r) => pins.includes(r.id)) },
    { id: 'tools', title: 'Tools', rows: rows.filter((r) => !pins.includes(r.id) && !isFx(r)) },
    { id: 'effects', title: 'Effects', rows: fxRows, groups: groupByCategory(fxRows) },
  ];
  return out.filter((s) => s.rows.length);
}

export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Collapsed group ids and chosen category chips, kept per machine. */
export const COLLAPSED_KEY = 'ozo.pops.collapsed.v1';
export const CATEGORIES_KEY = 'ozo.pops.categories.v1';
export function readIds(raw: string | null): string[] {
  try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 64) : []; } catch { return []; }
}

/** The panel's name for the place every engine, effect and pop can be browsed. A placeholder (the owner, 7 Dec 2026: "most of
 *  these are free, it's more of a toolbag or some other name"); the public name is decided in one later pass, so the
 *  panel and its strip read it from here and nowhere else. The page and route are still called the marketplace. */
export const TOOLBAG_LABEL = 'Toolbag';

export const SOUND_KEY = 'ozo.pops.sound.v1';

/** Moves every saved pop to the side panel (once: the caller keeps a flag). `raw` is the dock deck's saved layout
 *  (maia-ui dockDeck, 'ozo.dock.v1'); only the given ids move, on every page, and their open state is kept. Returns the
 *  new text, or null when there is nothing to change. */
export function moveDockToPanel(raw: string | null, ids: readonly string[]): string | null {
  if (!raw) return null;
  let v: { pages?: Record<string, { items?: Record<string, { side?: string }> }> };
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || !v.pages) return null;
  let changed = false;
  for (const page of Object.values(v.pages)) {
    for (const [id, it] of Object.entries(page?.items ?? {})) {
      if (ids.includes(id) && it && it.side !== 'panel') { it.side = 'panel'; changed = true; }
    }
  }
  return changed ? JSON.stringify(v) : null;
}
