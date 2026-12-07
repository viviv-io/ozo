# FX: kerek (the rack) and nobon (the macro tool)

Public names: **kerek** is the shared FX rack, **nobon** the one-knob transition and macro tool. Effect families inside
kerek have their own names where they stand alone: **kuruk** (crushers), **nubun** (spatial delays and reverbs),
**fuzuf** (distortion and drive filters), **wobow** (the bucket-brigade delay), **yoyoy** (the tape looper),
**dilid** (the time stretcher) and **yesey** (the retro and lofi filters). Code names (folders, types) stay plain.
The arp and step sequencer that plays into any engine is **tikit**, in `modules/sequencer`.

Demo: with the dev server running (`bun run dev`), open `/modules/fx/demo.html`: 3-Osc played by tikit's arp, through a
kerek chain and nobon's stage, with maia-ui controls.

## How it plugs in

- **After any engine:** `createRackNode(ctx, { rack })` (node.ts) is an `AudioInsert`; `engine.setInsert(node)` puts it
  between the engine's voices and its limiter (`synths/engine`: `SynthEngine.setInsert`, `Master.setInsert`, both
  optional and backward compatible). Two racks chain: `a.output.connect(b.input)`, then
  `engine.setInsert({ input: a.input, output: b.output })`.
- **In the mixer:** `import './register'` once offers kerek to the bus's insert slots and aux returns as type
  `fx.rack` (state: a RackState, or `{ stage: true }` for nobon's stage).
- **Before any engine:** tikit (`modules/sequencer`) drives `noteOn(note, vel, at)` / `noteOff(note, at)`; the engine
  core takes the optional `at` (AudioContext seconds) for lookahead scheduling.

## Pieces

| File | What |
|---|---|
| `core.ts` | The effect contract (`EffectDef`, `EffectDsp`), `Smoother` and the shared DSP pieces (delay line with Hermite reads, DC blocker, one-pole, LFO, tempo divisions). |
| `effects/*.ts` | One effect per file; `effects/index.ts` lists them and their families. Saved racks refer to `type`, so types never change. |
| `rack.ts` | `FxRack`: ordered slots, on/off, wet/dry, crossfaded reorders, JSON save/load (`parseRack`). Pure DSP. |
| `macro.ts` | nobon: macros, mappings and curves, ramps on a beat clock, hold pads, modulation, transitions, stream commands, the stage rack. Pure. |
| `host.ts` | The audio-thread side as a plain class (rack, nobon, beat clock, message protocol). |
| `worklet.ts`, `node.ts` | The `kerek-rack` AudioWorklet and the page-side node (loaded with Vite's `?worker&url`). |
| `register.ts` | Registers `fx.rack` with `modules/bus`. |
| `FxDemo.tsx`, `demo.*`, `fx.css` | The bare demo. |
| `NobonLfos.tsx`, `tools/nobon-lfo-check.ts` | nobon's LFO panel (cosoc LFOs on a knob, Send as CV) and its headless check. |
| `testkit.ts` | `effectContract()` and measurements every effect's test uses. |

## Click-free rules

- Every param reaching the DSP is smoothed (one-pole, 20 ms to 99%; delay times and sizes glide like tape).
- Wet/dry and on/off are 30 ms fades; an off slot stops processing once faded (after its tail if fully wet) and resets,
  so it costs nothing and starts clean. A slot on but at mix 0 also costs nothing.
- Reordering or replacing slots crossfades the old chain into the new.
- nobon ticks every 32 samples inside the worklet, so its moves land on the beat and still go through the smoothing.

## nobon

- A **macro** (`MacroDef`) is a list of mappings: slot, param (or `$mix`), from, to, curve. Log params move in their
  control space (cutoff sweeps by octaves). Moves on the same param from several macros add up and clamp.
- A macro's value: a held pad wins, else a running ramp, else the knob plus modulation (loop, bounce, seeded random).
- **Curves:** linear, exp, log, scurve, late (the same maths as `modules/moods`), plus ease-out, step, bell and drawn
  (`{ points }`).
- **Transitions** have the ids, lengths, curves and releases of `modules/moods/moods.json` (riser, washout, tape-stop,
  crush-out, filter-drop, space-out, reverse-swell), plus drop-in. Release: snap on the downbeat, return over a bar, or
  hold.
- **LFOs** (cosoc, `modules/mod`): up to four per knob (`setLfos`, the node's `lfos(id, list)`), each with a clear
  On whose depth fades in and out over 0.4 s; an external CV per knob (`cv(id, v)`, cevec). They move the knob, so a
  held pad, a ramp or a transition still wins. The knob never leaves 0..1. Retrigger LFOs restart on a launch or a hold;
  panic fades them off and keeps them. `values` replies carry `mods` (knob, reach, phases) for maia-ui's ModMeter.
- **Stream commands** `build`, `drop`, `breakdown`, `rewind` launch the transitions moods.json names, on its bar grid
  (`streamCommand`, or `node.command('build')`).
- **Stage:** `stageRack()` and `stageMacros()`: one rack with every slot the built-in macros need (at mix 0), the
  transitions, the four performance macros (filter drop, echo out, washout, crush out) and the mood knobs
  (brightness, space, grit, width) that `modules/moods` drives.
- The tape page loaded and played headless (arp through the tape pair); the pads weren't driven there (the page
  hot-reloaded mid-run) and nothing was heard. CV ports are tested in code, not yet patched in the Playground.
- The full nobon UI waits on the design pass (`design-pass/passes/nobon-layouts`, five layouts, the performance view
  is E). The demo uses maia-ui's Param and the new HoldPad.

## Effects and CPU

Percent of one core for real time at 48 kHz (stereo, 128-sample blocks), measured by each builder with process CPU
time or wall clock on quiet runs; the machine was often heavily loaded by other agents, so treat these as rough upper
bounds. Default / every param at max.

| Family | Effect (type) | CPU default / max |
|---|---|---|
| Tone | filter | 1.0 / 1.9 (on cosoc: 0.65 / 0.69, measured 6 Dec) |
| | eq | 1.3 / 1.4 |
| | compressor | 0.4 / 0.4 |
| | limiter | 0.5 / 0.2 |
| Drive (fuzuf, kuruk) | drive | 1.4 / 2.3 (tape at 4x 2.7) |
| | distort | 0.9–1.4 / 1.7–3.1 (by character) |
| | drivefilter | 1.2–3.6 / 1.3–2.8 (by model; ladder highest) |
| | fold | 0.7 / 4.7 |
| | crush | 0.2 / 0.7 |
| | chipcrush | 0.3 / 0.2 |
| | glitch | 0.3 / 0.2 |
| Modulation | chorus | 0.3 / 0.5 |
| | phaser | 0.9 / 0.9 |
| Delay (nubun, wobow) | delay | 0.3 / 0.3 |
| | bbd | 1.2 / 1.2 |
| | multitap | 0.4 / 0.9 |
| | cloud | 0.7 / 0.7 |
| | reverse | 0.2 / 0.1 |
| Space (nubun) | reverb | 1.3 / 1.2 |
| | room | 0.6 (room) – 1.1 (plate) / 1.5 |
| | placer | 1.4 / 1.4 |
| | space | 0.6 / 0.6 |
| | width | below 0.1 |
| Tape and stretch (yoyoy, dilid) | looper | 1.1 (Tape) / 1.5; Keep pitch 1.8 / 2.1 |
| | stretch | WSOLA 0.6 / 1.0, Granular 0.6 / 0.8, Smear 5.0 / 5.8 |

## Tape and stretch (yoyoy, dilid)

Two effects that work on time. Both keep a 48 s history of the input (8 bars at 40 BPM), so "the last N bars" is
always there; a bar is `4 * 60 / bpm` seconds at the tempo from `setTempo` (the beat phase isn't sent, so press
catch or capture on the bar line). Both buffers are about 18 MB per instance at 48 kHz.

**looper (yoyoy).** `catch` (a rising edge; the host sets it back to 0) takes the last `bars` as the loop and plays
it. The loop's last 10 ms are blended into the audio just before its start, so the loop point is seamless at any
speed in either direction. Tape mode: `speed` (-2..2) x `half` (1x, half, double) x `reverse` sets pitch and time
together, through a 150 ms glide, so a direction flip rewinds through zero. The level follows the head speed below a
quarter of normal (like a tape head), so `stop` (speed glides to 0 over `stopTime` on a raised cosine, and spins back
up on Run) and a still scrub fade out on their own. `keepPitch` reads the loop with dilid's WSOLA reader, so speed
changes time only (a tape stop still sounds like a tape stop). Every pass the head leaves its samples multiplied by
`decay` (1 holds the loop; below 1 it always dies, geometrically: -60 dB after 10 passes at 0.5) and `age` darkens
(one-pole, 16 kHz at age 0 down to about 2 kHz at age 1, per pass) and saturates them (tanh, never louder). `rec`
overdubs at the head; all writes are soft-clipped (never above 2), so overdubbing forever stays bounded. `scrubOn`
makes the head follow `scrub` through a 250 ms glide (decay and overdub pause while scrubbing). `wow`, `flutter`
and `hiss` are tape wobble and noise. Output is `monitor * input + level * loop`: the rack's mix would thin the
input too, so keep the slot at mix 1 (like the phaser, it carries its own dry). Catch, play restarts (Play starts
from the top) and Tape/Keep pitch switches crossfade over 10 ms from what was playing; Stop is a 10 ms fade.
Switching the slot off clears the loop (tail 0). Decay's max stays 1 (a held loop is the point of a looper): the
contract's all-max run passes because `maxed` also sets `stop` to Stop, so the tape is stopped and silent; a
separate test runs everything at max with the tape running and checks it stays bounded.

**stretch (dilid).** Three modes. WSOLA: grains of `grain` ms with sin^2 crossfades; each new grain is nudged within
+-12 ms (at most a quarter grain) to where its waveform best matches what the grain it replaces is about to play
(normalised cross-correlation on a decimated mono sum, coarse then fine). With `transients` on Keep, onsets are
detected as audio arrives (1 ms energy above 8x the 50 ms energy, at most one per 40 ms); grains don't read into an
onset before it is due, and when the time position reaches it a grain starts 3 ms before it with a 2 ms fade while
the others are cut over the same 2 ms, so a hit plays once and sharp. Granular: four Hann grains per grain length
with seeded `scatter`. Smear: random-phase spectral frames (paulstretch's public idea, our own code): windows of
`grain` clamped to 250 ms to about 2.7 s (powers of two), magnitudes kept, a fresh random phase per bin (the same
for left and right), windowed again and overlap-added 8 times; `smear` (8x to 1000x) is the stretch. The FFT for
the next frame is spread over the current hop, so no audio block pays for a whole frame. `speed` (0.05-4) is the
time scale for WSOLA and Granular, `pitch` (+-24 st) is independent of it. Sources: Input stretches the live input
(the read point jumps forward with a grain crossfade when it is 6 s behind; above 1x it jumps back when it catches
up); Held plays the buffer `capture` grabbed (seamless loop like the looper's). `freeze` holds the position; on
Input it also stops writing the history, so the frozen moment stays. `scrubOn` with `position` scrubs the held
buffer with pitch kept. `seed` (added param) makes scatter and smear phases repeatable. Fully wet. Exports
`StretchReader` (WSOLA and granular over any buffer) for the looper.

Presets: `LOOPER_PRESETS` (Clean catch, Worn cassette, Half-speed dub, Backspin, Slow stop, Stretched tape) and
`STRETCH_PRESETS` (Half time, Octave up, Cloud bank, Glacier, Hold that note, Tape scrub), each with a one-line why.

Tests: catch length exact to the sample at 120 and 174 BPM for every bar option, and the loop's content; the loop
point on a 441.3 Hz sine (period doesn't divide the loop) has the same second difference as the sine itself (1.00x);
speed 2 doubles pitch in Tape and keeps it in Keep pitch (2%); reverse correlates above 0.99 with the time-reversed
input; tape stop has no step, reaches silence, falls in pitch, and spins back to the same level and pitch; decay is
geometric per pass to 1% and dies below -60 dB in exactly the expected pass (10 at 0.5, 20 at 0.7); age darkens and
the loop still dies; overdub adds and stays bounded; play and scrub are click-free. Stretch: WSOLA at 0.5x and 2x
keeps a sine within 1%; the position advances at the speed and stepped tones arrive on time; pitch +12 and -12
within 1%; live input at 0.5x stays within 1% and never lags more than 6 s; transients Keep puts 97% of each hit's
energy in its loudest 2 ms against 61% with Keep off; smear 100x of a short tone stays bounded, at the tone's level,
on its pitch, within about 4 dB over 1 s windows (random-phase frames of a pure tone beat, so it isn't flat); smear
keeps the level of noise within 0.3 dB; freeze holds level within 0.1 dB (WSOLA), 0.02 dB (Granular) and a few dB
over 1 s (Smear); scatter is identical for a seed and differs for another; no NaN or DC in any mode or source.

**Playground ports and the tape page.** `createTapeNode(ctx)` (`tape.ts`) is a two-slot rack, yoyoy then dilid
(`TAPE_RACK` in `tapespec.ts`), that is also a Playground `Patchable`: audio `in` and `out`, gates `rec`, `catch`,
`play`, `freeze`, and mods `speed`, `stretch`, `pitch`, `scrub`. Each CV port is an extra worklet input; the worklet
averages it per block and `RackHost.applyCv` moves the DSP only: a gate sets the param to its max above 0.3, a mod is
added to the knob in 0..1 control space, and unplugging (no channel) puts the knob back. Turning a knob while a mod
is plugged keeps knob + CV. Any rack can take CV the same way: `createRackNode(ctx, { rack, cv: CvBinding[] })`.
The standalone page is `tape-demo.html` (3-Osc through tikit's latched arp into the tape pair, maia-ui hold pads for
Catch, Tape stop, Capture and Freeze on keys c, s, h, f, presets for both). MIDI learn for the pads comes later.

## Retro and lofi (yesey)

`retro` (`effects/retro.ts`), public name **yesey** ("yester-"). One chain, six characters on the Character switch,
scaled by Amount (0 is clean, within 0.5 dB at 1 kHz in every mode):

wow and flutter (a modulated delay, 8 ms base) → drive (`tanh(g x) / g`: unity for quiet signals, peaks rounded,
never louder) → 12 dB high-pass and resonant low-pass → a band bump (horn or presence) → mono fold → noise bed.

| Character | Band | Colour |
|---|---|---|
| Radio | 300 Hz to 3.2 kHz | AM static that swells and fades, faint mains hum, tube drive, mono |
| Gramophone | 220 Hz to 4.2 kHz, horn bump at 1.2 kHz | wow at 78/60 Hz, crackle and pops, rumble, mono |
| Announcer | 420 Hz to 3.4 kHz, presence at 2.4 kHz | the newsreel voice-over mic: telephone-tight and pushed |
| Tape | 35 Hz to 6.5 kHz | wow and flutter, saturation, hiss |
| Vinyl | 25 Hz to 13 kHz | the record's floor: crackle, rumble, a breath of hiss |
| Lofi | walks clean → vinyl → tape → the old band | the one-knob macro; Amount is labelled Lofi |

Tone tilts the band, Noise, Wobble and Drive scale the wear (0 to 2x), Mains picks 50 or 60 Hz, Seed makes the noise
repeatable. The noise bed follows the music (5 ms attack, 1.2 s release), so a stopped track goes quiet and the tail
rule holds (tail 2 s). Mode and Amount changes glide the whole profile over 150 ms. Presets (`RETRO_PRESETS`): Lofi late
night, AM radio, 78 rpm, Newsreel announcer, Worn cassette, Vinyl floor. Its pop comes from the descriptors like the
others. `RetroDsp`, `retroProfile` and `lofiProfile` are exported so any engine with a built-in lofi chain uses this
one. Tests (`retro.test.ts`): the contract, clean at 0, the band limits per mode (Radio and Announcer at least 12 dB
down at 80 Hz and 18 dB at 10 kHz), the Lofi walk, the noise bed opening and dying, seeded crackle, wow, click-free mode
and amount changes, every preset bounded. Used by the retro pack (`modules/retro`). Not heard by ear yet.

## Tests

Every effect runs `effectContract`: params in range, bounded and finite with every param at max for 10 s of loud
noise, a tail that dies away (unless it has `freeze`), no DC. Each effect adds its own: delay times to the sample,
RT60 against the setting, limiter ceiling never crossed (144 combinations), compressor static curve, EQ response
within 0.5 dB, crusher level counts and alias frequencies, harmonic signatures per distortion character, aliasing with
and without oversampling, BBD time accuracy and darkening, and a zipper test (a param stepped mid-sine) on each.
nobon: curves, mappings against the real stage, beat-accurate ramps and releases, pads, modulation, stream commands,
and every transition run through the real stage rack (bounded, finite, no clicks). `host.test.ts` checks the worklet
protocol and beat clock; `tape.test.ts` checks the CV ports (bound to real params, DSP moves but the saved knob
doesn't, unplug restores, knob plus CV).

## Provenance

Code by Claude subagents (one per family) and the lead, reviewed by the lead. Local model drafts (Ollama qwen3:8b),
each checked before use:

- Reverb line lengths: drafted, rejected (not coprime, too narrow); replaced by eight primes 1051–2797.
- Delay sync test vectors: table shape kept, every number recomputed.
- BBD: compander timing (10 ms, average rectifier) and clock = N/(2T) vectors kept; ratio, reference level and
  Nyquist values corrected.
- Crusher test vectors: level counts and alias pairs kept; TPDF variance and noise-shaping transfer function corrected.
- Formant table (drive filter): structure kept, frequencies corrected to published male averages.
- Space ITD/ILD constants and the placer's image-source table: mostly rejected; head radius and speed of sound kept;
  the image formula matched and was kept with a fixed 16-image set.
- Tape and stretch (looper, stretch): asked for WSOLA settings and an onset detector. Kept: 50% overlap and a
  search window of the same order (it said +-5 ms; we use up to +-12 ms, at most a quarter grain). Changed: frame
  length (it said 20 ms, which suits speech; music gets 80 ms by default), correlation (it said FFT
  cross-correlation; a decimated time-domain search is cheaper at these sizes and needs no extra buffers) and the
  onset rule (its "short/long energy ratio above 0.8" fires all the time; we use 1 ms against 50 ms at 8x). A second
  prompt for test vectors (loop lengths, passes to -60 dB) timed out in the Ollama queue; those were computed.
- EQ and compressor formulas: the local model timed out (Ollama was saturated); written and checked by measurement.

## Not checked yet

- Nothing has been listened to by ear. The demo was driven headless (audio flows through the worklet, the arp runs,
  nobon launches on the beat), not heard.
- The limiter (1.5–5 ms) and through-zero flanger add latency the rack doesn't report yet (`latency` is 0).
- The tape page loaded and played headless (arp through the tape pair); the pads weren't driven there (the page
  hot-reloaded mid-run) and nothing was heard. CV ports are tested in code, not yet patched in the Playground.
- The full nobon UI is waiting on the pick from the design pass.
