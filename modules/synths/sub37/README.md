# wubuw, the analog-style mono synth (code name sub37)

A fat two-oscillator analog-style mono synth: two morphing oscillators with hard sync, a locked sub, noise and a
feedback knob into a driven 4-pole ladder, two looping envelopes, two LFOs, a four-slot mod matrix, mono or duo
(two-note paraphonic) with glide. One AudioWorklet runs the whole synth. Demo: `sub37/demo.html` (with `bun run dev`,
http://127.0.0.1:5847/modules/synths/sub37/demo.html).

The architecture is inspired by a classic two-oscillator paraphonic analog with a transistor ladder; the circuits are
modelled from textbook maths, and the names, presets and panel are our own. No maker or model name appears anywhere a
user reads (a test checks the params and presets).

## How it works

- `processor.js`: the worklet and every part of the core, plain JS with no imports, also run by the tests.
  - **Oscillators** (`OscBank`): one Wave knob per oscillator morphs triangle, saw, square, then narrows the pulse to
    8%. Every step (saw wrap, pulse edges, hard-sync resets, the sub's flips) gets a polyBLEP correction, so high notes
    don't alias. Output is one sample late so a correction can reach the sample before the step. Osc 2 has octave,
    interval (-12 to +12 semitones: a sub-octave or a fifth) and beat (cents), and hard sync to osc 1. The sub is a
    square flipping on osc 1's cycles, so it is locked one or two octaves below it.
  - **Mixer:** osc 1, osc 2, sub, noise and feedback (the output fed back in through a tanh: grit and growl). Levels
    glide over 5 ms. The sum goes into the filter drive (a gain of 0.5 to 8), so a hot mixer overdrives the ladder.
  - **Ladder** (`Ladder`): four trapezoidal one-poles in a loop, zero-delay feedback (the loop is solved each sample).
    The tanh sits on the input minus the feedback, where a real ladder's input pair clips: it gives the drive and
    holds self-oscillation steady. Taps after 1 to 4 poles give 6, 12, 18 and 24 dB per octave; resonance always comes
    from pole 4. The passband falls by 1/(1 + k) as resonance rises, and only 35% of that is made back, so the bass
    thins as it does on the real thing. Key tracking follows the glided pitch. A -80 dB hiss lets it start ringing on
    its own.
  - **Multidrive:** an asymmetric tanh after the ladder (even and odd harmonics).
  - **Oversampling:** the ladder and multidrive run at 2x, between half-band FIR filters (47 taps, Kaiser; images at
    least 60 dB down). About 0.5 ms of latency.
  - **Envelopes** (`Env`): delay, attack, hold, decay, sustain, release, on the same curve as `engine/adsr.ts`. A
    retrigger restarts the attack from the current level, so it never clicks. Loop: with the key held, after the decay
    time it runs the release, then starts over.
  - **LFOs** (`Lfo`): triangle, sine, square, saw up and down, sample and hold, smooth random; 0.01 to 200 Hz, or synced
    to the tempo (4 bars to 1/32, triplets too); optional reset on each new phrase.
  - **Mod matrix:** four slots of source (LFO 1, LFO 2, filter env, amp env, velocity, key, mod wheel), destination
    (pitch, osc 2 pitch, cutoff, resonance, PWM, wave, osc 2 wave, amp, noise), amount, and By wheel (how much the mod
    wheel gates the slot: 1 means nothing until the wheel moves).
  - **Keyboard** (`Sub37Core`): a note stack with low, high or last priority. Mono plays the picked note on both
    oscillators; Duo gives osc 2 the second note. Envelopes retrigger on each new note or run on (Legato). Glide: Rate
    (the time is per octave), Time (the same time for any interval) or Exp (an RC-style approach); Legato glide only
    glides between overlapping notes. Releasing a key returns to the note still held.
  - The worklet keeps a queue of timed notes and splits its block at each one, so the arp and step sequencer play it
    sample-exact.
- `engine.ts`: `Sub37Synth`, a `SynthEngine` (not a `PolyEngine`: one voice). Messages to the worklet: `on`, `off`
  (with their frame), `set`, `bend`, `all-off`. `pitchBend(semitones)` for the Instruments host, `bendWheel(-1..1)`
  times the patch's bend range. Shared `Master` (volume, soft limiter, analyser), `setInsert` and `hostIn`.
- `params.ts`: the controls in panel order and the presets, each with its why.
- `Panel.tsx`, `demo.tsx`, `sub37.css`: the demo page, laid out like a hardware panel (Modulation, Oscillators, Mixer,
  Filter, Envelopes, Keyboard, Arp, Output), every control maia-ui's (Param dials, Segmented, Select, Fader wheels,
  ScopeFrame through the Instruments scope, which stays still under Reduce Motion). Computer keys, the Keys piano and
  MIDI in; MIDI pitch bend, and CCs on a common mono-synth layout (1 wheel, 19 cutoff, 21 resonance, 18 drive, 5 glide,
  3 and 8 LFO rates, 23 to 31 envelopes, 27 filter env amount, 22 key track). The Arp section drives the shared arp
  (tikit, `modules/sequencer`) at the LFO tempo.

## Presets (original; each carries its why in `params.ts`)

Init, Tar Floor (fat bass), Rubber Acid (acid-ish bass), Basement Sub, Solar Lead, Glass Pluck, Bronze Brass, Long Hum
Drone, Wobble Wub, Twin Reese, Sync Scream.

## Tests (`sub37.test.ts`, `bun test modules/synths/sub37`, 28)

Wave morph weights and no DC on every shape; pitch within a cent from A0 to C8 on triangle, saw and square; osc 2
octave, interval and beat; polyBLEP keeps under a tenth of a naive saw's alias energy at 3.1 kHz; hard sync locks osc 2
to osc 1's period and the sub sits an octave below; half-band unity in the band and images 60 dB down; slopes fall 6,
12, 18 and 24 dB per octave (within 1 dB); resonance thins the bass by 3 to 9 dB; self-oscillation in tune within 5
cents from C2 to C8 with full key tracking (octaves within 3 cents); multidrive bounds; peak never past 1 at max drive,
resonance, feedback and multidrive on every slope, five keys and three cutoffs; every preset at five keys and two
velocities finite, under 1, no DC, sounding; 60 random settings; envelope matches `adsrLevel`, delay and hold timing,
looping; LFO shapes in range and tempo sync; priority low/high/last, return to a held note, duo on osc 2 (heard);
Time, Rate and Exp glide timing; legato glide; legato vs retrigger envelopes (retrigger from the current level); no
clicks on fast retriggers and releases; the mod wheel gating vibrato; presets in range, no hardware names; CPU; the
engine on a fake AudioContext (timed notes, params, bend, presets, all-off, one worklet).

**CPU:** about 1.9 to 2.4% of one core for the whole synth (Wobble Wub in duo, best of three 2 s renders in Bun, on a
busy machine). It is one voice, so that is the total.

**Not covered:** nobody has listened yet; the demo page was checked in the browser only as noted in the commit. The
triangle's corners have no polyBLAMP (its aliasing is low anyway). Audio-rate LFOs on pitch are not band-limited.

## Who made what

Written by Claude Code (Claude Opus 5.5), 6 Dec 2026: the core, params, presets, tests, engine and panel. The local
model (Ollama qwen3:8b) was asked for preset name ideas first; the call timed out (150 s) on a loaded machine, so none of
its output is used. No samples, no third-party code, no copied presets.
