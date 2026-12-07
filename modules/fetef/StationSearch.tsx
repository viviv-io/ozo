// fetef inside starfield (command.html → StationApp): ⌘K (Ctrl+K off the Mac) and ⌘⇧Space open the same search as in
// ozo, over starfield's own places, actions, passes and baton jobs (starfield.ts). Also a visible Search button for
// touch and for the iPad without its keyboard. The overlay loads on first use, so starfield's start stays light (no audio
// bus, no instruments). The key goes through the shortcut registry, so it is rebindable in ozo and checked for clashes.
import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react';
import { Kbd, PillButton } from 'maia-ui';
import { Glyph } from '../../src/ui/glyphs';
import { shortcuts } from '../shortcuts';
import { FETEF_KEYS } from './core';
import { fetef } from './store';

const Fetef = lazy(() => import('./Fetef').then((m) => ({ default: m.Fetef })));

/** Registers fetef.open on the registry and listens for keys. Returns nothing to draw. */
export function useStationKeys() {
  useEffect(() => shortcuts.register({ id: 'fetef.open', label: 'Search starfield', scope: 'global', group: 'Global', keys: FETEF_KEYS, run: () => fetef.toggle() }), []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { shortcuts.handle(e); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
}

/** The overlay, mounted the first time fetef opens and kept after. */
export function StationSearch() {
  useStationKeys();
  const s = useSyncExternalStore(fetef.subscribe, () => fetef.get().open);
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (s) setSeen(true); }, [s]);
  return seen ? <Suspense fallback={null}><Fetef mode="overlay" profile="station" /></Suspense> : null;
}

/** The Search button for starfield's top rail (always visible; touch has no keyboard). */
export function StationSearchButton() {
  return (
    <PillButton size="sm" className="st-search" onClick={() => fetef.open()} title="Search starfield: places, actions, passes and jobs">
      <Glyph name="search" size={12} /> Search <Kbd chord={shortcuts.keysOf('fetef.open')[0] ?? FETEF_KEYS[0]} />
    </PillButton>
  );
}
