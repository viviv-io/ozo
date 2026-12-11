// ozo fm stations: channels you tune to, each always playing (the fm-stations Parcel, 6 Dec 2026).
//   Synced (/s/<id>): one of fm's shipped playlists, looped from a fixed moment in UTC with a fixed seed. The page
//   works out from the clock which stop and bar the station is on, and starts there, so every listener lands on the
//   same stop and bar. No server: the music is made in the browser, so a synced station plays offline too.
//   Live (/live/<id>): HLS from Nova (see live.ts and LivePage.tsx); "off air" offers the nearest synced station.
// Everything here up to StationDriver is pure (time in, position out) and tested in stations.test.ts.
import { blendAt } from './genres';
import { SHIPPED, type Moment } from './moments';
import { SONG_SECONDS, sparkSong } from './spark';
import { SHIPPED_PLAYLISTS, stopPoint, type Playlist, type Stop } from './playlists';

export type StationKind = 'synced' | 'live';
/** What a station is, for sorting them later (experiment/spark-station, 8 Dec 2026: "we may need to start categorizing
 *  our station types"): curated (a shipped playlist, looped), live (a stream from Nova), generated (rolled from a seed:
 *  every song new). kind says how a page plays it; type says what it is. */
export type StationType = 'curated' | 'live' | 'generated';
export const STATION_TYPE_WORDS: Record<StationType, string> = { curated: 'Curated', live: 'Live', generated: 'Generated' };
export interface StationDef {
  id: string;
  title: string;
  kind: StationKind;
  type: StationType;
  /** What plays, in a few words (the card's line). */
  line: string;
  /** Synced: the shipped playlist it loops. */
  playlist?: string;
  /** Synced: the fixed seed every listener's generated parts come from. */
  seed?: number;
  /** Live: the synced station offered while it is off air. */
  nearest?: string;
  /** Dev and experimental builds only (the public fm build leaves it out). */
  experimental?: boolean;
}

/** The shared clock's start: every synced station's loop 0 began at midnight UTC on 1 Dec 2026. */
export const EPOCH = Date.UTC(2026, 11, 1);

/** The sixteen stations, in the order the home lists them (fourteen synced, then the two broadcast ones; the first
 *  four synced ones and the broadcasts are from 6 Dec 2026, the other ten from 7 Dec 2026). The broadcast one with his
 *  own songs keeps its id from the Parcel; its shown title stays plain (the built page never names his music project,
 *  see check-dist). Each synced station's stops are chosen so the blend under them stays in its own corner of the
 *  genre map (stations.test.ts checks every stop against the station's `genres`). */
