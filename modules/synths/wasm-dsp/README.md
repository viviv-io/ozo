# wasm-dsp: the shared half of ozo's WebAssembly engines

polop (`../macro-osc`) and rinir (`../resonator`) run open-source eurorack DSP (MIT, Emilie Gillet) compiled to
WebAssembly. This folder holds what they share; each engine's README has its provenance, licence notice and checks.

| File | What |
|---|---|
| `build.sh` | Builds both .wasm files from `./vendor-src/eurorack` at pinned commits (cloned if missing); `--native` also builds them for the Mac and writes each engine's `fixtures/reference.bin` |
| `resampler.h` | Streaming Kaiser-windowed sinc resampler, native rate to the context rate (pass-through when equal) |
| `reference_main.cc` | The native reference renderer (`--native`) |
| `engine-base.ts` | `WasmEngine`: the main-thread half (fetch and compile the .wasm once, one worklet node, Master, notes on exact frames, presets, `hostIn`, `port()`) |
| `ports.ts` | `Patchable` and `PortSpec`: how the Playground finds an engine's inputs and outputs, and the signal conventions (V/oct as octaves, gates over 0.3, mod added to the knob, poly cables) |
| `testing.ts` | Test helpers: load a .wasm from disk, render quanta with CV, autocorrelation pitch |

Tools (free, Homebrew): `llvm`, `lld`, `wasi-libc`, `wasi-runtimes`. No emscripten. Rebuild after changing a shim:
`zsh modules/synths/wasm-dsp/build.sh --native`, then `bun test modules/synths/macro-osc modules/synths/resonator`.
