# mod: cosoc (the LFO engine) and cevec (the CV engine)

Public names: **cosoc** is ozo's one shared LFO engine, **cevec** the CV engine, the modular foundation the Playground
(nodedon) and a later hardware CV output sit on. Code names stay `lfo` and `cv`. Both are plain TypeScript with no
Web Audio in their cores, so the same code runs in AudioWorklets, inside kerek's effects, in nobon's ticks and in
`bun test`. Runs on: script (no model).

## Pieces

| File | What |
|---|---|
| `lfo.ts` | cosoc: shapes, tempo divisions, `lfoSpec` (every field clamped), `LfoVoice` (one running LFO: phase, cycles, age), `Lfo` (global or per-voice, retrigger), `shapeTable` for drawing. |
| `cv.ts` | cevec: the port model (`CvPort`, `canPatch`, conversions to the Playground's `PortSpec`), attenuverters, `modulate` and `audioSpan` (the safety maths), `Fade`, the `PatchBay`, and volts for hardware. |
| `sources.ts` | Sources for cables: a cosoc LFO, welew's motion bus, a nobon knob (CV out), an ADSR envelope, a constant. |
| `fx.ts` | `EffectLfo`: the adapter that moves an effect's built-in LFO onto cosoc. The filter is on it. |
| `host.ts`, `worklet.ts`, `node.ts` | The audio-rate side: `cosoc-lfo`, a bank of LFOs as one AudioWorkletNode (output i is LFO i, sample-accurate, a gate input each to retrigger), `toParam` for safe cables into any AudioParam, and `cvOutNode` (a control value as an audio-rate cable). Playground ports `lfoN` and `retrigN`. |
| `mod.test.ts` | Timing, shapes, depth and polarity, fades, limits, patching, sources, the bank host, the filter and nobon's LFOs. |

## cosoc: one LFO

- **Shapes:** sine, triangle, saw up, saw down, square (pulse width 2 to 98%), sample and hold, smooth random (seeded,
  so a reset replays the same line, and joined up across cycles), drawn (points, looped) and steps.
- **Rate:** Hz (0.001 to 2000, so it can run at audio rate), or synced to the tempo: 1/64 to 8 bars, each straight,
  dotted and triplet. A synced, free-running LFO locks to the bar grid at every beat; a retrigger one restarts from its
  start phase on each trigger (a note, a pad, a launch).
- **Output:** the shape (-1..1), unipolar or bipolar, times depth (0..1) times the fade-in (a smoothstep over `fade`
  seconds after a trigger or switch-on), plus offset, clamped to -1..1.
- **Global or per voice:** one shared phase, or one per note (`noteOn(v)`, `voiceEnd(v)`).
- **Sample-accurate:** the worklet renders every sample; a gate cable retriggers on the sample it rises. Measured
  (bun, 48 kHz, 128-sample blocks, mixed shapes): 64 LFOs for one second of audio in about 49 ms, so about 0.08% of one
  core per LFO; the machine was busy with other agents, so treat it as an upper bound.

## cevec: the port model

| Kind | Value | Volts (hardware) |
|---|---|---|
| cv | -1..1 (bipolar) or 0..1 (unipolar); 1 moves a target its full range | ±5 V |
| gate | 0 or 1; above 0.3 is high | 0 / 5 V |
| trigger | a gate read for its rising edge (2 ms when we make one) | 0 / 5 V |
| pitch | octaves, 1V/oct: 1.0 = one octave up, 0 = the base note | 1 V per octave |
| audio | -1..1 | as is |

Each port is control rate (read per tick) or audio rate (sample-accurate Web Audio). These are the Playground's own
signals: `fromPortSpec` reads any engine's `PortSpec` (pitch, gate, mod, audio) as a cevec port and `toPortSpec`
goes back, so polop, rinir, punup's gates, yoyoy and dilid's CV, and every effect pop's `mod:<param>` input are
already cevec ports. `canPatch` refuses with a plain reason (an input as a source, CV into an audio input, audio into
a control-rate input, pitch into a gate).

**Cables:** source, target, attenuverter (amount -1..1, so it scales and inverts), offset, polarity (as is, folded to
bipolar or to unipolar), on. Cables into one target add up.

**Safety, always:**
- A target's min and max are hard. `modulate` clamps; `audioSpan` cuts an audio-rate cable's gain so `base + gain * x`
  stays inside for every value the source can give.
- A `level` target (a gain, a send, a mix) is never pushed above its own knob: modulation only takes it down.
- Log targets (cutoff, rate) move by octaves.
- Connecting a cable or switching it on fades its amount in (0.3 s by default); off or disconnecting fades it out and
  gives the knob back. Nothing jumps.

**Hardware later:** a DC-coupled output is one more target: `toVolts(kind, v)`, then `dcSample(volts, fullScale)`
(clamped, so a patch can never ask the interface for more than it can give). Put the sample on an AudioWorklet output
routed to the interface's DC-coupled channel.

## nobon's LFOs

nobon's knobs (fx/macro.ts) take up to four cosoc LFOs each (`setLfos`, the node's `lfos(id, list)`) and an external
CV (`cv(id, v)`). Switching an LFO on fades its depth in over 0.4 s (and its own fade-in on top), off fades it out; the
knob never leaves 0..1. Retrigger LFOs restart on a launch or a pad hold. Panic and Back to dry fade them off and keep
their settings. The host's `values` reply carries `mods` (the knob, the band the LFOs reach, each phase) for maia-ui's
ModMeter and LfoScope. nobon's own value goes out as CV through `nobonSource` (control rate) or `cvOutNode` (audio
rate). The kerek page (`/modules/fx/demo.html`, `#/fx`) has the panel (fx/NobonLfos.tsx); `bun
modules/fx/tools/nobon-lfo-check.ts` checks it headless.

punup runs the same `Nobon`, so its knobs can take LFOs too; its panel doesn't show them yet, and it must set
`nobon.bpm` from its transport before LFOs in Hz run at the right speed there.

## Moving an effect's LFO onto cosoc

1. Make an `EffectLfo(sampleRate, shapes)`, with `shapes` mapping the effect's shape options to cosoc shapes.
2. In `setParam`: rate to `setRate`, sync option to `setSyncIndex`, shape option to `setShapeIndex`; in `setTempo`,
   `setTempo`; in `reset`, `reset()`.
3. In `process`, replace the phase accumulator with `lfo.next()` (bipolar -1..1). Keep the effect's own smoothing.
4. Run the effect's tests (sync, click-free) and note the CPU.

Done: filter. Still on their own LFOs: chorus, phaser, bbd (wobow), cloud, reverb and room (their wander).