export const STATIONS: readonly StationDef[] = [
  { id: 'garage-nights', title: 'Garage nights', kind: 'synced', type: 'curated', line: 'UK garage into future garage, deep house, speed garage', playlist: 'garage-nights', seed: 0x6a7a01 },
  { id: 'deep-and-dubby', title: 'Deep and dubby', kind: 'synced', type: 'curated', line: 'Deep house, dub techno, deep dubstep', playlist: 'deep-and-dubby', seed: 0x6a7a02 },
  { id: 'warp-field', title: 'Warp field', kind: 'synced', type: 'curated', line: 'Glitch and experimental bass into ambient glitch', playlist: 'warp-field', seed: 0x6a7a03 },
  { id: 'hyper-bloom', title: 'Hyper bloom', kind: 'synced', type: 'curated', line: 'Future bass and melodic dubstep', playlist: 'hyper-bloom', seed: 0x6a7a04 },
  { id: 'amen-rinse', title: 'Amen rinse', kind: 'synced', type: 'curated', line: 'Jungle and drum & bass, rolling into liquid', playlist: 'amen-rinse', seed: 0x6a7a05 },
  { id: 'footwork-circle', title: 'Footwork circle', kind: 'synced', type: 'curated', line: 'Footwork and juke, chopped and fast', playlist: 'footwork-circle', seed: 0x6a7a06 },
  { id: 'slow-tide', title: 'Slow tide', kind: 'synced', type: 'curated', line: 'Ambient drone, dub reggae, trip-hop', playlist: 'slow-tide', seed: 0x6a7a07 },
  { id: 'dust-and-tape', title: 'Dust and tape', kind: 'synced', type: 'curated', line: 'Lo-fi hip-hop, beat scene, nu-jazz', playlist: 'dust-and-tape', seed: 0x6a7a08 },
  { id: 'sunday-house', title: 'Sunday house', kind: 'synced', type: 'curated', line: 'Amapiano, afro house, tech and deep house', playlist: 'sunday-house', seed: 0x6a7a09 },
  { id: 'night-shift', title: 'Night shift', kind: 'synced', type: 'curated', line: 'Minimal and peak techno, 303 acid, gqom', playlist: 'night-shift', seed: 0x6a7a0a },
  { id: 'broken-glass', title: 'Broken glass', kind: 'synced', type: 'curated', line: 'Breaks: glitch hop, broken beat, IDM', playlist: 'broken-glass', seed: 0x6a7a0b },
  { id: 'pixel-pop', title: 'Pixel pop', kind: 'synced', type: 'curated', line: 'Chiptune on pipip, into hyperpop', playlist: 'pixel-pop', seed: 0x6a7a0c },
  { id: 'low-pressure', title: 'Low pressure', kind: 'synced', type: 'curated', line: 'Deep dubstep, psybass, dark halftime', playlist: 'low-pressure', seed: 0x6a7a0d },
  { id: 'neon-dusk', title: 'Neon dusk', kind: 'synced', type: 'curated', line: 'Synthwave, darksynth, witch house', playlist: 'neon-dusk', seed: 0x6a7a0e },
  { id: 'ozo-factory', title: 'ozo factory', kind: 'synced', type: 'generated', line: 'Rolled songs, about 3 minutes each: new genres and feel every song', seed: 0x0f0c70, experimental: true },
  { id: 'ozo-live', title: 'ozo live', kind: 'live', type: 'live', line: 'The live stream, simulcast', nearest: 'deep-and-dubby' },
  { id: 'void-token', title: 'Studio songs', kind: 'live', type: 'live', line: 'Our own cleared songs, in rotation', nearest: 'warp-field' },
];
/** The studio radio's default station. */
export const DEFAULT_STATION = 'deep-and-dubby';

export const stationById = (id: string): StationDef | undefined => STATIONS.find((s) => s.id === id);
export const SYNCED: readonly StationDef[] = STATIONS.filter((s) => s.kind === 'synced');
/** The synced stations that loop a shipped playlist. */
export const CURATED: readonly StationDef[] = STATIONS.filter((s) => s.type === 'curated');

/** Which page a path is: the stations home (/), the free-wander player (/wander), a synced station, a live station
 *  (unknown ids still parse: the page says so). Old links to / with ?playlist= or ?moment= go to the player, so
 *  they keep working. Any other path is the home. */
export type Route = { kind: 'home' } | { kind: 'wander' } | { kind: 'synced'; id: string } | { kind: 'live'; id: string };
export function routeOf(path: string, search = ''): Route {
  if (/^\/wander\/?$/.test(path)) return { kind: 'wander' };
  const m = /^\/(s|live)\/([a-z0-9][a-z0-9-]{0,63})\/?$/.exec(path);
  if (!m) { const q = new URLSearchParams(search); return q.has('playlist') || q.has('moment') ? { kind: 'wander' } : { kind: 'home' }; }
  return { kind: m[1] === 's' ? 'synced' : 'live', id: m[2]! };
}

// ---- The schedule: each stop gets a fixed length in seconds, from its bars at its own tempo. ----

export interface Slot {
  /** The stop's index in the playlist. */
  i: number;
  stop: Stop;
  /** Seconds from the loop's start. */
  start: number;
  /** Seconds it lasts. */
  dur: number;
  bars: number;
  /** The stop's tempo (BPM) and one bar in seconds. */
  tempo: number;
  bar: number;
  /** What plays, in words: the blend under the stop's point, or the kept moment's blend. */
  label: string;
}
export interface Schedule {
  station: string; seed: number;
  /** A curated station's stops (every loop the same); a generated one's first song. */
  slots: Slot[];
  /** Seconds in one loop (a curated station's playlist; a generated station's song). */
  loop: number;
  /** Generated stations: loop n's own stops (a new song every loop), filling `loop` seconds exactly. */
  roll?: (loop: number) => Slot[];
  /** Generated stations: loop n's song title. */
  title?: (loop: number) => string;
}

