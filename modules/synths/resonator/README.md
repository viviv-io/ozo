# rinir, the resonator (code name resonator)

Modal bars, plucked strings, sympathetic strings and an FM voice, plus a strings-into-reverb model: 1 to 4 voices
struck round-robin from keys or MIDI, a strum input, or any audio patched into its exciter input in the Playground.
The sound is the resonator DSP from Emilie Gillet's open-source eurorack code (MIT), compiled unchanged to
WebAssembly and run in an AudioWorklet. Demo: `resonator/demo.html` (with `bun run dev`,
http://127.0.0.1:5847/modules/synths/resonator/demo.html); in ozo: Instruments, rinir.

## Playing it

- Each key strums the next voice at that pitch; keys pressed together are queued one 0.5 ms block apart so a chord
  rolls across the voices (the module's strum inhibit would otherwise swallow all but one). There is no note-off and
  no velocity, as on the module: notes ring out by Damping.
- **Models:** Modal, Sympathetic strings, String, FM voice, Sympathetic in key (the strings snap to the chord
  Structure picks), String and reverb.
- **Voices** 1 to 4: with more than one, odd voices go to OUT and even to AUX, so the stereo mix spreads a chord
  (Width narrows it). **Gain** (dB) evens out the models, whose own levels differ by about 25 dB; presets set it so
  one strum peaks near 0.2.

## Playground ports (`PORTS` in engine.ts)

| Port | Signal | What |
|---|---|---|
| pitch | V/oct | Added to the key; with no keys, 0 V is the module's tonic (C1) |
| strum | gate (rising edge over 0.5) | Strikes the next voice. With nothing here, a pitch change on the V/oct cable or an onset in the exciter audio strums, as on the module |
| fm | V/oct | Through the FM amount |
| structure, brightness, damping, position | -1..1 | Added to the knob |
| audio | audio | Replaces the internal exciter (noise-gated as on the module); every channel summed |
| mix (stereo) / out / aux | audio | Outputs 0, 1, 2 |

The module allocates its own voices, so its CV inputs read channel 0 of a poly cable; patch several rinirs for more.

## How it works

- `dsp/shim.cc` runs one upstream `Part` at 48 kHz (the module's rate) in 24-frame blocks, with the strum and
  normalisation logic of upstream's `rings.cc`, `cv_scaler.cc` and `strummer.h` rewritten for keys and cables, and the
  shared resampler to the context rate (a straight pass-through at 48 kHz).
- `set_polyphony` re-tunes every resonator, so the shim calls it only when the knob changes (as the module's UI does).
- The .wasm is about 70 KB, no imports.

## Checked

`resonator.test.ts`: WASM equals the native build sample for sample on all 6 models; the string model in tune within 3
cents from C2 to C4 at 48 and 44.1 kHz (it runs sharp up high, 7 cents at C5 and 16 at C6, the same in the native
build: its delay-line filter); every model at the knobs' extremes with four stacked strums is finite and under full
scale, its mix DC-free; presets sound and a four-key chord stays under full scale after the engine gain; a chord rolls
onto OUT and AUX; width 0 is mono; the strum cable with V/oct and the audio exciter with onsets both play it; CPU
(printed): about 1 to 5% of one core for four voices in Bun on this Mac, best of three runs.

## Not checked yet

- By ear against the hardware module.
- In the Playground itself; Safari and Firefox.
- The modal model's first partial sits about 18 cents under the key at structure 0 (also in the native build; it is
  the DSP's stiffness model). Left as is.

## Provenance

| What | From | Commit | Changed? |
|---|---|---|---|
| `rings/dsp/**` (part, resonator, string, FM voice, string-synth part, reverb, onset detector), `rings/resources.cc` | github.com/pichenettes/eurorack | f4cfa7697095a28d292bff758beb51deb49b5a86 (2026-10-12) | No: compiled as is, with upstream's desktop switch `-DTEST` |
| `stmlib/dsp/units.cc`, `stmlib/utils/random.cc` and the headers they pull in | github.com/pichenettes/stmlib | d18def816c51d1da0c108236928b2bbd25c17481 (2023-09-03) | No |
| `dsp/shim.cc` | ours | | Written for ozo; the strum logic follows upstream rings.cc, cv_scaler.cc and dsp/strummer.h (MIT, same author) |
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
are ours, and the maker is named only in the credit. The sympathetic-string chord table in `rings/dsp/part.cc` is credited there to Bryan Noll (inside the same MIT
file). The notice, verbatim from the source files' headers (each file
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
