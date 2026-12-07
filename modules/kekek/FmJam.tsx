// kekek on the ozo fm page: the page's own small dock deck holding only the jam keys (fm has no shell deck), opened
// from the "Jam keys" button. The pop's code loads the first time it opens, and it stays inside the page's own files,
// so it works offline like the rest of fm. Hidden on the lite tier (older phones), where fm keeps its sound light. No idle
// fade (idleMs 0): the keys stay solid while you listen, and the deck never shows its own peek button.
import { lazy, Suspense, useSyncExternalStore } from 'react';
import { DockDeck, DockWindow, PillButton, dockDeck } from 'maia-ui';
import { KEKEK_ID } from './pop';

export const FM_DECK = 'ozo.fm.dock.v1';
const Body = lazy(() => import('./Kekek').then((m) => ({ default: m.Body })));

export function FmJamDeck() {
  return (
    <DockDeck page="/fm" storageKey={FM_DECK} keys={null} idleMs={0} peekLabel="Jam keys">
      <DockWindow id={KEKEK_ID} title="kekek · jam keys" defaultSide="panel" defaultState="open" className="pop pop-kekek">
        <Suspense fallback={<p className="pop-dim">Loading…</p>}><Body /></Suspense>
      </DockWindow>
    </DockDeck>
  );
}

export function FmJamButton() {
  const d = dockDeck(FM_DECK);
  const s = useSyncExternalStore(d.subscribe, d.get, d.get);
  const open = d.item(KEKEK_ID).open && !s.hidden;
  return (
    <PillButton size="sm" pressed={open} onClick={() => d.toggle(KEKEK_ID)} aria-expanded={open}
      title="kekek, the jam keys: a small keyboard with the scale ozo fm is playing now, and the chord you hold">
      Jam keys
    </PillButton>
  );
}
