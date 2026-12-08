# Synths

ozo's own synth engines, one folder per kind of synthesis, on a small shared core. Each engine has a bare demo page.

- `three-osc/`: a classic subtractive synth. Three oscillators (wave, octave, fine, level), a resonant low-pass with
  its own envelope, an amp envelope, four presets. Plain Web Audio nodes: the built-in oscillators are already
  band-limited, so it needs no worklet. Demo: `three-osc/demo.html`.
- `wavetable/`: one oscillator scanning a generated wavetable (Basic morph, Vowel formants, Digital PWM), with
  Position, Pos env (the filter envelope sweeps the position), the same filter and envelopes, three presets and a
  frame view. Demo: `wavetable/demo.html`.
- `chip/`: **pipip**, the chiptune engine (code name chip). See its section below. Demo: `chip/demo.html`.
- `vocoder/`: **robor**, a 16-32 band vocoder. vovov talks by default (rendered in its worklet), or the mic (button
  only, never recorded) or a Pool file; carriers are built in (saw, pulse, noise, pipip pulse) or any engine with
  `hostIn`. See `vocoder/README.md`. Demo: `vocoder/demo.html`.
- `texture/`: **sasas**, noise and texture beds (wind, rain, vinyl, room tone, tape hiss, sub drone, hum) with pitched
  noise on the keys. See `texture/README.md`. Demo: `texture/demo.html`.
- `nature/`: the **nature bed** (name pending), outdoor beds that never loop: water, birds, insects, fire, wind and
  thunder, synthesised, on an XY pad with scenes, a seed and event keys. Its page is `#/nature`. See `nature/README.md`.
- `sub37/`: **wubuw**, a fat two-oscillator analog-style mono synth: morphing oscillators with hard sync, a locked sub,
  noise and feedback into a 2x-oversampled zero-delay-feedback ladder (6 to 24 dB), two looping envelopes, two LFOs, a
  mod matrix, mono or duo with glide. See `sub37/README.md`. Demo: `sub37/demo.html`.
- `catcher/`: **nemen**, sample anything (experimental): the mic, a line, a tab or the system sound, an ozo engine or bus,
  a file, a video or a URL, caught from an always-on 60 s look-back and played at once on a hosted lupul (one-shot, keys,
  slices) or dusud (freeze), through a lofi rack. Memory only. See `catcher/README.md`. Demo: `catcher/demo.html`.

Open a demo with ozo's dev server running (`bun run dev` in `ozo`), at `/modules/synths/<engine>/demo.html`.

## The core (`engine/`, plain TypeScript, no React)

- `types.ts`: the `SynthEngine` interface (start, ready, noteOn, noteOff, allOff, setParam, getParam, loadPreset,
  setVolume, analyser), `ParamSpec` (id, label, group, min, max, step, default, unit, `curve: 'log'`, `options` for
  choices) and `Preset` (a name and only the values that differ from the defaults). Every value is a number; a
  choice is an index into `options`.
- `voices.ts`: `VoiceAllocator`, the voice bookkeeping: retrigger the same note in place, else a silent slot, else
  steal the voice released longest ago, else the oldest held one.
- `adsr.ts`: the envelope maths (`adsrLevel`) and the same curve scheduled onto an AudioParam. Release starts from
  wherever the envelope is, so there are no jumps.
- `master.ts`: volume, a soft limiter and an analyser tap.
- `poly.ts`: `PolyEngine`, the base class: AudioContext on the first gesture, voices, params, presets.
- `chain.ts`: the low-pass and amp voice tail both first engines share.

## Wavetables

`wavetable/tables.ts` draws every table from harmonic spectra in code: 64 frames of 2048 samples. Each frame is kept as
10 mip levels, where level L keeps harmonics up to 512 >> L; a voice reads the richest level whose top harmonic stays
under Nyquist, so high notes don't alias. The reading happens in an AudioWorklet (`wavetable/processor.js`, plain JS
because a worklet module loads on its own): built-in PeriodicWaves can't morph between frames, and our own mip levels
keep the band-limiting testable. Tables reach the audio thread once and are shared by every voice.

## pipip, the chiptune engine (code name chip)

A tracker playing chip voices, in the keygen and cracktro spirit. Not a `SynthEngine`: it plays songs, not keys.

- **Voices:** pulse with any width and PWM (polyBLEP edges), a 32-step 4-bit triangle, a smooth triangle, saw,
  noise from a 15-bit LFSR (long: 32767 steps, short: 93), a 32-step 4-bit wave channel, and 8-bit samples drawn
  in code (`samples.ts`: one-cycle organ, reed, brass, glass, sub; kick, snare, hat, zap one-shots).
- **Chips** (`chips.ts`): NES-like (two pulses at four widths, triangle, noise), Game Boy-like (two pulses, wave,
  noise, 8-bit out), C64-like (three voices of pulse/triangle/saw/noise with ring, sync and a resonant low-pass),
  Amiga-ish (four 8-bit sample channels panned L R R L, 22 kHz out). Volume is held to each chip's steps.
