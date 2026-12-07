# Retro pack (`modules/retro`, page `#/retro`)

Owner, 6 Dec 2026: "more oldtime news and crt shaders and sounds and filters", "some lofi esque vibes". One page with
four one-click presets that set the look, the filter chain and the sounds together, then every part on its own. It
extends what was there instead of adding a second copy: the looks are folof effect nodes, the filters are one new
kerek effect (yesey), and the sounds use yesey for their old-time colour.

## Presets (`pack.ts`)

| Preset | Look (folof) | Filter (yesey) | Loops through the filter | Stinger |
|---|---|---|---|---|
| Newsreel 1938 | Title card in a period serif over smoke, on sepia film; the iris closes on the bar | Gramophone 0.85 | lofi keys, projector whirr | newsreel fanfare headline |
| CRT Arcade | The spectrum waterfall on a curved tube | Announcer 0.55 (a small cabinet speaker), 60 Hz hum | lofi drums, tube hum | radio tuning sweep |
| VHS Tape | The warp nebula on a worn rental tape | Tape 0.8 | lofi keys, lofi drums | tape start |
| Lofi Late Night (default) | The prism beam under a violet lamp | Lofi 0.55 | lofi keys, lofi drums | vinyl run-in |

To try one: open `#/retro` (dev: http://127.0.0.1:5847/#/retro) and press its button. The look changes, the filter
takes the preset's values, the loops start through the filter and the stinger plays once. Play loops / Stop loops,
the loop toggles and the one-shot pads work on their own after that.

## Looks (`modules/folof/retro.ts`)

Four folof effect nodes over any feed, each with an **Intensity** knob (`amount`, 0 passes the picture through):

- **CRT** (`crt`): curvature with a black bezel, scanlines that follow the curve, aperture/slot/dot RGB mask, phosphor
  glow, a rolling sync bar, chroma bleed.
- **Newsreel** (`newsreel`): sepia or silver stock, grain at 18 frames a second, gate weave, scratches, dust, lamp
  flicker, vignette, an iris (held by the knob or closing on the bar).
- **VHS** (`vhs`): tracking bands that drift down, the head-switch tear at the bottom, chroma smeared right of a
  sharper luma, softness, snow, line wobble.
- **Late night** (`latenight`): a dim, warm grade under an amber, violet or teal lamp, halation, grain, a slow breath.

Title cards: a folof `text` node with `font: 'serif'` draws a framed silent-era card (runner.ts `titleCard`), lines
split on a newline, in a period serif stack (Bodoni Moda, Playfair Display, Didot, Georgia). Presets:
`retro-newsreel-1938`, `retro-crt-arcade`, `retro-vhs-tape`, `retro-lofi-late-night` in folof's list, so they also show
on the folof page and in Holo's background tab.

**Reduce Motion:** every moving part reads its clock through `rt()`, which is 0 under Reduce Motion, so each look is a
still frame with its character kept (the sync bar parks at the bottom, the iris holds at the knob). Checked in the
browser: two frames 6 s apart are identical with Reduce Motion on for all four looks. **Dark ground:** light is only
added on top of the feed, and every look ends in `darkGround()` (a soft rolloff, nothing above 0.92).

## Filter: yesey (`modules/fx/effects/retro.ts`, kerek type `retro`)

See the fx README's yesey section. On this page it runs as a one-slot kerek rack on the page's own bus channel
("Retro pack"); its pop (⌘K, "yesey retro pop") puts it on any channel or the master.

## Sounds (`sounds.ts`)

Synthesised in TypeScript, seeded, no samples: projector whirr (4 s loop), radio tuning sweep, teletype line, tube hum
(4 s loop), tape start, tape stop, vinyl run-in, newsreel fanfare headline and sign-off, lofi dusty drums (2 bars at
84 BPM, loop) and lofi keys (4 bars at 84 BPM, loop). The page makes them in a worker (`sound.worker.ts`); the drums
and keys loops play their dry versions through the live filter, the one-shots play as made.

Staging: `bun modules/retro/tools/render-sounds.ts <out-dir> --stage <project>` writes 24-bit WAVs and adds each
to Staging with `Staging/stage.py add` (never the Pool). The first run staged them as stg ids listed in the Parcel.

## Tests

`retro.test.ts`: presets point at real looks, sounds and in-range filter values; every look has Intensity first, a
still clock and the dark guard; every sound is finite, at -1 dBFS peak, the same on every render, and loops meet at the
seam. yesey's own tests are in `fx/effects/retro.test.ts`.

## Provenance

Code, shaders and sounds by a Claude subagent (Opus 5.5) for the lead. No local model was used: the work was DSP and
shader code checked by tests and measurements, where a draft would have needed rewriting anyway. Fonts: the title
card asks the browser for its own serif faces; no font files ship.

## Not checked yet

- Nothing has been heard. Sounds were measured (level, spectrum) and the filter path ran through the real worklet in
  an OfflineAudioContext, but nobody has listened.
- The preset buttons were not pressed in the browser (they start sound); the look switcher, knobs and the worker were.
- The "sample anything" engine's lofi chain: when it lands it should call yesey (`RetroDsp`, `lofiProfile`) rather
  than a copy.
