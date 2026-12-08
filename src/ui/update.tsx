// Playback-safe updates. CSS and UI modules swap in place (Vite HMR, React Refresh); the audio bus lives on globalThis,
// so swapped modules reattach to the same player. A change that needs a full reload (a new build on the server, a newer
// audio engine) never cuts the music: a chip says an update is ready, and the page reloads at the next stop (R reloads now).
// Before any reload ozo saves the transport (what was playing, where, the route) to sessionStorage and picks it up after.

import { useEffect, useSyncExternalStore } from 'react';
import { bus } from '../../modules/audio';
import { toast } from '../api';
import { PillButton } from 'maia-ui';
import { routeAfterReload } from './routeAfterReload';

const KEY = 'ozo.transport';
interface UpdState { pending: string | null; subs: Set<() => void>; started: boolean }
const G = globalThis as unknown as { __ozoUpdate?: (why: string) => void; __ozoUpd?: UpdState; __ozoGenerateSession?: { gen?: { flow?: { isPlaying?: boolean } } | null } };
// On globalThis so a hot-updated copy of this file shares the waiting update, its listeners and its timers.
const S: UpdState = (G.__ozoUpd ??= { pending: null, subs: new Set(), started: false });
const set = (why: string | null) => { S.pending = why; S.subs.forEach((f) => f()); maybeReload(); };

/** Anything making sound: the shared player, or a Generate session. */
export const busy = () => bus.playing || Boolean(G.__ozoGenerateSession?.gen?.flow?.isPlaying);
const typing = () => { const a = document.activeElement as HTMLElement | null; return Boolean(a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)); };

export function saveTransport() {
  const el = bus.el;
  sessionStorage.setItem(KEY, JSON.stringify({ src: bus.src, title: bus.title, time: el.currentTime || 0, playing: !el.paused, hash: location.hash, at: Date.now() }));
}

export function reloadNow() { saveTransport(); location.reload(); }

function maybeReload() { if (S.pending && !busy() && !typing()) reloadNow(); }

/** After a reload: the same route, the same sound at the same place, playing again if the browser allows it. */
function restore() {
  const raw = sessionStorage.getItem(KEY);
  if (!raw) return;
  sessionStorage.removeItem(KEY);
  try {
    const t = JSON.parse(raw) as { src: string; title: string; time: number; playing: boolean; hash: string; at: number };
    if (Date.now() - t.at > 60_000 || !t.src) return;
    const back = routeAfterReload(location.hash, t.hash);
    if (back) location.hash = back;
    bus.src = t.src; bus.title = t.title; bus.el.src = t.src;
    const seek = () => { bus.el.currentTime = t.time; };
    if (bus.el.readyState >= 1) seek(); else bus.el.addEventListener('loadedmetadata', seek, { once: true });
    if (t.playing) bus.play(t.src, t.title).catch(() => toast('Updated. Press play to pick up where it was.'));
  } catch { /* a bad entry: start fresh */ }
}

function start() {
  if (S.started) return; S.started = true;
  G.__ozoUpdate = (why) => set(why);
  restore();
  bus.subscribe(() => maybeReload());
  setInterval(maybeReload, 2000); // a Generate session stopping, or focus leaving a field
  window.addEventListener('keydown', (e: KeyboardEvent) => { if (S.pending && (e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !e.altKey && !typing()) reloadNow(); });
  if (import.meta.hot) {
    // Vite reloads the page itself when a change can't be swapped; keep the place so the page comes back to it.
    import.meta.hot.on('vite:beforeFullReload', () => saveTransport());
  } else {
    // The built app (server on its own port): watch for a newer build.
    let first: number | null = null;
    const poll = () => fetch('/api/health').then((r) => r.json()).then((h: { build?: number }) => {
      if (!h.build) return;
      if (first === null) first = h.build; else if (h.build !== first && !S.pending) set('new build');
    }).catch(() => {});
    poll(); setInterval(poll, 5000);
  }
}

/** The chip in the top bar while an update waits for the music to stop. */
export function UpdateChip() {
  useEffect(start, []);
  const why = useSyncExternalStore((f) => { S.subs.add(f); return () => { S.subs.delete(f); }; }, () => S.pending);
  if (!why) return null;
  return (
    <PillButton size="sm" className="rail-chip update-chip" onClick={reloadNow} title={`Update ready (${why})`}>
      Update ready, reloads when you stop <kbd>R</kbd>
    </PillButton>
  );
}
