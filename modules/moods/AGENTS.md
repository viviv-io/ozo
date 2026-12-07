# modom: moods and transitions (ozo module `moods`)

Public name **modom** (NAMES.md, Engine names); code name and folder stay `moods`.

**Mission:** revive and reinvigorate your own library: an open-source music program that remixes on the fly and
generates endless playlists from any audio you have the rights to, with every source credited. modom gives that music
its section changes and mood shifts.

## What it is

- `moods.json`: the data. Moods are targets for six macros (brightness, space, grit, width, density, energy; 0..1).
  Transitions are curves over N bars (riser, washout, tape-stop, crush-out, filter-drop, space-out, reverse-swell),
  with a release (snap, return, hold). Also the owner commands (build, drop, breakdown, rewind), the viewer nudges
  (dreamier, darker, grittier, ...) and the Live mood racks. the Live tools' transition script reads the same
  file, so Live and ozo agree.
- `model.ts`: curve shapes, bar alignment (`nextLine`), `planTransition`, `sampleAt`, `commandTransition`, `nudge`,
  `pickTransition` (for section changes and genre switches), `toDials` (Generate's steer.ts dials), `liveKnob`.
- `adapters/fx.ts`: `NobonSink` / `driveNobon(plan, node)` send a plan to nobon (modules/fx/node.ts) on its beat clock;
  the transition knob becomes the plan's transition id; density and energy are left out (nobon has no macro for them).
- `sink.ts`: `MacroSink` (what a plan drives), `RecordingSink` (a stub for tests and hosts without nobon), `drive(plan, sink)`, and `renderKnob`, the audio-rate reading that the tests use to prove there's no zipper
  noise (a straight line per block, jumps slewed over 10 ms).

Runs on: script (no model).

## Commands (from ozo)

- Check: `bun test modules/moods` (curve maths, bar alignment, no zipper noise, nudges, commands)

## Owners and edges

- This folder only. Generate (modules/generate) and the broadcast commands (modules/broadcast) call in; they aren't
  edited from here. Generate wires modom through its own MacroStage (modules/generate/mood).
