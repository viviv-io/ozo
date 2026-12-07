// The pops panel's list, pure (tested): every pop from the registry (pops.library()), pinned ones first in the order
// they were pinned, the rest by name; a search over name, line and keywords. Pins are kept per machine.
import type { PopListing } from './registry';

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

/** The glyph a pop shows: its own, else its engine's (the title's first word, when that engine has a glyph), else 'pop'. */
export function popGlyph(p: PopListing, hasEngine: (name: string) => boolean): string {
  if (p.glyph) return p.glyph;
  const first = p.title.split(/[\s·]+/)[0]?.toLowerCase() ?? '';
  return hasEngine(first) ? `engine:${first}` : 'pop';
}

export interface PopSection { id: 'pinned' | 'tools' | 'effects'; title: string; rows: PopListing[] }

/** The panel's sections: Pinned (in pin order), Tools (the rest that are not effects), Effects (kerek's effect pops,
 *  keyword 'effect'); empty sections left out. */
export function popSections(all: readonly PopListing[], pins: readonly string[], query = ''): PopSection[] {
  const rows = popRows(all, pins, query);
  const fx = (p: PopListing) => (p.keywords ?? []).includes('effect');
  const out: PopSection[] = [
    { id: 'pinned', title: 'Pinned', rows: rows.filter((r) => pins.includes(r.id)) },
    { id: 'tools', title: 'Tools', rows: rows.filter((r) => !pins.includes(r.id) && !fx(r)) },
    { id: 'effects', title: 'Effects', rows: rows.filter((r) => !pins.includes(r.id) && fx(r)) },
  ];
  return out.filter((s) => s.rows.length);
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
