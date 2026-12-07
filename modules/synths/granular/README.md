# dusud, the granular synth (code name granular)

Clouds of short grains read from a sound. Demo, with ozo's dev server running (`bun run dev`):
`/modules/synths/granular/demo.html` (http://127.0.0.1:5847/modules/synths/granular/demo.html). Pick a source, then
play keys.

## Sources

- **Pool sound:** the approved Pool, listed and served by lupul's routes (`/api/sampler/sounds`,
  `/api/sampler/audio?id=`): vt ids only; staged stg ids only with **Include staged (not approved)** ticked, marked
  with their id; rejected items never. The page fetches by id, decodes, mixes to mono and builds mip levels; the
  audio thread keeps them. Nothing is copied, saved or bundled, and the demo is not a Vite build input. Each note on a
  Pool sound is counted for credits in lupul's plays log (`kit: dusud`).
- **Live input:** only after **Open live input**. It feeds a ring of about 5.5 s in memory that is overwritten as it
  goes and cleared on **Stop live input** (which also releases the device). Nothing is recorded, saved or sent.
- **Another engine:** gonog (Bowed Drone), wawaw (Slow Glass Pad), tabat (Thin Pulse Pad) or sasas (Night wind),
  hosted inside dusud's AudioContext with `PolyEngine.hostIn` (as robor hosts its carriers), holding C3 into the same
  ring. It isn't heard directly; only the grains are.

## Controls

