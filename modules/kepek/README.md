# welew (code name kepek): the gravity-well sequencer

A science-museum coin funnel, as a sequencer. Drop engines into a well as coins. Each coin orbits, drifts inward and
spins faster as it falls (Kepler-ish), and every gate (spoke) it crosses fires a note. Rings set the subdivision, so 5,
7, 9 and 11 gates give odd meters; several coins on different rings give polyrhythm and polymeter for free.

Route `#/kepek` (Make group), standalone page `/modules/kepek/demo.html` (dev server). Public name **welew**
(`~/singularity/viviv/NAMES.md`); the folder and ids keep the code name kepek.

## Files

| File | What |
|---|---|
| `well.ts` | The physics and the notes, pure. Rings, coins, centre rules, time modes, step components, motion rings, the rate cap, meters and polymeter cycles, the readout. Closed form: no stepping, no drift. |
| `song.ts` | Pattern chaining: sections (a preset by name or an inline state, for N bars), in order, round again. `Song` has the same interface as `Well`. |
| `presets.ts` | The presets (whole states, so Keep and capture rebuild them exactly). |
| `source.ts` | welew as a tikit `Source`: the shared scheduler (`modules/sequencer`) pulls notes a window ahead on the audio clock. Notes go to engines; motion events go to listeners. |
| `runtime.ts` | The browser side: one scheduler on the bus's AudioContext, engines from the instruments registry, tumut's break as 16 slices, Playground ports, parameter locks, the motion bus. |
| `motion.ts` | The motion bus: visual events (scene, colour, shape, intensity) with the time they land; globalThis listeners plus a BroadcastChannel `ozo-motion`. |
| `midi.ts` | MIDI export (one channel per engine), through the capture module's writer. |
| `KepekPage.tsx`, `kepek.css`, `demo.*` | The page. Every control is maia-ui's; the well is maia-ui's `OrbitField` and `OrbitTray` (added for this). |
| `kepek.test.ts` | The tests (below). |

## How it moves

A coin starts at radius `r0` with a speed (laps per bar at `r0`) and falls at `fall / mass` radius per bar. Its spin is
`w(r) = w0 (r0 / r)^k`, `k = 1.5 * kepler`. With `r(t) = r0 - v t` the angle travelled has a closed form and an exact
inverse, so every gate crossing has an exact beat:

    theta(t) = theta0 + (w0 r0 / v) F(r / r0),   F(u) = (1 - u^(1-k)) / (1 - k),   F(u) = -ln u when k = 1

The same seed and settings always give the same notes, however the scheduler slices its windows (tested).

- **Time.** Gravity: crossings land where the physics puts them. Locked: each crossing snaps to its ring's grid (a lap
  is `lapBars` bars of the ring's meter, divided by its gate count or `grid`), a stable orbit's speed snaps to a whole
  number of laps per ring lap, and a slot never rings twice. Morph: a blend.
- **Rate cap.** Near the centre a coin would fire faster and faster. Past `maxRate` notes a beat it either rolls at the
  cap (`roll`) or holds one drone into the hole (`drone`). Cost is bounded by the cap, never by the physics.
- **The centre.** `vanish` (a four-note fill), `loop` (back to the rim), `wormhole` (out of the other well, which can
  play another engine: `well.target`), `merge` (the first coin waits in the hole; the next one melds with it into a
  chord body played on both engines).
- **Readout.** The rings in play (`7/8`, `5:4 in 4/4`, `@2x` for a ring at double speed) and the polymeter cycle (the
  least common multiple of their laps).

## Pocket-sequencer tools (added 6 Dec 2026)

| Idea | In welew |
|---|---|
| Step components | `ring.rules[gate]`: chance, ratchet 2 to 4, every Nth lap (offset), pulse (repeats until the next gate), jump (the next gate it meets is gate n), random scale note (seeded), first lap only. |
| Parameter locks | `rules[gate].locks`: engine param id to value, held for that note, then back. setParam has no time argument, so the lock rides a timer aimed at the note (a few ms either way; the note itself is sample-exact). |
| Per-track length and speed | Each ring has its own gate count (1 to 64), meter, bars a lap and lap speed (1/4x to 4x); the polymeter readout counts them. |
| Pattern chaining | `state.chain`: sections of presets for N bars each, deterministic, round again; MIDI export follows the song. |
| Motion lane | A ring (`motion`) or a coin (`motion`) whose gates send visual events instead of notes, on the motion bus at the notes' times. Never in MIDI, never to an engine. |

## Playground ports and engines

`KEPEK_PORTS`: `pitch` and `gate` as poly cables (four voices, V/oct from C4), `vel`, `depth` and `spin` as mod
(`modules/synths/wasm-dsp/ports.ts` conventions), written on the audio clock from each scheduled note. Coins play any
instruments registry engine (`getEngine`), or `slices`: tumut's break (the break builder's last "Send to lupul" break,
else its jungle break) cut in sixteen, note 36 + i playing slice i.

## Cost and comfort

One canvas, the shared maia-ui ticker, 30 fps cap, paused offscreen; Performance mode and Reduce Motion draw plain dots
at 6 fps. Notes are scheduled by tikit's scheduler timer (25 ms, 120 ms lookahead) on the AudioContext clock, never by
the animation frame, so timing is the same in every mode.

## Checks

`bun test modules/kepek`: closed form; deterministic per seed for every preset under any window slicing; seeded chance;
locked grids for 5:4, 3:4, 7/8, 5/4, 11/16, 9 over two bars and 6 at 90, 120, 137 and 174 BPM (to the sample); a falling
coin on the grid without doubled slots; morph between; polymeter cycles (5 vs 7 = 4 beats, 7/8 vs 4/4 = 28, 11/16 vs
4/4 = 44, 5/4 + 7/8 + 4/4 = 140, ring speeds); repeats after the cycle; the rate cap (roll, drone, bounded at any cap);
vanish, loop, wormhole, merge; step components; chaining; motion; MIDI export read back; the tikit Source adapter
(every note once, at its exact time, on the right engine).

## Not checked yet

- Heard only through the test recorder and a short browser check; the presets' engine choices and levels want ears.
- Parameter locks on engines whose params glide may smear; motion events have no listener in Holo yet (the shader
  side subscribes with `onMotion`).
- The look waits on the welew design pass (coin funnel, unrolled lanes, pixel mana coins); this is the plain Holo well.

## Provenance

Code, tests, presets and this README: Claude (Claude Code, claude-opus-5-5), 6 Dec 2026. It reads tikit's
`modules/sequencer` (Scheduler, InternalClock, engineTarget) and tumut's break functions without changing them. No
local model was used (the machine was busy), no samples: the break is tumut's own synthesis.
