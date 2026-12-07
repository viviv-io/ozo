// "Love this look": pins the picture (Holo look, overlay theme, lockup) as a favourite in this browser, or into one of
// the listener's playlists as a stop's look. On the dev server it also appends a row to the owner's taste catalogue
// (POST /api/fm/taste, modules/ozo-fm/server.ts), as keeping a moment does; no build carries that call.
import type { LookPin, Playlist } from './playlists';
import { savePlaylist } from './playlists';

declare const __OZO_DEV__: boolean;

export interface LovedLook extends LookPin { at: string; name: string }
const STORE = 'ozo.fm.looks';

export function lovedLooks(): LovedLook[] {
  try { const raw = localStorage.getItem(STORE); return raw ? (JSON.parse(raw) as LovedLook[]).filter((l) => l && typeof l.look === 'string') : []; } catch { return []; }
}

/** Love the current picture (a second love of the same pin moves it to the top). Returns the list and whether it saved. */
export function loveLook(pin: LookPin, name: string): { list: LovedLook[]; saved: boolean } {
  const same = (l: LookPin) => l.look === pin.look && l.theme === pin.theme && l.lockup === pin.lockup;
  const list = [{ ...pin, name, at: new Date().toISOString() }, ...lovedLooks().filter((l) => !same(l))];
  let saved = true;
  try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { saved = false; }
  return { list, saved };
}

export function unloveLook(pin: LookPin): LovedLook[] {
  const list = lovedLooks().filter((l) => !(l.look === pin.look && l.theme === pin.theme && l.lockup === pin.lockup));
  try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* off */ }
  return list;
}

/** Put the look on a playlist's stop (default: every stop that has none), saved as the listener's own. */
export function lookIntoPlaylist(p: Playlist, pin: LookPin, stop?: number): Playlist {
  const stops = p.stops.map((s, i) => (stop === undefined ? (s.look ? s : { ...s, look: pin }) : i === stop ? { ...s, look: pin } : s));
  const out = { ...p, stops };
  savePlaylist(out);
  return out;
}

/** Dev server only: a row in the owner's taste catalogue (fire and forget; the page never waits on it). */
export function tasteRow(row: { kind: 'station' | 'look' | 'moment' | 'playlist'; what: string; words?: string; back?: string }): void {
  if (typeof __OZO_DEV__ === 'undefined' || !__OZO_DEV__) return;
  void fetch('/api/fm/taste', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...row, where: 'ozo fm (dev)' }) }).catch(() => undefined);
}
