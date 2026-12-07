// The Agents place's Live view: pure helpers for the Roster Board (design pass starfield-agents, variant A). Rows come from
// modules/baton (one per claimed job); this groups them by machine, counts them by status for the filter band, and
// splits a long list into what shows and what folds under "Show the Rest".
import type { AgentRow } from './api';

export type Band = 'all' | 'working' | 'waiting' | 'blocked' | 'stale';
export const BANDS: readonly { id: Band; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'working', label: 'Working' }, { id: 'waiting', label: 'Waiting' }, { id: 'blocked', label: 'Blocked' }, { id: 'stale', label: 'Stale' },
];
/** How many rows a card shows before the rest fold. */
export const SHOWN = 3;

/** A row's band: stale wins (quiet for 2 hours); a row with no status line yet counts as working (it is claimed). */
export function bandOf(r: Pick<AgentRow, 'stale' | 'status'>): Exclude<Band, 'all'> | 'done' {
  if (r.stale) return 'stale';
  if (r.status === 'done') return 'done';
  return r.status ?? 'working';
}

export function bandCounts(rows: readonly AgentRow[]): Record<Band, number> {
  const c: Record<Band, number> = { all: rows.length, working: 0, waiting: 0, blocked: 0, stale: 0 };
  for (const r of rows) { const b = bandOf(r); if (b !== 'done') c[b]++; }
  return c;
}

export const filterBand = (rows: readonly AgentRow[], band: Band): AgentRow[] => (band === 'all' ? [...rows] : rows.filter((r) => bandOf(r) === band));

/** "host:pc" or "pc" to "pc". */
export const hostId = (h: string) => h.replace(/^host:/, '') || 'any';

/** Rows by machine, in the order pc, mini, any, then anything else; machines with no rows are left out. */
export function byHost(rows: readonly AgentRow[]): { host: string; rows: AgentRow[] }[] {
  const order = ['pc', 'mini', 'any'];
  const hosts = [...new Set(rows.map((r) => hostId(r.host)))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  return hosts.map((host) => ({ host, rows: rows.filter((r) => hostId(r.host) === host) }));
}

/** What a card shows and what folds; the rest folds only when it is more than one row (never hide a single row). */
export function fold<T>(items: readonly T[], shown = SHOWN): { head: T[]; rest: T[] } {
  if (items.length <= shown + 0) return { head: [...items], rest: [] };
  return { head: items.slice(0, shown), rest: items.slice(shown) };
}
