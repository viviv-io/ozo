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
