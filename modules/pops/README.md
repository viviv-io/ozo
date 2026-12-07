# pops (`modules/pops`): the shared pop registry

A pop is ozo's floating, dockable tool: a maia-ui DockWindow in the shell's one DockDeck (`ozo.dock.v1`; H hides every
pop, Shift+H is the clean view). Pops open with a short pop and dissolve when closed.

- **Register:** `pops.register({ id, title, line, keywords, defaultSide, load: () => import('./MyPop') })`. The module
  exports `Body`, an optional `Strip` (the folded line) and an optional `close()` (called on ×, not on H).
- **Mount:** `<PopsMount />` once inside the DockDeck: `import { PopsMount } from '../../modules/pops'` (the index also
  registers ozo's own pops: dusud · binaural, dilid and the 25 effect pops in `modules/fxpops`).
- **Open:** `openPop(id)`, `togglePop(id)`, `foldPop(id)`, or fetef (⌘K): every pop gets "Open the <title> pop"
  (`pop.<id>`, group Pops) in the shortcut registry.
- `capture.ts`: `takeCapture(ctx, tool)` reads the capture pop's look-back buffer as decoded audio (memory only);
  `decodeAudio` for a dropped file.
- Demo: `/modules/pops/demo.html`. Tests: `bun test modules/pops modules/binaural modules/dilid modules/fxpops`.

## Effect categories (7 Dec 2026)

The panel's Effects are collapsible groups, one per kerek family (`modules/fx/effects` FAMILIES is the one place that
sorts effects; `modules/fxpops/register.ts` gives each effect pop its `category`). Chips under the search (maia-ui Chip
and ChipRow) narrow the effects by category and combine with the search; chip counts follow the search. Collapsed groups
and chosen chips are kept per machine (`ozo.pops.collapsed.v1`, `ozo.pops.categories.v1`); a search opens every group
that has a match. Tools and Pinned are not narrowed by the chips. Logic is pure in `library.ts` (`popSections`,
`categoryChips`). Claude Code (claude-sonnet-5-5); no model output besides.

## Who made what

Built 6 Dec 2026 by Claude Code (claude-opus-5-5): the registry, dusud · binaural (`modules/binaural`), the dilid pop
(`modules/dilid`) and the effect pops (`modules/fxpops`). No local or cloud model output is in it (no Ollama on this
Mac). Reused as they are: dusud's engine and worklet, Space's HRTF approach and orbit maths idea, the flow engine's
binaural maths (forked from sterope), kerek's StretchDsp and effects, the bus inserts, maia-ui controls. No samples.
