// ozo's sheet catalogue: which sheets exist, which one a page shows, and how each is built from the engines' params,
// their checked notes, the page sheets and the shortcut registry.
import { INSTRUMENTS } from '../instruments/registry';
import type { Registry } from '../shortcuts/registry';
import { paramsFor } from './engines';
import { PAGE_SHEETS } from './pages';
import { buildEngineSheet, buildShortcutSheet, type EngineNotes, type Sheet, type ShortcutLike } from './sheet';

/** An engine's code id to its sheet id (the registry id). */
export const sheetIdFor = (engineId: string) => `engine:${engineId === 'chip-keys' ? 'pipip' : engineId}`;

export interface SheetEntry { id: string; title: string; group: 'Help' | 'Pages' | 'Engines' }
export const SHEET_LIST: readonly SheetEntry[] = [
  { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'Help' },
  ...Object.entries(PAGE_SHEETS).map(([p, s]) => ({ id: `page:${p}`, title: s.title, group: 'Pages' as const })),
  ...INSTRUMENTS.map((d) => ({ id: `engine:${d.id}`, title: `${d.name} · ${d.subtitle.toLowerCase()}`, group: 'Engines' as const })),
];

/** The sheet a page shows by default. */
export function sheetForRoute(path: string, sub: string): string {
  if (path === '/instruments') { const id = sub.split('/')[1]; if (id && INSTRUMENTS.some((d) => d.id === id)) return `engine:${id}`; }
  return PAGE_SHEETS[path] ? `page:${path}` : 'shortcuts';
}

const notesCache = new Map<string, EngineNotes | null>();
async function notesFor(id: string): Promise<EngineNotes | null> {
  if (notesCache.has(id)) return notesCache.get(id)!;
  let n: EngineNotes | null = null;
  try { n = (await import(`./notes/${id}.json`)).default as EngineNotes; } catch { n = null; }
  notesCache.set(id, n);
  return n;
}

const asShortcut = (reg: Registry) => (c: ReturnType<Registry['list']>[number]): ShortcutLike => ({ id: c.id, label: c.label, keys: reg.keysOf(c.id).join('  '), description: c.description, scope: c.scope });

export async function loadSheet(id: string, reg: Registry): Promise<Sheet> {
  if (id.startsWith('engine:')) {
    const eid = id.slice(7);
    const def = INSTRUMENTS.find((d) => d.id === eid);
    const params = await paramsFor(eid);
    return buildEngineSheet({
      id, title: def?.name ?? eid, subtitle: def?.subtitle, about: def?.about, params, notes: await notesFor(eid),
      shortcuts: reg.list((c) => c.scope === 'engine' || c.page === '/instruments').map(asShortcut(reg)),
    });
  }
  if (id.startsWith('page:')) {
    const path = id.slice(5), ps = PAGE_SHEETS[path];
    const cmds = reg.list((c) => c.scope === `page:${path}` || c.page === path || (path === '/pipip' && c.scope === 'tracker') || ((path === '/instruments' || path === '/keys') && c.scope === 'engine'));
    const s = buildShortcutSheet(id, ps?.title ?? path, cmds.map(asShortcut(reg)), ps?.overview);
    return { ...s, tips: ps?.tips ?? [] };
  }
  return buildShortcutSheet('shortcuts', 'Keyboard shortcuts', reg.list().map(asShortcut(reg)), 'Every key in ozo, by where it works. Keys marked as yours can be rebound; the rest are fixed by their page.');
}
