# Instruments

ozo's Instruments page (route `#/instruments`, the Make group, every flavour): a gallery of every playable engine and a
player for one (`#/instruments/<id>`). Keys (`#/keys`) plays the same engines through its Sound picker.

## Adding an engine

One entry in `registry.ts` (`INSTRUMENTS`): id, public name (its palindrome from `~/singularity/viviv/NAMES.md`), a plain
subtitle, one line on the kind of synthesis, an about line, three to five featured presets (the engine's own preset
names; the first is the default), a short original phrase for the Play preview, the starting octave and `load` (a
dynamic import). The engine must meet `SynthEngine` (`modules/synths/engine/types.ts`); `pitchBend(semitones)` is
optional. An engine-specific panel (a pad, a tune list, a spectrum) is a `panel` id plus a case in `InstrumentsPage.tsx`;
`hide` keeps params out of the generic controls when the panel draws them. The test checks every featured preset exists.

## Files

| File | Job |
|---|---|
| `registry.ts` | the list, `getEngine` (one cached instance per engine on `globalThis`, so gallery, player and Keys share it) |
| `host.ts` | the player's note router: one engine or a layer of two, sustain, the pitch wheel, equal-power balance. Switching engines releases the old engine's notes and carries held keys to the new one |
| `route.ts` | Keys' router into an engine: held keys, chords and the Progressions player's scheduled notes, counted per note |
| `phrase.ts` | the Play preview; stop releases through the engine's own envelope |
| `midi.ts` | the shared MIDI parser plus the pitch wheel (±2 semitones) |
| `prefs.ts` | what this machine remembers (`localStorage` `ozo:instruments:v1`): last engine, preset and octave per engine, layer, balance, volume, sustain |
| `Scope.tsx`, `levels.ts` | the live scope (still under Reduce Motion) and the level meter's numbers |
| `InstrumentsPage.tsx`, `instruments.css` | the page; every control is maia-ui's (LevelMeter was added there for this page); the keyboard is the Keys piano, drawn dark here |

pipip plays from the keys through `modules/synths/chip-keys` (its tracker plays songs; chip-keys drives the same
`chip-core` worklet with one tick of channel states 60 times a second). Its tune panel uses the tracker's player.

## Checks

`bun test modules/instruments` (registry, switching with and without the pedal, layers and balance, the wheel, MIDI
mapping, phrases, saved settings, Keys' route, pipip on the keys). Nothing plays until a click or key; audio starts on
that first gesture.

## Who made what

Built 6 Dec 2026 by claude-opus-5-5 (Claude Code). Registry entries for ziriz, humuh and tumut were written by the
agents who built those engines and added here. No samples, no third-party code.

tumut (the `drums` entry) has its own page, `/tumut` (`modules/tumut`): four views over one kit and pattern. It stays selectable here as before.
