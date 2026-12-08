// The stream tuned to an ozo fm station (modules/ozo-fm/stations.ts): which synced station it plays, how many of the
// station's sections (stops) have gone by since it tuned in, and Auto blend's next station: a neighbour on fm's genre
// map, never one of the last few. Pure (tested in stationTune.test.ts); the server's autopilot (pilot.ts) holds the
// state, and the broadcast page plays the station with fm's own StationDriver, crossfading on a bar boundary.
import { positionAt, stationById, stationSchedule, SYNCED, type StationDef } from '../ozo-fm/stations';
import { stopPoint } from '../ozo-fm/playlists';

/** A station's middle on the genre map: the mean of its stops' points. */
export function stationCentre(id: string): { x: number; y: number } | null {
  const s = stationSchedule(id); if (!s) return null;
  let x = 0, y = 0, n = 0;
  for (const sl of s.slots) { const p = stopPoint(sl.stop); if (p) { x += p.x; y += p.y; n++; } }
  return n ? { x: x / n, y: y / n } : null;
}

/** Synced stations only: the live ones are streams of their own, not something this stream can play. */
export const tunable = (id: string): boolean => stationById(id)?.kind === 'synced';

/** Sections (stops) the station has moved on since `at` (ms), by the shared clock. */
export function stopsSince(id: string, at: number, now: number): number {
  const s = stationSchedule(id); if (!s) return 0;
  const a = positionAt(s, at), b = positionAt(s, now), n = s.slots.length;
  return Math.max(0, (b.loop * n + b.slot.i) - (a.loop * n + a.slot.i));
}

/** Auto blend's next station: one of the three nearest on the genre map to `from`, never `from` or one of `recent`
 *  (unless nothing else is left). `r` in 0..1 picks among them. */
export function neighbour(from: string, recent: readonly string[], r: number, stations: readonly StationDef[] = SYNCED): string | null {
  const c = stationCentre(from);
  const far = (id: string) => { const p = stationCentre(id); return c && p ? Math.hypot(p.x - c.x, p.y - c.y) : Infinity; };
  const pool = stations.filter((s) => s.id !== from);
  const fresh = pool.filter((s) => !recent.includes(s.id));
  const ranked = (fresh.length ? fresh : pool).map((s) => ({ id: s.id, d: far(s.id) })).sort((a, b) => a.d - b.d).slice(0, 3);
  return ranked.length ? ranked[Math.min(ranked.length - 1, Math.floor(Math.max(0, Math.min(0.999, r)) * ranked.length))]!.id : null;
}

/** What Auto blend's moves read (autopilot.ts's settings). */
export interface MovePlan {
  moveBy: 'sections' | 'minutes'; every: number; hold: boolean; pool: readonly string[];
  order: 'neighbour' | 'shuffle' | 'custom'; custom: readonly string[]; dwell: Readonly<Record<string, number>>; jump: 'neighbour' | 'anywhere';
}

/** How long station `id` plays before Auto blend moves on: `every` times its dwell (sections or minutes). */
export const dwellFor = (p: MovePlan, id: string): number => p.every * (p.dwell[id] ?? 1);

/** Whether Auto blend moves on from `id`, counted from `from` (ms) to `now`: never while held; else by the station's
 *  sections (its stops on the shared clock) or by minutes. `sections` lets a test give the count. Pure (tested). */
export function moveDue(p: MovePlan, id: string, from: number, now: number, sections: (id: string, from: number, now: number) => number = stopsSince): boolean {
  if (p.hold) return false;
  const n = dwellFor(p, id);
  return p.moveBy === 'minutes' ? (now - from) / 60_000 >= n : sections(id, from, now) >= n;
}

/** The stations Auto blend may visit: the pool's (empty: all synced ones), tunable only. */
export function poolOf(p: Pick<MovePlan, 'pool'>, stations: readonly StationDef[] = SYNCED): StationDef[] {
  const ok = stations.filter((s) => s.kind === 'synced');
  return p.pool.length ? ok.filter((s) => p.pool.includes(s.id)) : ok;
}

/**
 * Auto blend's next station after `from` (null: the stream's own mix). `custom`: the next in the running order (in the
 * pool, wrapping round; the first when `from` is not in it). `shuffle`, or `neighbour` with `jump: 'anywhere'`: any in
 * the pool but `from` and `recent` (unless nothing else is left). `neighbour`: one of the three nearest on the genre
 * map. `r` in 0..1 picks. Null when the pool has nowhere else to go. Pure (tested).
 */
export function nextStation(p: MovePlan, from: string | null, recent: readonly string[], r: number, stations: readonly StationDef[] = SYNCED): string | null {
  const pool = poolOf(p, stations);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.min(xs.length - 1, Math.floor(Math.max(0, Math.min(0.999, r)) * xs.length))]!;
  if (p.order === 'custom') {
    const list = p.custom.filter((id) => pool.some((s) => s.id === id));
    if (!list.length) return null;
    const next = list[((from ? list.indexOf(from) : -1) + 1) % list.length]!;
    return next === from ? null : next;
  }
  const others = pool.filter((s) => s.id !== from);
  if (!others.length) return null;
  if (p.order === 'shuffle' || p.jump === 'anywhere' || !from) {
    const fresh = others.filter((s) => !recent.includes(s.id));
    return pick(fresh.length ? fresh : others).id;
  }
  return neighbour(from, recent, r, pool);
}
