# polop, the macro oscillator (code name macro-osc)

24 synthesis models behind three knobs (harmonics, timbre, morph), each with a modulation amount, through a low-pass
gate with decay and colour; 1 to 16 voices from keys or MIDI, or patched in the Playground. The sound is the
macro-oscillator DSP from Emilie Gillet's open-source eurorack code (MIT), compiled unchanged to WebAssembly and run in
an AudioWorklet. Demo: `macro-osc/demo.html` (with `bun run dev`, http://127.0.0.1:5847/modules/synths/macro-osc/demo.html);
in ozo: Instruments, polop.

## Playing it

- **Envelope:** Pluck (each key pings the low-pass gate; Decay and Colour shape it), Gate (the gate stays open while
  the key is down, closing with the decay tail), Drone (no trigger, the oscillator runs on; for the Playground).
  The decay envelope also drives timbre, morph and FM through their modulation amounts, as on the module.
- **Voices:** 1 is mono with last-note priority (a held key comes back without a new attack); 2 to 16 allocate to the
  longest-released voice, else steal the oldest. Velocity sets the level (the Velocity knob says how much).
- **Outputs:** Mix (OUT blended toward AUX by Aux blend, DC-blocked, into the Master), and raw OUT and AUX
  (DC-coupled, as the module, so they can be slow modulation). 0.5 on an output is the module's full scale.

## Playground ports (`PORTS` in engine.ts, `Patchable` in ../wasm-dsp/ports.ts)

| Port | Signal | Poly | What |
|---|---|---|---|
| pitch | V/oct (1.0 = an octave) | yes | Added to the key (or C3 with no key) |
| trigger | gate (> 0.3) | yes | Strikes the voice; in Gate mode also holds it open |
| level | 0..1 | yes | Opens the low-pass gate (patching it switches the gate to follow it, as on the module) |
| harmonics, timbre, morph | -1..1 | yes | Added to the knob (timbre and morph through their modulation amounts) |
| fm | V/oct | yes | Through the FM amount |
| model | 1.0 = all 24 | yes | Added to the model knob |
| mix / out / aux | audio | | Outputs 0, 1, 2 of the node |

A cable with one channel drives every voice; a poly cable (up to 16) drives voice n from channel n. CV is read once
per 12-sample native block, as the module's converters do. `engine.port(id)` gives the node and index.

## How it works

- `dsp/shim.cc` holds 16 upstream `Voice`s, each with 16 KB of RAM, builds each voice's `Patch` and `Modulations`
  from the knobs, keys and CV, renders 12-frame blocks and sums them. It runs the DSP at the module's real frame rate,
  47872.34 Hz (`kCorrectedSampleRate` in plaits/dsp/dsp.h: the module's codec clock), so pitch and every time
  constant match the hardware, and resamples to the context rate with a Kaiser-windowed sinc (32 taps, 256 phases).
- Silent voices (released and under -72 dBFS for a second) are skipped until their next note.
- `processor.js` allocates voices, copies connected CV into WASM memory and splits each 128-frame quantum at note
  events, so notes land on their exact frame (the arp and step sequencer play it sample-exact).
- The .wasm (about 210 KB) has no imports; the page compiles it once and hands the module to the worklet.

## Checked

`macro-osc.test.ts`: WASM equals the native build sample for sample on all 24 models; in tune within 2 cents from C1
to C7 at 48 and 44.1 kHz; transpose and pitch bend; every model at the knobs' extremes and the keyboard's ends is
finite, its OUT under 0.7 (full scale 0.5 plus resampler overshoot on clipped spikes) and its mix DC-free; every preset
sounds and a four-note chord stays under full scale after the voice gain; voices allocate, steal and free; mono
returns to the held key; the trigger, level, poly pitch and timbre inputs work; CPU per voice (printed): about 0.4 to
0.6% of one core per voice in Bun on this Mac (8 voices 1.5 to 4.7%), best of three runs.

## Not checked yet

- By ear against the hardware module (nobody here has one to A/B).
- In the Playground itself (it was being built at the same time); the port API above is ours and may need a shim.
- Safari and Firefox (checked in the in-app Chromium only).

## Data inside the DSP to know about

- The three **Six-op FM** models load banks of 32 patches each that upstream built from DX7 SysEx files (factory ROM
  banks and others, `plaits/resources/fm_patches.py`: "My favorite DX7 patches"). They are in the MIT-licensed
  `resources.cc`, but the patches themselves came from Yamaha's factory ROMs and other banks; their rights were not
  checked. **Open question for a public release:** keep, or replace with our own patches (the engine can load others).
- The **Speech** model's word banks are "LPC10 encoded words extracted from various TI ROMs"
  (`plaits/dsp/speech/lpc_speech_synth_words.cc`). Same open question (the Robot Words preset uses them).

## Provenance

| What | From | Commit | Changed? |
|---|---|---|---|
| `plaits/dsp/**` (24 engines, voice, low-pass gate), `plaits/resources.cc` (tables, wavetables, FM patches) | github.com/pichenettes/eurorack | f4cfa7697095a28d292bff758beb51deb49b5a86 (2026-10-12) | No: compiled as is, with upstream's desktop switch `-DTEST` |
| `stmlib/dsp/units.cc`, `stmlib/utils/random.cc` and the headers they pull in | github.com/pichenettes/stmlib | d18def816c51d1da0c108236928b2bbd25c17481 (2023-09-03) | No |
| `dsp/shim.cc` | ours | | Written for ozo, following the upstream `Voice` API |
| `../wasm-dsp/resampler.h`, `build.sh`, `reference_main.cc`, `engine-base.ts`, `ports.ts` | ours | | |
| `processor.js`, `engine.ts`, `params.ts` (presets), tests | ours | | |

Built by `zsh modules/synths/wasm-dsp/build.sh` (Homebrew llvm 23 clang, lld's wasm-ld, wasi-libc 34 and wasi-runtimes
23 for libc/libc++ headers and builtins; no emscripten). The source sits in `./vendor-src/eurorack` (gitignored,
cloned by the script if missing; none of its scripts is ever run). `build.sh --native` also builds the same sources
for the Mac and writes `fixtures/reference.bin`, which the tests compare the WASM against sample for sample (bit-exact
on every model). The upstream test harnesses (`*/test/*.cc`) are GPL-3.0 and are not used.

## Licence and credit

The DSP is MIT-licensed code by Emilie Gillet (Mutable Instruments). The UI shows the credit line from
`modules/credits/open-source.json` under the engine, with links to the source and to mutable-instruments.net in the
full flavour. No logo: "Mutable Instruments" is a registered trademark, the MIT licence covers only the code, and the
upstream README asks derivative works not to use the name as their own; so the engine's own name, models and presets
are ours, and the maker is named only in the credit. The notice, verbatim from the source files' headers (each file
carries one of the years 2012, 2014, 2015, 2016 or 2021):

```
Copyright 2012-2021 Emilie Gillet.

Author: Emilie Gillet

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
