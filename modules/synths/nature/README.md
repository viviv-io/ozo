# murum, the nature bed engine (code name nature)

Outdoor beds that never loop: water, birds, insects, fire, wind and thunder, all synthesised in an AudioWorklet. Its
page is `#/murum` (`modules/nature/NaturePage.tsx`), look C "Scene cards" from the `ozo-nature-bed` design pass with
look B's layer strips. In Instruments it has a small bar (start the bed, its level, a link to the page). Its public
name is **murum**, a murmur like a brook (picked 7 Dec 2026, recorded in the viviv name catalogue); the code
name stays `nature`, as sasas's is `texture`.

## The sound

| Layer | How it is made |
|---|---|
| Water | Brook: a pool of bubbles, each a sine whose pitch rises as it dies, over pink noise through a wandering band-pass. Lake lap: low-passed brown noise on a slow swell, with low clunks. Waves: 6 to 14 s swells of pink noise whose low-pass opens as they break, with a fizz tail. Rain: high ticks plus a high-passed pink bed, by the weather. Shore (More) moves brook → lake → sea |
| Birds | Six species per seed: an FM chirp each (pitch, span, notes, contour: up, down, trill, warble), calling by chance, more at dawn and when close. A call may be answered from elsewhere in the field. An owl at night. Distance is a low-pass, less level and more air |
| Insects | Crickets: pulse trains of a 4 to 5 kHz sine; the chirp rate follows Warmth (Dolbear's law); how many sing follows the scene. Cicadas by day in warm weather. Frogs at night near water: a pulse train through two formants, in loose choruses; they fall silent after thunder and come back |
| Fire | sasas's crackle, log pops (a burst through a woody resonance), hiss and embers |
| Wind | Two wandering band-passes on pink noise with gusts; leaves rustle only in the gusts |
| Thunder | Rare low rolls past stormy: brown noise through a closing low-pass |

The pad: X is the time of day (dawn, day, dusk, night), Y closeness and density, Weather (four steps on the page) and
Warmth. Each layer has a level. Seed gives a new set of species and places; the same seed and settings always render
the same. Quality Light halves the bubbles and crickets.

Play: keys, MIDI or the page's pads fire one event. C4 wren, D4 thrush, E4 owl, C5 cricket, D5 frog, E5 log pop, F5
gust, G5 wave, A5 drip, B5 thunder; other keys from C3 up call a bird by pitch. Velocity is closeness. A played event
sounds even when its layer is down. Every event the scene fires goes out through `onEvent` (trigger out): the page
draws a spark for each, and another engine or Holo could follow them.

## Files

| File | Job |
|---|---|
| `dsp.ts` | `NatureCore`: every layer, the schedulers, a 4-line FDN for the air, DC blocker and -1 dBFS ceiling. No Web Audio, so tests run the same code. sasas's Pink, Brown, Crackle and Drift come from `../texture/dsp` |
| `processor.ts` | the AudioWorklet shell; posts the level and the fired events about 10 times a second |
| `engine.ts` | `NatureEngine`: the shared `SynthEngine`, plus `run(on)`, `fire(kind)`, `setParams`, `onEvent` |
| `params.ts` | the controls, six scenes, the event keys and `activity()`, the pad-to-layer shape the core and the page share |
| `NatureBar.tsx` | the bar on the Instruments page |
| `nature.test.ts` | the checks below |

## Checks (`bun test modules/synths/nature`)

Every scene: no NaN, no DC, under -1 dBFS, audible. Five minutes of Campfire: the last two minutes within 1.5 dB of
the first two. No loop: a 2 s window of Creek at dawn matches nothing in the next 30 s (correlation under 0.3).
Same seed, same render; another seed differs. Stop fades to silence within a second. Each event key sounds on its
own, and every fired event reaches the trigger out. The pad: dawn has more birds than night, night more insects,
thunder only past stormy.

CPU (offline render in Bun on a loaded Mac, one core): about 1.6 to 4.6 % per scene. Not yet measured on an iPad.

## Not checked yet

- By ear: no agent plays audio through speakers. The owner listens.
- The worklet in Safari and on a real iPad, and CPU there (the HUD's audio load).
- It isn't on the bus (`routing().channel`) yet, like sasas; it plays through its own limiter.

## Who made what

Built 7 Dec 2026 by claude-opus-5-5 (Claude Code), from the plan in the viviv-docs Parcel nature-bed-engine. No local
model was used for this one. No samples, no third-party code; the bubble model follows the published idea that a
bubble rings at a frequency that rises as it decays.
