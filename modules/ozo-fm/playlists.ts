// ozo fm playlists: an ordered list of stops (kept moments and blend zones) the station travels between, smoothly.
// Format v1 (portable JSON; docs in playlists.md):
//   { v: 1, id, title, subtitle?, keywords?, devOnly?, stops: [{ moment? | zone? | genres?, bars, atmos?, meld?, look?, vox? }] }
// A stop is a kept moment (its id: played exactly, from the start of its phrase), a zone (a puck on the genre
// matrix) or genre weights (turned into a puck: the weighted middle of those genres). The station steers to each stop
// at about 0.015 of the matrix a phrase (the blend moves through the genres between), stays `bars` bars once there,
// then moves on; the last stop wraps to the first. Every phrase's puck is in the path, so Keep this still rebuilds.
// Shipped playlists come from playlists.json; dev-only ones (playlists.dev.json) load only on the dev server, so no
// build carries them; the listener's own live in this browser (localStorage, ozo.fm.playlists) and export as files.
import SHIPPED_JSON from './playlists.json';
import { GENRES } from './genres';
import type { AtmosLevel } from './colour';
import type { FmRadio } from './engine';
import { loadMoments, type Moment } from './moments';

declare const __OZO_DEV__: boolean;

export interface LookPin { look: string; theme: string; lockup: string }
export interface Stop {
  /** A kept moment's id (shipped or this browser's). */
  moment?: string;
  /** A point on the genre matrix (0..1 each). */
  zone?: { x: number; y: number };
  /** Genre ids and weights; the stop's puck is their weighted middle. */
  genres?: Record<string, number>;
  /** How long to stay once there. */
  bars: number;
  /** Atmosphere: 0 none, 1 some, 2 lots (unset: leave as it is). */
  atmos?: AtmosLevel;
  /** A held meld (0..4), or null to let it move with the music (unset: leave as it is). */
  meld?: number | null;
  /** The picture: Holo look, overlay theme and lockup. */
  look?: LookPin;
  /** vovov's boost from this stop on (1: the genre matrix's own weight). */
  vox?: number;
  /** How hard the section plays (0..1: an intro 0.3, a drop 1), as the composer's density; unset: as the genres play. */
  energy?: number;
}
export interface Playlist {
  v: 1;
  id: string;
  title: string;
  subtitle?: string;
  keywords?: string[];
  /** Only on the dev server (dropped from the public build). */
  devOnly?: boolean;
  stops: Stop[];
}

/** The station's own playlists (devOnly ones never: they are in playlists.dev.json, loaded only on the dev server). */
export const SHIPPED_PLAYLISTS: readonly Playlist[] = (SHIPPED_JSON as { playlists: Playlist[] }).playlists.filter((p) => !p.devOnly);
/** The dev server's test playlists (an empty list in any build: the import is dropped with its branch). */
export const DEV_PLAYLISTS: Promise<Playlist[]> = typeof __OZO_DEV__ !== 'undefined' && __OZO_DEV__ ? import('./playlists.dev.json').then((m) => (m.default as { playlists: Playlist[] }).playlists) : Promise.resolve([]);

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Check and tidy a playlist from a file or storage; throws with a plain reason when it isn't one. */
export function parsePlaylist(x: unknown): Playlist {
  const o = x as Partial<Playlist> | null;
  if (!o || typeof o !== 'object') throw new Error('not a playlist');
  if (o.v !== 1) throw new Error(`unknown playlist version ${String(o.v)} (this page reads v1)`);
  if (typeof o.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(o.id)) throw new Error('id: lower-case letters, digits and dashes');
  if (typeof o.title !== 'string' || !o.title.trim()) throw new Error('title missing');
  if (!Array.isArray(o.stops) || !o.stops.length) throw new Error('no stops');
  const stops = o.stops.map((s, i): Stop => {
    if (!s || typeof s !== 'object') throw new Error(`stop ${i + 1}: not a stop`);
    const out: Stop = { bars: Math.max(2, Math.min(512, Math.round(Number(s.bars) || 16))) };
    if (typeof s.moment === 'string') out.moment = s.moment;
    if (s.zone && typeof s.zone.x === 'number' && typeof s.zone.y === 'number') out.zone = { x: clamp(s.zone.x), y: clamp(s.zone.y) };
    if (s.genres && typeof s.genres === 'object') out.genres = Object.fromEntries(Object.entries(s.genres).filter(([id, w]) => typeof w === 'number' && w > 0 && GENRES.some((g) => g.id === id)));
    if (!out.moment && !out.zone && !(out.genres && Object.keys(out.genres).length)) throw new Error(`stop ${i + 1}: needs a moment, a zone or genres`);
    if (s.atmos === 0 || s.atmos === 1 || s.atmos === 2) out.atmos = s.atmos;
    if (s.meld === null || (typeof s.meld === 'number' && s.meld >= 0 && s.meld <= 4)) out.meld = s.meld;
    if (s.look && typeof s.look.look === 'string') out.look = { look: s.look.look, theme: String(s.look.theme ?? 'D'), lockup: String(s.look.lockup ?? 'L3') };
    if (typeof s.vox === 'number' && s.vox > 0 && s.vox <= 4) out.vox = s.vox;
    if (typeof s.energy === 'number' && s.energy >= 0 && s.energy <= 1) out.energy = s.energy;
    return out;
  });
  return { v: 1, id: o.id, title: o.title.trim().slice(0, 80), ...(o.subtitle ? { subtitle: String(o.subtitle).slice(0, 160) } : {}), ...(Array.isArray(o.keywords) ? { keywords: o.keywords.map(String).slice(0, 12) } : {}), ...(o.devOnly ? { devOnly: true } : {}), stops };
}