- **Songs** (`format.ts`): plain JSON. Classic tracker timing (a tick is 2.5 / tempo s, `speed` ticks a row, four
  rows a beat), instruments, patterns of rows like `"C#4 1 30 037|--- . .. ...|…"`, an order list and a loop point.
  Effects: `0xy` arpeggio, `1xx`/`2xx` slides, `3xx` tone portamento, `4xy` vibrato, `Axy` volume slide, `Cxx`
  volume, `Pxx` pulse width, `Wxy` width sweep, `Q0x` retrigger, `Fxx` speed or tempo, `Zxx` filter cutoff.
- **Sequencer** (`sequencer.ts`, pure): a song in, ticks out, each tick every channel's wave, pitch, level, width.
  The envelope maths is `engine/adsr.ts`'s; the level targets the end of each tick and the core glides there in
  1.5 ms, so ticks never click.
- **Core** (`processor.js`): the AudioWorklet and its `ChipCore`, which also runs in tests. `player.ts` runs the
  sequencer 150 ms ahead and posts ticks with exact frames; start and stop fade with `scheduleAttack` and
  `scheduleRelease` (the cancelAndHoldAtTime release). Output bit depth and sample-rate reduction are per player.
- **From a shell:** `bun modules/synths/chip/cli.ts plan <song.json>` prints every tick plus samples and tables
  (the numpy renderer the project's numpy renderer plays these, with the same maths: correlation 1.000 against the
  worklet core); `cli.ts check <song.json …>` validates songs.
- **Songs:** `chip/tunes/*.json`, eight original keygen-style loops written by the project's numpy renderer (change
  them there). Any page that imports `format.ts`, `sequencer.ts`, `player.ts` and `processor.js` can play them.
- **Tests:** `chip/chip.test.ts`: timing, every effect's maths, cell parsing, validation, LFSR periods, 4-bit
  steps, a rendered pulse's pitch and width, and the bundled songs.
- **Tracker groundwork** (6 Dec 2026, for the full pipip tracker; the editor UI waits on the layout pick from the
  `pipip-tracker` design pass):
  - `song.ts`: the tracker song model. Famitracker-shaped: per-channel patterns, an order list of frames naming one
    pattern per channel, a loop frame, speed, tempo and groove. Saved as JSON with `"schema": 1` and cells as tracker
    text; `load()` also lifts any engine song (the bundled tunes) and refuses newer schemas. `toEngine()` flattens to
    the engine's Song, losslessly.
  - Instruments take Famitracker-style `macros` (volume, arp, pitch, duty) with loop and release steps; songs take
    `groove` and their own `samples`. The sequencer runs them, can start at an order and row, and mutes channels.
  - `edit.ts`: undoable edits as pure functions: set note, instrument, volume and effect; insert and delete row;
    transpose, copy, cut and paste (replace or mix) a block; interpolate volume or an effect; history with undo/redo.
  - `transport.ts`: play song, pattern (looped), from the cursor, a looped selection; mute/solo mask; note preview.
    `ChipPlayer.play(song, { start, once })` and `setMute(mask)`.
  - `render.ts`: offline WAV of the mix and per-channel stems through the same ChipCore (stems sum to the mix).
    `midi.ts`: a type 1 MIDI file, a track per channel (or a file per channel), tempo from speed and tempo.
  - `mod.ts`: reads a basic 4-channel .mod you own into the model on the Amiga-ish chip (samples carried in the
    song; loops play as one-shots; unmapped effects are counted). Nothing third-party is bundled.
  - `cli.ts render | midi | tracker | import-mod`, and `plan --solo N / --mute N,M` for numpy stems.
  - Tests: `chip/tracker.test.ts`.

## Adding the next engine

FM, additive, granular and physical modelling are the likely next ones.

1. Make a folder, e.g. `fm/`, with `params.ts` (a `ParamSpec[]` and a few `Preset`s; `adsrParams` and `filterParams`
   from `engine/poly.ts` save typing) and `engine.ts`, a class extending `PolyEngine` that implements `makeVoice`
   (build one note's nodes, return a `Voice` with release, kill and optionally update) and `ampEnv`. Override
   `prepare` if it needs a worklet or data loaded first.
2. Add `demo.html` and `demo.tsx` (copy three-osc's) rendering `SynthDemo` with the engine.
3. Add the pure parts to `synths.test.ts`: params and presets in range, and any maths the engine adds.

Controls come from maia-ui (Param, ControlGrid, Select, Segmented, ScopeFrame). If a control is missing, add it to
maia-ui first.

## Keep it original

Everything here is made from scratch: no copied presets, no third-party wavetables, no samples, and no songs or
melodies taken from existing modules, demos or games (pipip's songs are written for it). Presets are our own
settings with our own names; tables are generated by code in this folder. The folder is written so it can later be
split out as its own open-source package: keep personal names and paths out of it. It reuses the Keys module's piano,
computer-keyboard map and MIDI input only in the demo page (`SynthDemo.tsx`); the engines depend on nothing outside.