/** The tempo and words of a stop (shipped moments only, so every listener's schedule is the same). */
export function stopInfo(s: Stop, moments: readonly Moment[] = SHIPPED): { tempo: number; label: string } {
  const m = s.moment ? moments.find((x) => x.id === s.moment) : undefined;
  if (m) return { tempo: m.info.tempo, label: m.info.blend };
  // What actually plays: the blend under the stop's point on the genre map (the genres asked for can land between
  // others: the point is their weighted middle), as the fm page words a blend.
  const b = blendAt(stopPoint(s, moments) ?? { x: 0.5, y: 0.5 });
  const label = b.weights.length > 1 ? b.weights.map((w) => `${Math.round(w.w * 100)}% ${w.genre.label}`).join(' · ') : b.weights[0]?.genre.label ?? 'the genre map';
  return { tempo: Math.round(b.tempo), label };
}

export function scheduleOf(pl: Playlist, seed: number, station = pl.id, moments: readonly Moment[] = SHIPPED): Schedule {
  let t = 0;
  const slots = pl.stops.map((stop, i): Slot => {
    const { tempo, label } = stopInfo(stop, moments);
    const bar = 240 / tempo, dur = stop.bars * bar;
    const s = { i, stop, start: t, dur, bars: stop.bars, tempo, bar, label };
    t += dur;
    return s;
  });
  return { station, seed, slots, loop: t };
}

/** A generated station's schedule: song n of the clock is sparkSong(seed, n), one slot per section. */
export function sparkSchedule(station: string, seed: number): Schedule {
  const memo = new Map<number, Slot[]>();
  const roll = (n: number): Slot[] => {
    let slots = memo.get(n);
    if (slots) return slots;
    const song = sparkSong(seed, n), bar = 240 / song.tempo;
    let t = 0;
    slots = song.sections.map((sec, i) => { const s: Slot = { i, stop: sec.stop, start: t, dur: sec.bars * bar, bars: sec.bars, tempo: song.tempo, bar, label: `${sec.label} · ${stopInfo(sec.stop).label}` }; t += s.dur; return s; });
    if (memo.size > 8) memo.clear();
    memo.set(n, slots);
    return slots;
  };
  return { station, seed, slots: roll(0), loop: SONG_SECONDS, roll, title: (n) => sparkSong(seed, n).title };
}

/** A synced station's schedule (null for a live or unknown one). */
export function stationSchedule(id: string): Schedule | null {
  const st = stationById(id);
  if (st?.type === 'generated') return sparkSchedule(st.id, st.seed!);
  const pl = st?.kind === 'synced' ? SHIPPED_PLAYLISTS.find((p) => p.id === st.playlist) : undefined;
  return st && pl ? scheduleOf(pl, st.seed!, st.id) : null;
}

export interface Position {
  /** Which time round the playlist (0 from EPOCH; negative before it). */
  loop: number;
  slot: Slot;
  next: Slot;
  /** Seconds into the stop, and into the loop. */
  inStop: number;
  inLoop: number;
  /** The bar in the stop, from 1. */
  bar: number;
  /** Whole bars left in the stop after this one. */
  barsLeft: number;
  /** Seconds until the next stop. */
  toNext: number;
  /** How far round the loop (0..1). */
  progress: number;
  /** Phrases (2 bars each) already played in the stop: a listener tuning in now skips this many. */
  phrase: number;
}

/** Where a schedule is at `nowMs` (epoch ms): the same answer for the same time on every device. */
export function positionAt(s: Schedule, nowMs: number, epoch = EPOCH): Position {
  const el = (nowMs - epoch) / 1000;
  const loop = Math.floor(el / s.loop);
  let inLoop = el - loop * s.loop;
  if (inLoop >= s.loop) inLoop = 0; // float edge
  const slots = s.roll ? s.roll(loop) : s.slots;
  let k = slots.length - 1;
  for (let i = 0; i < slots.length; i++) if (inLoop < slots[i]!.start + slots[i]!.dur) { k = i; break; }
  const slot = slots[k]!, next = k + 1 < slots.length ? slots[k + 1]! : (s.roll ? s.roll(loop + 1)[0]! : slots[0]!);
  const inStop = Math.max(0, inLoop - slot.start);
  const barIdx = Math.min(slot.bars - 1, Math.floor(inStop / slot.bar + 1e-9));
  return {
    loop, slot, next, inStop, inLoop, bar: barIdx + 1, barsLeft: slot.bars - barIdx - 1,
    toNext: slot.dur - inStop, progress: inLoop / s.loop, phrase: Math.floor(barIdx / 2),
  };
}

