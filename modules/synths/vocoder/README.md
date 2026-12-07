# robor, the vocoder (code name vocoder)

A channel vocoder: a talker's vowels shape a carrier. By default the talker is **vovov** (modules/vox), singing
your keys inside the vocoder's own worklet, so "vovov's vowels shaping any synth" works with no mic.

Demo: with ozo's dev server running (`bun run dev`), open `/modules/synths/vocoder/demo.html`. Play keys.

## Sources

- **Talker (modulator):** vovov (a choice of ten of its styles; it sings your keys or one held note), the **mic**
  (only after you press **Use mic**; live only, nothing is recorded, saved or sent; **Stop mic** releases the
  device, and choosing another talker stops it too), or a **Pool file** (approved Pool sounds listed by ozo's local
  API, `/api/sounds?sources=pool`, played through `/api/audio`, looping). An AGC brings any talker to one level.
- **Carrier:** built in: saw chord (three detuned saws), pulse chord, noise (whisper), **pipip pulse** (pipip's own
  `ChipCore`, four pulse channels with 4-bit volume steps). Or an engine played inside the vocoder's AudioContext:
  wawaw (3-Osc), tabat (Wavetable), sasas (`carriers.ts`). Any engine with `hostIn(ctx, dest)` can carry; `PolyEngine.hostIn` was
  added to the shared core for this (optional, backward compatible).

## The bands

16, 20, 24 or 32 log-spaced bands between Lowest and Highest. Each band is two cascaded band-passes on the talker,
an envelope follower (attack, release), and two band-passes on the carrier. **Band shift** maps each talker band to
a carrier band a few bands away; **Formant shift** moves the carrier bands in semitones. **Unvoiced noise** adds noise
to the carrier when the talker has more energy above 4.5 kHz than below 1.5 kHz (s, t, f), **Sibilance** lets the
talker's own top end through. **Freeze**: Hold now, or Catch a vowel (freezes once the talker has sounded for 350
ms after the first key, held until the next first key). **Stereo spread** pans alternate bands. DC blocker and a
-1 dBFS ceiling on the output.

Presets (original settings): Init, Robot choir, Talk-bass, Whisper pad, Chip voice (pipip carrier), Frozen vowel
drone.

## Checks (`bun test modules/synths/vocoder`)

Every preset with vovov talking: no NaN, no DC, under -1 dBFS, audible. Silent talker: nothing leaks (under
-90 dB). Formant and band shift move energy up. Freeze holds after the talker stops; Catch a vowel freezes on its
own. An s from the talker brings noise in (6 dB or more). An engine carrier on the input is shaped. All notes off:
levels only fall, then silence. pipip's release steps down to silence.

CPU (offline render of the same core, vovov included, on a loaded machine): about 5 to 11% of one core.

## Not checked yet

- By ear in a browser, the mic path and the Pool file path in a real page (the Browser pane was full).
- Engine carriers (3-Osc, Wavetable, sasas) hosted in a real AudioContext.
- Importing pipip's `processor.js` into this worklet also registers `chip-core` in the vocoder's context; harmless
  unless the pipip player is ever hosted in the same context.

## Who made what

Built 6 Dec 2026 by claude-opus-5-5 (Claude Code). A local draft from qwen3:8b (Ollama) was asked for twice for the
noise and naming parts; both calls came back empty on a loaded machine, so it was written by hand. vovov and pipip
are imported as they are (their files untouched). No samples, no third-party code.
