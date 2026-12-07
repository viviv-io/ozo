// ozo's one dock deck. Users call these floating tools pops ("Open the capture pop", "Hide all pops (H)"); code keeps
// DockDeck and DockWindow. Every floating tool (Capture, lopol, shaders, mess…) is a maia-ui DockWindow in the deck the
// shell mounts (src/ui/Helpers.tsx). Open, fold or toggle a tool from anywhere with these; the layout is remembered per
// page and per machine under DOCK_KEY. H shows or hides every panel, Shift+H is a clean view (modules/shortcuts).
import { dockDeck } from 'maia-ui';

export const DOCK_KEY = 'ozo.dock.v1';
/** A pop dissolves into the viviv spectrum when closed. */
export const POP_COLOURS = ['var(--track-7)', 'var(--track-9)', 'var(--track-4)', 'var(--track-2)', 'var(--track-10)'] as const;
export const ozoDock = () => dockDeck(DOCK_KEY);
