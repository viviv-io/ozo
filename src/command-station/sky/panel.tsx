// starfield sky: the Look and Shape panels for the plain browser (command.html): a "Look" pill bottom-left that opens
// both, in a maia-ui DockDeck (storage key 'starfield.dock.v1': where they dock, fold and float is remembered). Its own
// React root, so the Command center's tree is untouched.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PillButton, dockDeck } from 'maia-ui';
import { DOCK_IDS, DOCK_KEY, SkyPanels, toggleSkyPanels } from './LookPanel';
import type { SkyHandle } from './mountSky';

function LookDock({ sky }: { sky: SkyHandle }) {
  const d = dockDeck(DOCK_KEY);
  const [open, setOpen] = useState(() => DOCK_IDS.some((id) => d.item(id).open));
  useEffect(() => d.subscribe(() => setOpen(DOCK_IDS.some((id) => d.item(id).open))), [d]);
  return (
    <>
      <span className="sky-look-toggle"><PillButton size="sm" pressed={open} aria-expanded={open} onClick={toggleSkyPanels}>Look</PillButton></span>
      <SkyPanels sky={sky} />
    </>
  );
}

export function mountLookPanel(sky: SkyHandle): () => void {
  const el = document.createElement('div');
  el.className = 'sky-panel-root';
  document.body.append(el);
  const root = createRoot(el);
  root.render(<StrictMode><LookDock sky={sky} /></StrictMode>);
  return () => { root.unmount(); el.remove(); };
}