/** Where a stop sits on the matrix (a moment's own spot, a zone, or the genres' weighted middle). */
export function stopPoint(s: Stop, moments: readonly Moment[] = loadMoments()): { x: number; y: number } | null {
  if (s.moment) { const m = moments.find((x) => x.id === s.moment); if (m) { const p = m.path[m.sounding]!; return { x: p[0], y: p[1] }; } }
  if (s.zone) return s.zone;
  if (s.genres) {
    let x = 0, y = 0, w = 0;
    for (const [id, k] of Object.entries(s.genres)) { const g = GENRES.find((q) => q.id === id); if (g) { x += g.x * k; y += g.y * k; w += k; } }
    if (w > 0) return { x: x / w, y: y / w };
  }
  return null;
}

// The listener's own playlists.
const STORE = 'ozo.fm.playlists';
export function myPlaylists(): Playlist[] {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return [];
    return (JSON.parse(raw) as unknown[]).flatMap((x) => { try { return [parsePlaylist(x)]; } catch { return []; } });
  } catch { return []; }
}
export function allPlaylists(): Playlist[] { const mine = myPlaylists(); return [...mine, ...SHIPPED_PLAYLISTS.filter((s) => !mine.some((m) => m.id === s.id))]; }
/** Save one of the listener's own (an id of a shipped one saves a copy under a new id). Returns false if storage refused. */
export function savePlaylist(p: Playlist): boolean {
  const pl = SHIPPED_PLAYLISTS.some((s) => s.id === p.id) ? { ...p, id: `${p.id}-mine` } : p;
  const list = [pl, ...myPlaylists().filter((x) => x.id !== pl.id)];
  try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch { return false; }
}
export function forgetPlaylist(id: string): void {
  try { localStorage.setItem(STORE, JSON.stringify(myPlaylists().filter((x) => x.id !== id))); } catch { /* off */ }
}
/** As a portable file (pretty JSON). */
export const exportPlaylist = (p: Playlist): string => `${JSON.stringify(p, null, 1)}\n`;
/** From a file's text; throws with a plain reason. */
export const importPlaylist = (text: string): Playlist => parsePlaylist(JSON.parse(text));

/** A new playlist from what is playing: one stop at the puck (or the kept moment), with the current look. */
export function playlistFrom(title: string, stops: Stop[]): Playlist {
  const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || `mine-${Date.now().toString(36)}`;
  return parsePlaylist({ v: 1, id, title, stops });
}

/**
 * Plays a playlist on a radio: steers to each stop, stays its bars, applies its atmosphere, meld, vovov boost and look
 * (through onLook), and loops. tick() is called from the page's frame or a timer (cheap: it reads the bar).
 */
export class PlaylistPlayer {
  private i = -1;
  private arrivedBar: number | null = null;
  onStop: ((i: number, stop: Stop) => void) | null = null;
  onLook: ((look: LookPin) => void) | null = null;
  constructor(private radio: FmRadio, readonly playlist: Playlist, private moments: readonly Moment[] = loadMoments()) {}

  get index(): number { return this.i; }

  /** Start at the first stop (Explore stops: a playlist and Explore never steer at once; the first stop is reached
   * within a few seconds). */
  async start(): Promise<void> { this.i = -1; this.radio.setTravelTarget(null, undefined, { by: 'explore' }); await this.next(true); }

  stop(): void { this.radio.setTravelTarget(null, undefined, { by: 'playlist' }); this.i = -1; }

  private pausedAt: number | null = null;

  private async next(first = false): Promise<void> {
    this.i = (this.i + 1) % this.playlist.stops.length;
    const s = this.playlist.stops[this.i]!;
    this.arrivedBar = null;
    if (s.atmos !== undefined) this.radio.setAtmos(s.atmos);
    if (s.meld !== undefined) this.radio.setMeld(s.meld);
    this.radio.setVoxBoost(s.vox ?? 1);
    if (s.look) this.onLook?.(s.look);
    const m = s.moment ? this.moments.find((x) => x.id === s.moment) : undefined;
    if (m && this.i === 0 && !this.radio.playing) {
      // The first stop is played exactly (the moment as kept), then the journey goes on from there.
      await this.radio.load(m, false);
      if (s.atmos !== undefined) this.radio.setAtmos(s.atmos);
      this.radio.setTravel(false);
      this.arrivedBar = this.radio.state().bar;
    } else {
      const p = stopPoint(s, this.moments);
      if (p) this.radio.setTravelTarget(p.x, p.y, { by: 'playlist', fast: first });
    }
    this.onStop?.(this.i, s);
  }

  /** Call often (every second is plenty): moves on when the stop's bars are done. */
  tick(): void {
    if (this.i < 0 || !this.radio.playing) return;
    const s = this.playlist.stops[this.i]!, bar = this.radio.state().bar;
    // Explore has the wheel: the playlist waits (its bars don't count) until Explore is turned off.
    if (this.radio.exploring) { this.pausedAt ??= bar; return; }
    if (this.pausedAt !== null) { if (this.arrivedBar !== null) this.arrivedBar += bar - this.pausedAt; this.pausedAt = null; }
    if (this.arrivedBar === null) {
      const left = this.radio.travelLeft('playlist');
      if (left === null || left < 1e-6) this.arrivedBar = bar;
      return;
    }
    if (bar - this.arrivedBar >= s.bars) void this.next();
  }
}
