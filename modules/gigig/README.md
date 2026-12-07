# gigig (`modules/gigig`): the chord watch pop

Play your MIDI keyboard and gigig names what you hold, big: "Dm", "C/E", "Bm7♭5", "Csus4", "Cadd9", a single note,
or two notes and their interval ("D + A · perfect fifth"). Under it: the notes, a line on what it is ("minor triad,
first inversion"), other likely names, a small keyboard lighting the held keys with the key's notes tinted, and a
trail of your last chords. Above it: a running guess of the key you're in ("You're in D minor", with a three-step
meter: a guess, likely, clear), and the engine's key when a page or ozo fm declares one ("pipip: A minor · you
match"; "same notes, other tonic"; "one note apart"; "a different key"). Name: auto-picked 7 Dec 2026 (NAMES.md): a
gig, jamming along with the engine.

- **Opens by itself** when a MIDI controller is plugged in while MIDI is on (`autoOpen.ts`, through the hub's
  `onConnect`: once per plug-in, never for what was already there when MIDI opened, never Push, only inputs the MIDI
  setting hears). Off with "Open chord watch when a controller connects" in the MIDI settings (on by default;
  `openSetting.ts`, `ozo.gigig.autoOpen`). Opening never moves focus, and gigig takes no computer keys. Also from
  fetef ("Open the gigig · chord watch pop") and the pops deck.
- **Why its own pop, not a kekek mode:** kekek is for playing (computer keys, a sound, fm's scale); gigig only
  listens to your controller and reads it back, silent, and opens on its own. The two can be open together.
- `watch.ts` (pure, tested): `nameHeld` (the theory package's nameChord, words for the shapes, inversions as slash
  chords, spelled in the key's sharps or flats), `KeyWatch` (the key from the last ~14 s: each note weighs by how long
  it was held, up to 3 s, and how hard; once let go it halves every 5 s; major and natural minor only, through the
  theory package's detectKey), `compareKeys`.
- `engineKey.ts`: pages declare their key (`engineKeys.declare('pipip', 'pipip', 'A minor')`, null to take it back);
  ozo fm and the radio come through kekek's `nowKey`. `pipipKey.ts`: pipip declares the song's `key`, or a guess from
  its pitched notes ("pipip, by its notes").
- Chords are read against the engine's key when one plays, else your own once it is "likely".
- `Gigig.tsx`: the panel; maia-ui's `ChordReadout`, `KeyConfidence` and `ScaleKeys`. `cloud.ts`: its Playground
  ports (the node itself is not built yet). Tests: `bun test modules/gigig` (and the hub's `onConnect` in
  `modules/keys/midi.test.ts`).

## Who made what

Built 7 Dec 2026 by Claude Code (claude-opus-5-5). maia-ui's ChordReadout and KeyConfidence were made for it. Reused
as they are: the theory package (nameChord, detectKey, spelling), the global MIDI hub, kekek's nowKey, ScaleKeys.
