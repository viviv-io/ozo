// punup inside ozo fm, for trying it there only: a dev build with localStorage['ozo.fm.punup'] = '1'. fm mounts
// <FmPunup /> once, anywhere; in a production build or without the flag it renders nothing and loads no audio. fm keeps
// its own page, so this brings its own DockDeck (fm has none); the shell's one deck is not involved.
import { useEffect, useState, type ReactNode } from 'react';
import { DockDeck, dockDeck } from 'maia-ui';
import { PUNUP_ID, PunupPop } from './Panel';
import { punup } from './store';

export const FM_FLAG = 'ozo.fm.punup';
const FM_DECK = 'ozo.fm.dock.punup-dev';

/** True only in a dev build with the flag set. */
export function fmPunupOn(): boolean {
  if (!import.meta.env?.DEV) return false;
  try { return localStorage.getItem(FM_FLAG) === '1'; } catch { return false; }
}

/** punup for ozo fm, behind the dev flag. `target` is the bus channel fm plays through (the master by default). */
export function FmPunup({ target = 'master' }: { target?: string }): ReactNode {
  const [on] = useState(fmPunupOn);
  useEffect(() => {
    if (!on) return;
    punup.attach(target);
    // Alt+P toggles the pop.
    const key = (e: KeyboardEvent) => { if (e.code === 'KeyP' && e.altKey) { e.preventDefault(); dockDeck(FM_DECK).toggle(PUNUP_ID); } };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); punup.detach(); };
  }, [on, target]);
  if (!on) return null;
  return (
    <DockDeck page="fm" storageKey={FM_DECK}>
      <PunupPop path="/fm" />
    </DockDeck>
  );
}
