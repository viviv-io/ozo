# Core mode: a design note (not built)

The owner, 7 Dec 2026: "if we ever approach more than 100mb we may want to think of a core mode that is the tiniest
file size possible that still functions fully so you could entertain yourself for hours and never have to worry
about space".

## When

The Build sizes card (Command center) and `bun run sizes` warn at 75 MB and alert at 95 MB for any target. Core mode
is worth building only once a target alerts. Until then this note is the plan.

## Where the sizes are now (7 Dec 2026)

| Target | Size |
|---|---|
| web, full and offline | 4.6 MB each (245 files) |
| web, island | 3.7 MB (168 files) |
| Mac, ozo island (Release, island web inside) | 4.4 MB |
| Mac, ozo (Release shell, pages come from the server) | about 1 MB |
| iOS, ozo island | see `bun run sizes` (recorded by `install-ios.sh`) |

Biggest contributors in the island build: the main bundle (1.1 MB: React, maia-ui, the shell, pops, search, cheat
sheets), the CSS (255 KB), macro-osc's WASM (205 KB), two synth worklets (188 and 170 KB), folof's player (142 KB),
another worklet (102 KB), senes (96 KB), the tune tables (83 KB), the resonator WASM (67 KB). JavaScript is 3.2 MB in
all (1.1 MB gzipped), CSS 0.3 MB, WASM 0.3 MB. There is no audio in any build: every sound is synthesised.

## What core mode would be

The smallest ozo that still entertains for hours: one shell, a few engines that make the most music per byte, the
radio, and Holo, all synthesised. Built like the island (a flavour, not a fork), with the same offline badge.

What it would cut, roughly in order of bytes saved per minute of fun lost:

1. **Cheat sheets, fetef's full index, the marketplace catalog and the long route descriptions** (text that ships in
   every bundle).
2. **Engines with their own WASM or large worklets** beyond two or three keepers (macro-osc, resonator): keep the
   generative radio's engines and one playable synth.
3. **folof's shader library** down to a handful of looks; Holo down to its smallest looks (its library is inline
   shader text, so each look is a few KB, but there are 54).
4. **senes and pipip** in favour of one sequencer.
5. **maia-ui's full component set**: a core build would tree-shake to the controls it uses.

What it must keep: Web Audio and the bus, the radio's generative stations, one or two instruments with presets,
kekek (the jam keys), a Holo background, the offline badge.

At today's sizes, core mode would be a 1 to 1.5 MB web build, which is under the island's 3.7 MB but not by enough to
matter yet. Revisit when anything alerts.
