# ziriz, the FM synth (code name fm)

Four sine operators in phase modulation (the DX way), one AudioWorklet per voice. Demo: `fm/demo.html` (with
`bun run dev`, http://127.0.0.1:5847/modules/synths/fm/demo.html).

## How it works

- `processor.js`: the worklet and its core (`FmVoice`, `Env`, `sine`, `ALGORITHMS`), plain JS with no imports, also
  run by the tests. Per sample: the four operators are computed 4, 3, 2, 1 (a modulator always has a higher number
  than what it feeds); each one is `sin(2π·phase + 2π·(sum of its modulators))`, so a modulator at level 1 is an index
  of 2π radians. Op 4 feeds back on itself (up to 1.5π, averaged over its last two samples to keep it tame). Carriers
  are summed and divided by how many there are. Then a DC blocker (8 Hz), and a soft bend above 0.9, so the output
  never goes past 1.
- Envelopes run per sample on the same curve as `engine/adsr.ts` (linear attack, decay and release as exponential
  approaches with a time constant of stage/4). A release starts from wherever the envelope is, so it never jumps.
  The key goes up through a k-rate `gate` param scheduled at the note-off time.
- `patch.ts` (pure): knob values plus key and velocity give the numbers the core needs. Ratio or fixed frequency,
  detune in cents; level × velocity (sensitivity 0..1) × key scale (up to 6 dB less per octave above middle C, up to
  6 dB more below, capped; carriers never above 1); envelope times × rate scale (up to twice as fast two octaves up).
  A knob turned while a note sounds sends a fresh patch; levels glide over about 4 ms.
- `engine.ts`: `FmSynth extends PolyEngine`. Each voice is a worklet node into a gain of 0.24; stealing fades that
  gain in 1.5 ms (as the other engines do).
- `AlgorithmView.tsx`: draws the current algorithm (carriers along the bottom, modulators above, op 4's loop).

## The eight algorithms (our own set)

| # | Wiring | Carriers | Good for |
|---|---|---|---|
| 1 | 4>3>2>1 | 1 | Growling basses, leads (deepest stack) |
| 2 | 4+3>2>1 | 1 | Brass, thick reeds |
| 3 | 4>3>1, 2>1 | 1 | Plucks, gongs (two colours into one carrier) |
| 4 | 4>3>2, 1 | 1, 2 | A bright stack plus a pure sine body |
| 5 | 2>1, 4>3 | 1, 3 | Two pairs: electric piano, bells, pads |
| 6 | 4>1, 4>2, 4>3 | 1, 2, 3 | One modulator roughening three tones: drums, organs |
| 7 | 4>3, 1, 2 | 1, 2, 3 | One pair and two sines |
| 8 | none | 1, 2, 3, 4 | Four sines: additive organ |

## Presets (original; each carries its why in `params.ts`)

Init, Lantern Bell, Tine Keys, Iron Bass, Brass Stab, Glass Pad, Ice Pluck, Temple Gong, FM Kick, Tin Snare,
Laser Zap.

## Tests (`fm.test.ts`, `bun test modules/synths/fm`)

Sine table accuracy; the envelope matches `adsrLevel`; algorithm wiring; pitch within a cent from A0 to C8, and for
ratio, octave, detune and fixed mode; every preset at five keys and two velocities stays finite, under a peak of 1.05
and free of DC; 60 random settings at the edges of every range never NaN or overload; no jump on release (even in the
middle of a slow attack) or on a knob turn; a released voice finishes; patch maths; params and presets in range;
voice stealing, the release gate and live updates through a fake AudioContext (`../testing/fake-audio.ts`); cost.

**CPU:** about 0.8 to 1.5% of one core per voice in Bun (best of five half-second runs on a busy machine).

**Not covered:** FM sidebands can still alias on high notes with high modulator levels (no oversampling). Nobody has
listened yet.

## Who wrote what

Written by Claude Code (Claude Opus 5.5): the core, the algorithms, the patch maths, presets, tests and view. A draft
of the per-sample envelope was asked of the local model (Ollama qwen3:8b) first; it timed out under load, so none of
its output is used.
