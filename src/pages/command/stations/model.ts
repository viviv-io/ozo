// The Streams page's ozo fm station grid, the pure half (tested): what each of the seventeen tiles says on the stream.
// Synced stations read fm's shared clock (modules/ozo-fm/StationList.tsx's tileNow, the same words as ozo fm); the
// stream's own live station says whether it is on air and whether the stream plays its own mix now; the studio songs
// station plays on a stream of its own, so it can't be tuned here.
import { tileNow } from '../../../../modules/ozo-fm/StationList';
import type { StationDef } from '../../../../modules/ozo-fm/stations';

/** The live tile that stands for the stream's own mix (the genre blend or Generate). */
export const OWN_MIX = 'ozo-live';

export interface TileView { state: 'synced' | 'live' | 'off'; stateLabel: string; now: string; tunable: boolean; current: boolean }

export function tileView(s: StationDef, now: number, tuned: string | null, onAir: boolean): TileView {
  const current = (tuned ?? OWN_MIX) === s.id;
  if (s.kind === 'synced') return { ...tileNow(s, now, undefined), stateLabel: current ? 'On the stream now' : 'Playing now', tunable: true, current };
  if (s.id === OWN_MIX) return { state: onAir ? 'live' : 'off', stateLabel: onAir ? 'On air' : 'Off air', now: current ? "The stream's own mix: the genre blend" : 'Back to the genre blend', tunable: true, current };
  return { state: 'off', stateLabel: 'Its own stream', now: 'Plays on a stream of its own, not here', tunable: false, current: false };
}

/** The Auto blend line under the button. */
export function autoLine(o: { auto: boolean; on: boolean; tuned: string | null; everyStops: number; takesOverAt: number | null; at: (t: number) => string }): string {
  if (o.auto) return o.tuned ? `Moving to a neighbouring station every ${o.everyStops} section${o.everyStops === 1 ? '' : 's'}, on a bar line. Pick a station to steer again.` : 'Playing the genre blend, moving on by itself. Pick a station to steer again.';
  if (!o.on) return 'Off: the stream stays where you put it.';
  return o.takesOverAt ? `You're steering. Auto blend comes back at ${o.at(o.takesOverAt)} if nothing is touched.` : "You're steering.";
}

/** Auto blend's moves, the owner's full control (8 Dec 2026: "move every 12 sections isn't enough"). These are fields of
 *  the autopilot's settings (POST /api/broadcast/autopilot); the server side is built beside this. */
export interface MovePlan {
  moveBy: 'sections' | 'minutes';
  /** Any positive amount of the unit. */
  every: number;
  /** Stay on the station playing now until released. */
  hold: boolean;
  /** The stations Auto blend may visit; empty is every one. */
  pool: string[];
  order: 'neighbour' | 'shuffle' | 'custom';
  /** The running order for 'custom'. */
  custom: string[];
  /** A stay multiplier per station (Broken glass ×2). */
  dwell: Record<string, number>;
  /** How far one move may go. */
  jump: 'neighbour' | 'anywhere';
}
export const QUICK_EVERY = [2, 4, 8, 16, 32] as const;
export const DWELLS = [0.5, 1, 1.5, 2, 3, 4] as const;

/** The plan from the autopilot's settings, defensively: missing fields take today's behaviour (a neighbour walk every
 *  `everyStops` sections). `known` says whether the server keeps these fields at all yet. */
export function readMoves(raw: unknown): MovePlan & { known: boolean } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))] : []);
  const every = typeof r.every === 'number' && Number.isFinite(r.every) && r.every > 0 ? r.every : typeof r.everyStops === 'number' && r.everyStops > 0 ? r.everyStops : 3;
  const dwell: Record<string, number> = {};
  if (r.dwell && typeof r.dwell === 'object') for (const [k, v] of Object.entries(r.dwell as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) dwell[k] = v;
  return {
    known: 'moveBy' in r || 'every' in r,
    moveBy: r.moveBy === 'minutes' ? 'minutes' : 'sections',
    every,
    hold: r.hold === true,
    pool: strs(r.pool),
    order: r.order === 'shuffle' || r.order === 'custom' ? r.order : 'neighbour',
    custom: strs(r.custom),
    dwell,
    jump: r.jump === 'anywhere' ? 'anywhere' : 'neighbour',
  };
}

/** The custom running order shown: the saved order first, then any station of the pool not placed yet. */
export function runningOrder(custom: readonly string[], pool: readonly string[]): string[] {
  const inPool = new Set(pool);
  return [...custom.filter((id) => inPool.has(id)), ...pool.filter((id) => !custom.includes(id))];
}

/** "every 8 sections · neighbour walk · 6 of 15 stations · held". */
export function movesLine(p: MovePlan, total: number): string {
  const unit = p.moveBy === 'minutes' ? (p.every === 1 ? 'minute' : 'minutes') : p.every === 1 ? 'section' : 'sections';
  const order = p.order === 'custom' ? 'your order' : p.order === 'shuffle' ? 'shuffle' : 'neighbour walk';
  return [`every ${p.every} ${unit}`, order, p.pool.length ? `${p.pool.length} of ${total} stations` : `all ${total} stations`, ...(p.hold ? ['held'] : [])].join(' · ');
}
