# sasas, the noise and texture engine (code name texture)

Beds of noise for under a track: wind, rain, vinyl, room tone, tape hiss, a sub drone and mains hum, on top of five
raw noises. Keys can add pitched, resonant noise. Sound only: there is no visual, so nothing on its page flashes.

Demo: with ozo's dev server running (`bun run dev`), open `/modules/synths/texture/demo.html`. Press **Start bed**,
pick a preset, then shape it. Keys play pitched noise (set Keys level to 0 to turn that off).

## What's here

| File | Job |
|---|---|
| `dsp.ts` | `TextureCore`: the noises (white, Kellet pink, leaky brown, velvet, crackle), the seven generators, drift, wow, width, DC blocker and the -1 dBFS ceiling. No Web Audio, so tests run the same code |
| `processor.ts` | the AudioWorklet shell (loaded with Vite's `?worker&url`) |
| `engine.ts` | `TextureEngine`, the shared `SynthEngine` interface, plus `run(on)`, `hostIn(ctx, dest)` (so the vocoder can use it as a carrier) and `setInsert` |
| `params.ts` | 40 controls and 10 original presets |
| `TextureBar.tsx`, `demo.*` | the bare demo page (maia-ui controls only) |
| `texture.test.ts` | the checks below |

## The sound

- **Noise:** white, pink, brown, velvet (rate) and crackle (rate), each with a level. Every side of the stereo field
  has its own noise streams, so at full width left and right are unrelated (measured correlation under 0.15); Width
  at 0 folds to mono.
- **Wind:** pink noise through two resonant band-passes whose centres wander, with gusts on the level. **Rain:** a
  filtered bed plus sparse drops (short falling sine plinks, panned at random). **Vinyl:** crackle, hiss and rumble.
  **Room tone:** low pink plus three room modes. **Tape hiss:** shaped white noise with a slight flutter. **Sub
  drone:** a sine plus filtered brown noise, at a set pitch or following the keys. **Hum:** the mains series at
  50 or 60 Hz (second harmonic strongest), Buzz adds the upper odd harmonics.
- **Motion:** Drift moves the filter and the layer levels slowly at random (interpolated targets, bounded, never a
  random walk), Wow wobbles pitch through a short modulated delay (0.55 Hz, a record's turn).
- **Keys:** white noise through two band-passes at the key's pitch (Resonance up to Q 200 whistles), attack and a
  release that falls from wherever the level is.

Presets: Init, Night wind, Light rain, Worn record, Empty room, Tape bed, Ocean-ish wash, Static storm, Sub floor,
Whistle keys. All original settings.

## Checks (`bun test modules/synths/texture`)

Every preset: no NaN, no DC, under -1 dBFS, audible. Level after five minutes within 1 dB of the first minute
(Tape bed, Empty room). The bed starts and stops with a 60 ms fade (block levels only fall, silent by 0.6 s); a key
released mid-attack falls from where it was. Keys peak at their pitch; hum at 50 or 60 Hz; decorrelation; each
generator sounds on its own.

CPU (offline render of the same core in Bun, on a loaded machine): about 1 to 9% of one core depending on the preset.

## Not checked yet

- By ear in a browser, and the worklet in a real AudioContext (the Browser pane was full of other agents' tabs).
- Long runs past five minutes, and Safari or Firefox.

## Who made what

Built 6 Dec 2026 by claude-opus-5-5 (Claude Code). The noise sources were first asked of qwen3:8b (local, Ollama)
with a full brief, twice; both calls came back empty (the machine was heavily loaded), so everything was written by
hand. Pink noise uses Paul Kellet's published refined filter coefficients (public domain). No samples, no
third-party code.
