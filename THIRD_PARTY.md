# Third-party code in ozo

| What | Where in ozo | From | Licence |
|---|---|---|---|
| iris (audio visualiser engine) | `modules/holo/iris/` (unchanged copy), ideas in `modules/holo/shaders.ts` and `engine.ts` | the author's iris-lab repository, commit a67e81326ddc | No licence file yet. **Open:** needs a licence before ozo is published. |
| maia-ui (styles and components) | package `maia-ui` (linked, not copied) | the author's maia-ui repository | No licence file yet. **Open:** same. |
| Command palette registry and context-menu model | `modules/palette/registry.ts`, `src/ui/contextMenu.ts` | adapted from the author's earlier private projects | Rewritten here; no outside code. |
| Generate's flow engine | `modules/generate/flow/` | see `modules/generate/AGENTS.md` | Recorded by that module's builder. |
| holo-arsenal (Holo's library of visualisers) | imported from `holo-arsenal/src` (not copied) | this project | Original looks are ours; imported ones keep their licences, listed per look in `holo-arsenal/credits.json` and LICENSES.md, and on the Holo page's Credits tab (one MIT import: webgl-noise, Ashima Arts). |
| Eurorack module DSP (macro oscillator, resonator) and stmlib | compiled into `modules/synths/macro-osc/macro-osc.wasm` (polop) and `modules/synths/resonator/resonator.wasm` (rinir); source not copied into the repo (`vendor-src/`, gitignored, rebuilt by `modules/synths/wasm-dsp/build.sh`) | Emilie Gillet (Mutable Instruments): github.com/pichenettes/eurorack at f4cfa7697095, stmlib at d18def816c51 | MIT (notice below). Hardware files (CC-BY-SA) and the GPL-3.0 test harnesses are not used. Credited in the UI from `modules/credits/open-source.json`. **Open:** the six-op FM patch banks (built from DX7 SysEx banks) and the speech word banks (from TI ROMs) inside the MIT resources have unclear rights of their own; see `modules/synths/macro-osc/README.md`. |
| Filter-design maths in beleb (the dynamic EQ) | `modules/eq/design.ts`, `modules/eq/sources.ts` | Robert Bristow-Johnson's Audio EQ Cookbook (https://www.w3.org/TR/audio-eq-cookbook/); Martin Vicanek, "Matched Second Order Digital Filters" (2016, https://vicanek.de/articles/BiquadFits.pdf); Paul Kellet's economy pink-noise filter (https://www.firstpr.com.au/dsp/pink-noise/) | Published formulas, implemented from the texts; no code copied. Credited on the beleb page. |
| React, Vite, AssemblyScript, TypeScript | npm packages | upstream | MIT / Apache-2.0 (see each package). |

Shaders are written for Holo; the feedback warp and noise-flow field follow iris's warp shader (same author).

## MIT notice: eurorack DSP and stmlib (Emilie Gillet)

Verbatim from the source files' headers (each file carries one of the years 2012, 2014, 2015, 2016 or 2021):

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
