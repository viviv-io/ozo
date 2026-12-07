# Fork of Sterope's flow engine

Copied from Sterope (`src/flow/`, with its tests, `src/audio/features.ts`, `src/audio/types.ts`, `src/color/color.ts` and
`src/test/fakeAudio.ts`) at commit **c73002e** ("dev: simplify Sterope developer setup"), 6 Dec 2026, for ozo's Generate.
Left out: `App.tsx`, `Settings.tsx`, `viz/`, `iris/`. Sterope itself was not changed. Licence: Sterope has no licence file
yet (private, the same owner); see `Docs/generate-plan.md`, "Licences recorded".

## Layout changes

- `src/audio/features.ts`, `types.ts` → `flow/audio/`; `src/color/color.ts` → `flow/audio/color.ts`;
  `src/test/fakeAudio.ts` → `flow/test/`; `docs/example-mix.json` → `flow/fixtures/`. Imports changed to match.

## Code changes (each marked "ozo fork" in the source)

1. **stepMode fix** (`scales.ts`, `harmony.ts`, new `stepmode.test.ts`): a mode off the ladder jumps straight to the
   target instead of returning `undefined`, and `planModulation('fixed')` is capped at one step per rung with a final
   jump. Before, a new mode (harmonic or melodic minor) would hang the scheduler. The same change, for Sterope, is
   `../upstream/stepmode-fix.patch` (applies cleanly to c73002e with `git apply`); it is the owner's to send.
2. **Drum voices** (`engine.ts`): `FlowOptions.voices` (`DrumVoices.trigger`) plays a hit from outside (ozo's sample
   layer) and returns false to let the synth voice play it; a layer that throws falls back to the synth too.
3. **Home tonic** (`engine.ts`): `FlowOptions.tonic` sets the starting key's tonic (B for Generate) instead of A.
4. **Accessors** (`engine.ts`): `analyserNode`, `audioContext`, `isPlaying`, for Holo's signal and the sample layer.
5. **Tilt** (`engine.ts`): `setTilt(tilt, seconds)` steers the mixed params (cutoff, density, lane busyness, space,
   resonance capped at 0.9, bass bite, noise, crackle, pad), glided from where it is; `NEUTRAL_TILT` changes nothing.
   This is how Generate's moods and dials move the music without cuts.
6. **External harmony** (`engine.ts`): `FlowOptions.harmony.chordAt(bar)` gives the chord at each bar line (Generate's
   harmony lane, from theory); while it does, the bass and plucks are voiced from the chord's own tones (root on
   degree 0), the pad voice-leads its pitch classes, and `onChord` reports each change. A lane that throws or returns
   null leaves the engine's own progression.
7. **Fake audio** (`test/fakeAudio.ts`): buffer sources have a `playbackRate` param.
8. **A borrowed context stays open** (`engine.ts`): with `FlowOptions.context` (the host's own AudioContext, as the
   broadcast station passes), `pause()` never suspends it and `dispose()` never closes it; dispose stops this engine's
   noise bed and bass oscillators and disconnects its output chain instead (`borrowed.test.ts`).

Upstream's 66 tests pass unchanged in the fork; the fork adds 3 (`stepmode.test.ts`).
