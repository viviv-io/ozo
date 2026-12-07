# nemen, sample anything (code name catcher; experimental)

Grabs sound from anywhere and makes it playable at once, with lofi vibes built in. Demo, with ozo's dev server running
(`bun run dev`): `/modules/synths/catcher/demo.html` (http://127.0.0.1:5847/modules/synths/catcher/demo.html). In ozo:
Instruments, nemen (`#/instruments/catcher`).

## Why a new engine, beside lupul

lupul (the sampler) plays the approved Pool only: its sounds come by id from the catalog through the server, its kits
save ids, its plays are logged for credits, and the shared studio build leaves it out. nemen is the opposite: any
source, live, memory only, never catalogued. So nemen is its own engine, and it reuses rather than copies: it **hosts a
lupul and a dusud** in its own AudioContext (`hostIn`, as robor and dusud host engines) and hands each capture to them.
lupul does One-shot, Keys and Slices (its mip-levelled resampling, zones and transient slicer); dusud does Freeze (its
grains). The lofi chain is a kerek rack of existing effects.

## Sources

| Grab from | How |
|---|---|
| Mic or line | `getUserMedia` with echo cancelling, noise suppression and auto gain off; pick the device |
| Tab or system | `getDisplayMedia` (tick the tab's or the system's audio); the picture track is stopped at once |
| ozo sound | any bus channel or the master (a bus tap, when Route sources through the bus is on), or another engine played inside nemen (gonog, wawaw, tabat, sasas: dusud's feed list) |
| File, video or URL | drop or pick an audio file or a video (its soundtrack, whatever the browser decodes); a URL on this machine, or anywhere in the full flavour only |
| Playground | a cable into the `in` port |

Everything listened to goes into **the look-back**: an always-on ring of the last 60 s (`ring.ts`, a `RingCore`),
memory only, overwritten as it goes. Every capture is measured as it came in, then raised to -1 dBFS peak if it was
quieter, so a soft mic take plays at a usable level. **Catch last N s** takes the last 1 to 60 s (silence trimmed off both ends),
**Record / Stop and keep** takes what came in between, **Forget the ring** empties it.

## Privacy

- Nothing is uploaded, saved or sent. Captures live in the page's memory (the last 8 are listed) and are gone on reload.
- A device or tab opens only from a button press. While one is open, maia-ui's `LiveInputBadge` shows it in red
  ("Live: Microphone. In memory only. Nothing leaves this device.") with a Stop for each. The browser's own Stop sharing
  also closes it. Leaving the panel stops every input and empties the ring.
- A URL is fetched by the page (a download); off this machine only in the full flavour (`urlAllowed`).

## Playing it

| Mode | Plays on | What |
|---|---|---|
| One-shot | lupul | the region at its own pitch to the end, key-up ignored |
| Keys | lupul | chromatic from the capture's root (detected, or set it) |
| Slices | lupul | one slice per hit from First key (C2 by default) |
| Freeze | dusud | grains from a frozen spot (Position), size, density, spray |

Varispeed (0.25x to 2x) is tape speed: pitch and length move together (semitones plus cents into lupul and dusud).
Reverse, region (drag it on the waveform), amp attack and release.

**Experimental:** the dice rolls a random region (and the grains' spot); every capture is measured (length, peak,
gated loudness, pitch with its note, hits) and tagged from that (`one-shot` / `loop length` / `long`, `tonal · A3` or
`noisy or chordal`, `N hits`, `loud` / `medium` / `quiet`, `clipped`).

**Lofi chain** (a kerek rack on nemen's master): yesey's wear (Character, Wear, Wow and flutter, Vinyl noise) into
kuruk's crush (Bits, Sample rate, anti-aliased) into rezer's 24 dB low-pass. Lofi Off bypasses all three.

## Presets (original)

Init (lofi off), Dusty Keys, SP Chops, Cassette Freeze, Half Speed, Reverse Crunch, Next Room Radio.

## Ports (Playground node)

`in` (audio, into the look-back), `catch` (gate: catch the last N s), `dice` (gate: roll a region), `out` (audio).
On the bus core it mounts as `inst:catcher`, like every hostable engine.

## Files

| File | What |
|---|---|
| `dsp.ts` | RingCore, trimSilence, measure and tags, the dice, varispeed. Pure, tested. |
| `ring.ts` | The `nemen-ring` worklet: the ring, the catch and dice gates, level and wave columns. |
| `engine.ts` | `CatcherEngine`: hosts lupul and dusud, the lofi rack, sources, captures, ports. |
| `params.ts` | Params, the lofi map, presets. |
| `sources.ts` | Devices, tab or system sound, bus taps, the URL rule. |
| `CatcherPanel.tsx`, `catcher.css`, `demo.*` | The panel (maia-ui only) and the bare demo. |
| `catcher.test.ts` | Params and presets, the ring and its worklet shell, trim, measure, hits, dice, varispeed, URLs, and the engine on a fake AudioContext (modes, params into lupul, dusud and the rack, catch, the dice gate, sources). |

## Not checked yet

- Tab and system sound by ear in Chrome (the share picker needs a person), and on Safari or Firefox (system sound is
  Chrome only; Firefox shares no tab audio).
- A video's soundtrack for every container (decodeAudioData reads mp4/webm in Chrome; others may refuse).
- The yesey wear slot by ear (yesey landed on main the same day; the rack wiring is tested, the sound is not).

## Who made what

Built 6 Dec 2026 by Claude Code (claude-opus-5-5). Reuses lupul's `detectPitch`, `detectSlices`, `noteName`, `mono`
and its engine; dusud's engine and feed list; kerek's rack node, retro (yesey), crush and filter; the bus
core's taps; maia-ui's controls (LiveInputBadge was added there for this). No samples, no third-party code, no model
output.