| Group | Controls |
|---|---|
| Cloud | Position, Scan speed (-2 to 2 times real time), Freeze, Grain size (5 ms to 1 s), Density (1 to 200 a second), Spray (position jitter, up to 1 s), Timing jitter (even to random gaps) |
| Pitch | Pitch ±24 st, Fine ±100 ct, Random pitch (up to ±24 st) with its kind (Free, Octaves, Octaves up, Fifths up), Keys track pitch (from the sound's root; off, every key plays the set pitch) |
| Grain | Window (Hann, Gauss, Tukey, Triangle, Percussive, Reverse perc), Reverse chance, Stereo spread, Max grains (4 to 64 per voice) |
| Filter, Amp envelope, Filter envelope | The shared per-voice low-pass with its envelope and the amp ADSR (`engine/chain.ts`, `engine/adsr.ts`), click-free release |

On a live ring, Position is how far back the grains read (0 is now); Scan only moves the ring once it is frozen.
Freeze stops the play head, and on a live ring also stops the writing, so the last seconds hold still.

## How it works

- One AudioWorklet voice per note (`processor.ts`, bundled by Vite's `?worker&url`), each a `GranularCore`
  (`dsp.ts`), into the shared filter and amp. Up to 8 voices; a third note on a full engine steals the oldest.
- **Alias-safe pitch:** lupul's mip approach. Five levels (`sampler/dsp.ts buildMips`, Blackman windowed-sinc, then
  halve); a grain pitched up blends the two levels around log2(rate), so no level is stepped more than two frames per
  output frame. The live ring builds four levels as it is written (a causal 31-tap half-band per level, 512 frames of
  lag), and grains read behind it: a grain faster than real time starts far enough back not to catch the writer.
  Reads are 4-point Hermite.
- **Click-free:** every window starts and ends at exactly 0; the windows are evened out by their power.
- **CPU cap:** each voice keeps to Max grains, and all voices share a budget of 160 grains. When either is full the
  oldest grain fades out over 96 frames (2 ms) to make room, instead of stopping dead.
- **Level:** grains are normalised by 1 / sqrt(density x size) (they add by power), smoothed over 30 ms, so turning
  Density doesn't jump. Then a DC blocker per channel, a peak ceiling at -1 dBFS (`engine/svf.ts Ceiling`) and a soft
  clip above 0.9 that stays under 0.999.
- **Scope:** the panel draws the sound and its grains (across by where they read, up by pitch, brighter while
  louder). Voices send their grains about 20 times a second, only while the scope is shown. About 15 frames a second
  with short trails; with Reduce Motion, twice a second with no trails.

## Presets (all original)

| Preset | Why |
|---|---|
| Cloud Pad | Long, overlapping Hann grains with wide spray smear any sound into a soft, even pad |
| Shimmer | Grains jump up by fifths and octaves at random and spread wide: a bright halo over the note |
| Stutter | One frozen slice repeated by synchronous grains with flat tops: a buffer repeat that keeps time |
| Frozen Texture | A frozen moment scattered by wide spray and half-reversed Gauss grains: still, but moving inside |
| Slow Stretch | Scanning at a quarter speed with dense grains stretches a sound four times without changing its pitch |
| Dust | Tiny percussive grains at random times and pitches across the whole sound: crackle, rain, dust |
| Reverse Swell | Every grain backwards through a rising window while the head drifts back: the sound breathes in |
| Low Choir | Many slightly detuned grains an octave down, darkened by the filter, thicken like a low choir |

Plus Init (every control at its default).

## Tests (`bun test modules/synths/granular`, 22)

Every source is made in the test (sines, a chirp, a harmonic tone, noise); no recorded audio.

- Windows start and end at 0; soft ceiling under 1; random pitch kinds land on their steps.
- Every preset on a tone and on noise at notes 36, 60 and 84: no NaN, no DC (mean under 0.002), peak under 1, not
  silent. Every non-envelope param at its min and max at notes 0 and 127: finite, under 1. No source: silence.
- Pitch within 0.5 cent from -24 to +24 st (measured inside single grains), Fine adds its cents, keyboard mode tracks
  from the root and ignores keys when off, a 48 kHz file plays in tune at 44.1 kHz, a dense sprayed cloud centres on
  the pitch (within 3 cents), +24 st on a 9 kHz sine stays more than 40 dB under a 1 kHz one (no aliasing), Octaves
  random pitch lands on the octaves.
- Density: each doubling from 2 to 200 moves the level less than 4.5 dB; a live sweep from 4 to 200 never steps
  more than 3 dB between 150 ms frames and stays within 6 dB once grains overlap.
- Freeze holds a scanning file (the chirp's pitch stops climbing) and the live ring (a new input isn't heard).
- A live input read at +12 st is in tune (0.5 cent) and never jumps (no reading past the writer).
- The cap: never more than Max grains per voice (plus the few fading), the shared budget holds across 8 busy
  voices, steals fade (largest step under 0.03), and every grain is given back.
- 60 s of Shimmer with scan: finite, under 1, level steady within 3 dB, no DC.
- Engine on a fake AudioContext (`engine.test.ts`): stereo voice per note with the values, source and root; a
  catalog note names the root; params reach live voices, amp ones don't; Freeze reaches the feed; every preset
  loads. The two worklet shells run in bun with stand-in globals: the feed stores a sound and writes its input, a
  voice sounds from a Pool sound and from the live ring and posts its scope, and grains are given back.

**CPU** (one voice, bun on this Mac while other agents were busy; a worklet runs the same JavaScript): Init 0.2%,
Cloud Pad 0.5%, Shimmer 0.5%, 64 grains at once 4.2% of one core.

## Not checked yet

- In a browser, by ear: the Browser pane was at its tab limit and the one free-looking tab could not be reused, so
  the demo page was only checked as far as Vite serving and transforming every module (all 200). The live input,
  the feed engines and the scope's motion have not been heard or seen in a real page.
- The feed engines' levels into the ring (each has its own limiter; a quiet one gives quiet grains).
- A Vite production build of the worklet (same `?worker&url` pattern as robor and sasas, which build).

## Who made what

Built 6 Dec 2026 by Claude Code (claude-opus-5-5). A local model (Ollama qwen3:8b) was asked for the window tables
(`windowTable`); the call timed out after 300 s on a loaded machine, so they were written by hand and checked by the
tests. No other model output is in here. Reused as they are: lupul's `buildMips`, `lowpassTaps`, `detectPitch`,
`chooseRoot`, its kit search and its audio routes; the shared `engine/` core (PolyEngine, ADSR, chain, svf). No
samples and no third-party code.