/** The seed for one stop of one loop: the station's seed mixed with both (a 32-bit hash), so a stop always starts
 *  from the same generated parts on every device. */
export function stopSeed(seed: number, loop: number, stop: number): number {
  let h = 0x9e3779b9;
  for (const v of [seed | 0, loop | 0, stop | 0]) {
    h = Math.imul(h ^ v, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
  }
  return h >>> 0;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** The now-playing line: "Dub techno · bar 12 of 48 · next: 70% Deep dubstep · 30% Dub techno in 1:32". */
export function nowLine(p: Position): string {
  return `${p.slot.label} · bar ${p.bar} of ${p.slot.bars} · next: ${p.next.label} in ${mmss(p.toNext)}`;
}
/** The loop progress in words (the bar's aria-valuetext). */
export const loopWords = (s: Schedule, p: Position): string => `stop ${p.slot.i + 1} of ${s.slots.length}, ${mmss(p.inLoop)} of ${mmss(s.loop)}`;

// ---- The driver: keeps a radio on the station's stop as the clock moves. ----

/** What the driver steers (FmRadio has all of these). */
export interface Tunable {
  readonly playing: boolean;
  reseed(seed: number, at: { x: number; y: number }, skipPhrases?: number): void;
  setTravelTarget(x: number | null, y?: number, o?: { by?: 'explore' | 'playlist'; fast?: boolean }): void;
  setAtmos(level: 0 | 1 | 2): void;
  setMeld(m: number | null): void;
  setVoxBoost(b: number): void;
  /** The composer's density (1: as the genres play). Generated stations' sections set it from their energy. */
  setDensity?(bias: number): void;
}

/**
 * Plays a synced station on a radio. tune() before (or while) playing puts it on the stop the clock says, with that
 * stop's seed, the phrases already played skipped; tick() (every second or so) moves to the next stop when the clock
 * gets there. Nothing accumulates: every tick reads the clock again, so hours of play never drift off the schedule.
 */
export class StationDriver {
  private at: { loop: number; i: number } | null = null;
  onStop: ((p: Position) => void) | null = null;
  constructor(private radio: Tunable, readonly schedule: Schedule, private clock: () => number = Date.now, private moments: readonly Moment[] = SHIPPED) {}

  position(): Position { return positionAt(this.schedule, this.clock()); }

  /** Join the station where it is now. */
  tune(): Position {
    const p = this.position();
    this.enter(p, true);
    return p;
  }

  /** Follow the clock; returns the position. */
  tick(): Position {
    const p = this.position();
    if (!this.at || this.at.loop !== p.loop || this.at.i !== p.slot.i) this.enter(p, false);
    return p;
  }

  stop(): void { this.radio.setTravelTarget(null, undefined, { by: 'playlist' }); this.at = null; }

  private enter(p: Position, joining: boolean): void {
    this.at = { loop: p.loop, i: p.slot.i };
    const s = p.slot.stop, pt = stopPoint(s, this.moments) ?? { x: 0.5, y: 0.5 };
    if (s.atmos !== undefined) this.radio.setAtmos(s.atmos);
    if (s.meld !== undefined) this.radio.setMeld(s.meld);
    this.radio.setVoxBoost(s.vox ?? 1);
    this.radio.setDensity?.(s.energy !== undefined ? 0.55 + s.energy * 0.9 : 1);
    this.radio.setTravelTarget(pt.x, pt.y, { by: 'playlist', fast: true });
    // Last (the calls above rewrite the next phrase): joining, the stop's own parts with the phrases already played
    // skipped; moving on, the new stop's seed from its first phrase. A generated station's song keeps one composer
    // (its key and tune) from its first section to its last: only a new song, or joining, reseeds.
    if (this.schedule.roll) {
      if (joining || p.slot.i === 0) this.radio.reseed(stopSeed(this.schedule.seed, p.loop, 0), pt, joining ? Math.floor(Math.max(0, p.inLoop) / (p.slot.bar * 2)) : 0);
    } else this.radio.reseed(stopSeed(this.schedule.seed, p.loop, p.slot.i), pt, joining ? p.phrase : 0);
    this.onStop?.(p);
  }
}
