// The Web stuff rail's model, with no Node imports so the Command center page can use it too (see index.ts).
export interface RailItem { id: string; url: string; title: string; group: string }
export interface RailStore { version: 1; items: RailItem[]; folded: string[] }

export const GROUPS = ['Sites', 'Cloudflare', 'Docs', 'Other'] as const;
export const empty = (): RailStore => ({ version: 1, items: [], folded: [] });

const web = (u: string) => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:'; } catch { return false; } };

/** The same page whatever the case of the host or a trailing slash (hash routes stay apart). */
export function key(raw: string): string {
  try {
    const u = new URL(raw);
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    if (path === '/') path = '';
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}${u.hash}`;
  } catch { return raw; }
}

/** Where a page belongs when docked without a group (as in RailLogic.swift's guessGroup). */
export function guessGroup(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { return 'Other'; }
  const h = u.hostname.toLowerCase(), port = Number(u.port || 0);
  if (h === 'dash.cloudflare.com' || h.endsWith('.cloudflare.com') || h === 'cloudflare.com') return h.startsWith('developers.') ? 'Docs' : 'Cloudflare';
  if ([1111, 1112, 1113].includes(port) || h.startsWith('docs.') || h.startsWith('developer.') || h.startsWith('developers.')) return 'Docs';
  if (h === 'viviv.io' || h.endsWith('.viviv.io') || h.endsWith('.pages.dev')) return 'Sites';
  if ((h === '127.0.0.1' || h === 'localhost' || h.endsWith('.ts.net')) && [5847, 47137, 4377, 8757].includes(port)) return 'Sites';
  return 'Other';
}

export function groupOrder(s: RailStore): string[] {
  const out: string[] = [...GROUPS];
  for (const i of s.items) if (!out.includes(i.group)) out.push(i.group);
  return out;
}
export function grouped(s: RailStore): { group: string; items: RailItem[] }[] {
  return groupOrder(s).map((group) => ({ group, items: s.items.filter((i) => i.group === group) })).filter((g) => g.items.length > 0);
}
export const itemFor = (s: RailStore, url: string) => s.items.find((i) => key(i.url) === key(url));

/** A file's contents → a rail; anything unreadable is null (never treated as an empty rail to save over). */
export function parse(text: string): RailStore | null {
  try {
    const j = JSON.parse(text) as Partial<RailStore>;
    if (!j || typeof j !== 'object' || !Array.isArray(j.items)) return null;
    const items = j.items.filter((i): i is RailItem => !!i && typeof i.id === 'string' && typeof i.url === 'string' && web(i.url))
      .map((i) => ({ id: i.id, url: i.url, title: typeof i.title === 'string' ? i.title : i.url, group: typeof i.group === 'string' && i.group ? i.group : guessGroup(i.url) }));
    return { version: 1, items, folded: Array.isArray(j.folded) ? j.folded.filter((g): g is string => typeof g === 'string') : [] };
  } catch { return null; }
}

// ---- changes (each returns a new rail) ----

const insertEnd = (items: RailItem[], it: RailItem) => {
  const last = items.map((i) => i.group).lastIndexOf(it.group);
  const out = [...items];
  out.splice(last === -1 ? out.length : last + 1, 0, it);
  return out;
};

export function dock(s: RailStore, url: string, title = '', group?: string, id: string = crypto.randomUUID()): RailStore {
  if (!web(url)) throw new Error('only http and https links can be docked');
  const had = itemFor(s, url);
  if (had) {
    let next: RailStore = { ...s, items: s.items.map((i) => (i.id === had.id && title ? { ...i, title } : i)) };
    if (group && group !== had.group) next = move(next, had.id, null, group);
    return next;
  }
  const g = group || guessGroup(url);
  const t = title.trim() || (() => { try { return new URL(url).host; } catch { return url; } })();
  return { ...s, items: insertEnd(s.items, { id, url, title: t, group: g }) };
}
export const undock = (s: RailStore, id: string): RailStore => ({ ...s, items: s.items.filter((i) => i.id !== id) });
export function rename(s: RailStore, id: string, title: string): RailStore {
  const t = title.trim();
  return t ? { ...s, items: s.items.map((i) => (i.id === id ? { ...i, title: t } : i)) } : s;
}
/** Alt+ArrowUp / Alt+ArrowDown: one place inside its group; unchanged at the edge. */
export function step(s: RailStore, id: string, d: number): RailStore {
  const it = s.items.find((i) => i.id === id);
  if (!it) return s;
  const idx = s.items.map((i, n) => (i.group === it.group ? n : -1)).filter((n) => n >= 0);
  const at = idx.findIndex((n) => s.items[n]!.id === id);
  const to = at + d;
  if (to < 0 || to >= idx.length) return s;
  const items = [...s.items];
  [items[idx[at]!], items[idx[to]!]] = [items[idx[to]!]!, items[idx[at]!]!];
  return { ...s, items };
}
/** A drag: before `target` (taking its group), or at the end of `group`. */
export function move(s: RailStore, id: string, target: string | null, group?: string): RailStore {
  const it = s.items.find((i) => i.id === id);
  if (!it || id === target) return s;
  const rest = s.items.filter((i) => i.id !== id);
  const j = target ? rest.findIndex((i) => i.id === target) : -1;
  if (j >= 0) { const items = [...rest]; items.splice(j, 0, { ...it, group: rest[j]!.group }); return { ...s, items }; }
  return { ...s, items: insertEnd(rest, { ...it, group: group || it.group }) };
}
/** A group's new order from a ReorderList (ids of that group only); the other groups stay where they are. */
export function reorderGroup(s: RailStore, group: string, ids: string[]): RailStore {
  const mine = s.items.filter((i) => i.group === group);
  const byId = new Map(mine.map((i) => [i.id, i]));
  const ordered = ids.map((id) => byId.get(id)).filter((i): i is RailItem => !!i);
  for (const i of mine) if (!ids.includes(i.id)) ordered.push(i);
  let n = 0;
  return { ...s, items: s.items.map((i) => (i.group === group ? ordered[n++]! : i)) };
}
export const toggleFold = (s: RailStore, g: string): RailStore => ({ ...s, folded: s.folded.includes(g) ? s.folded.filter((x) => x !== g) : [...s.folded, g] });


export type Change =
  | { op: 'dock'; url: string; title?: string; group?: string }
  | { op: 'undock'; id: string }
  | { op: 'rename'; id: string; title: string }
  | { op: 'step'; id: string; by: number }
  | { op: 'move'; id: string; before?: string | null; group?: string }
  | { op: 'reorder'; group: string; ids: string[] }
  | { op: 'fold'; group: string };

