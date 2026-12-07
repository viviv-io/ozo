# dock (`modules/dock`): pops

In anything a user reads the floating tools are **pops** (one pop): "Open the capture pop", "Hide all pops (H)". They
pop open and dissolve into the viviv spectrum when closed (a plain fade under Reduce Motion and Performance mode).

ozo's floating tools share one maia-ui `DockDeck` (mounted once by the shell in `src/ui/Helpers.tsx`, storage key
`ozo.dock.v1`). A tool is a `<DockWindow id="…" title="…" strip={…} defaultSide="…">` rendered from the shell (or any
component under it); open it with `ozoDock().toggle(id)` / `.open(id)` / `.fold(id)`.

- Many panels at once; two on one edge or corner stack, or show as tabs (the zone's ⧉ button).
- Fold to a one-line strip; close with ×. Drag the header to dock to an edge or corner, or float.
- Idle fade after 6 s; the pointer near a panel, H, or the Panels peek button (phones) brings it back.
- H shows or hides every panel; Shift+H is a clean view. Both are in the ⌘K palette and the Keyboard shortcuts sheet.
- Layout per page and per machine (localStorage `ozo.dock.v1`).

Tools on it: Capture (`modules/capture/CaptureDock.tsx`). Others add their own DockWindow, never a second deck.
