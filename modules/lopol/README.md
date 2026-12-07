# lopol: ozo's performance looper

A pop on the DockDeck (rail chip "lopol", ⌥L, or the command center). Engine name **lopol** (NAMES.md, Engine names).

- **Tracks:** 4 to 8. Each has record, overdub, play, stop, mute, clear, undo and redo (4 deep), half, double, reverse, a level and a send (reverb or delay).
- **Sync:** *First loop* (the first loop sets the length and the tempo) or *Transport* (Live Link when linked, otherwise lopol's own clock at its BPM). Starts and stops land on the beat or bar. A press just after the bar line counts from that bar.
- **Retro:** loops the last 1, 2, 4 or 8 bars, taken from lopol's own 40 s look-back of its input, or from the capture pop's buffer.
- **Input and output:** any bus channel or bus as the input. Tracks are channels `lopol:t1..t8` on group `bus:lopol`. Each track is a Playground node with in, rec, play and out ports.
- **Keys:** ⌥L toggles the pop. These work only while it is open: ⌥R record, ⌥S play/stop, ⌥Z undo, ⌥⇧Z redo, ⌥X clear, ⌥K mute, ⌥V reverse, ⌥- half, ⌥= double, ⌥B retro, ⌥⇧S save, ⌥A play all, ⌥⇧A stop all, ⌥1..8 select. Every control has MIDI learn (right-click).
- **Tapes:** up to 8 on the shelf. Each tape has a character: Clean, Warm 4-track (drive, bbd, filter), Worn porta (drive, bbd, filter) or Digital mini-disc (crush). The character is an insert on `bus:lopol`. Erase moves a tape to Rejected and keeps its audio.
- **Save to Staging:** WAV plus JSON through the capture sinks. The audio is saved dry, without the tape character.
- **Trim:** maia-ui TrimView: crop, rotate to the loop marker, fade.

Files:
- `core.ts`: the engine and its pure time maths (tested in `lopol.test.ts`).
- `worklet.ts` and `node.ts`: the AudioWorklet and its ports.
- `store.ts`: the bus, tapes and saving.
- `tapes.ts`: the formats and the shelf.
- `keys.ts`: the shortcuts.
- `Learn.tsx`: MIDI learn.
- `LopolPanel.tsx`, `TapeArt.tsx` and `LopolDock.tsx`: the view.

Looks: Rings (default), Lanes and Deck. Tape art: Reels (default), Shells and Badges. These come from the design passes `lopol-look` and `lopol-tapes`.
