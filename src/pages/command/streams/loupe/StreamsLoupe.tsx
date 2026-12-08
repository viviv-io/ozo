// The Streams loupe: ⌘K on the Streams page (#/command/streams, and its cockpit breakout) opens a Raycast-style search
// for this zone alone: looks (shaders), ozo fm stations, genres, the stream's picture, its sound and the cockpit's
// sections. Elsewhere ⌘K stays fetef. Drop <StreamsLoupe /> anywhere on the page: it registers its command in the
// shortcut registry under its own scope (`zone:streams`, narrower than fetef's global ⌘K, so it wins here), keeps that
// scope live while it is mounted, and draws its overlay. The overlay (and Holo's thumbnails) load on first use.
// Components only; the logic is in core.ts.
import { Suspense, lazy, useEffect, useState } from 'react';
import { shortcuts } from '../../../../../modules/shortcuts';
import { LOUPE_KEYS, LOUPE_SCOPE, isStreamsRoute } from './core';

const LoupeOverlay = lazy(() => import('./LoupeOverlay'));

/** Keeps the loupe's scope among the registry's active scopes while mounted (the shells reset scopes on a route change,
 *  so it is put back whenever they do). */
function useZoneScope(scope: string) {
  useEffect(() => {
    let alive = true;
    const ensure = () => { if (alive && !shortcuts.scopes().includes(scope)) queueMicrotask(() => { if (alive && !shortcuts.scopes().includes(scope)) shortcuts.setScopes([...shortcuts.scopes(), scope]); }); };
    ensure();
    const off = shortcuts.subscribe(ensure);
    return () => { alive = false; off(); shortcuts.setScopes(shortcuts.scopes().filter((s) => s !== scope)); };
  }, [scope]);
}

export function StreamsLoupe() {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  useZoneScope(LOUPE_SCOPE);
  useEffect(() => shortcuts.register({
    id: 'streams.loupe', label: 'Search the Streams zone (loupe)', group: 'Streams', scope: LOUPE_SCOPE, keys: LOUPE_KEYS,
    description: 'Looks and shaders, ozo fm stations, genres, the picture, the sound and the cockpit sections, for this page alone',
    keywords: ['loupe', 'shader', 'look', 'search', 'streams', 'cockpit'],
    enabled: () => isStreamsRoute(location.hash),
    run: () => setOpen((o) => !o),
  }), []);
  // The shells already send keys to the registry; this listener makes the loupe work on its own too (the registry skips
  // an event whose default is already prevented, so a key never runs twice).
  useEffect(() => {
    const k = (e: KeyboardEvent) => { shortcuts.handle(e); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  useEffect(() => { if (open) setSeen(true); }, [open]);
  return seen ? <Suspense fallback={null}><LoupeOverlay open={open} onClose={() => setOpen(false)} /></Suspense> : null;
}

export default StreamsLoupe;
