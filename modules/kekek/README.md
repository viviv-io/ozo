# kekek (`modules/kekek`): the jam keyboard pop

A small keyboard to jam over ozo fm. It lights the keys you play (Web MIDI, the computer keys, touch), marks the scale
fm is playing now on the keys, plays wawaw quietly through its own balab master, and names what you hold ("Am7, in
key", "E, partly outside"). Name: the owner's pick, 7 Dec 2026 (NAMES.md; its pair ke is shared with kerek).

- **Where:** a pop in ozo and the shared studio (pops deck, fetef "Open the kekek pop", the rail chip), and on the
  ozo fm page (the Jam keys button beside Now playing; hidden on the lite tier).
- `nowKey.ts`: the key now, as a typed source. fm's page and the studio radio publish fm's key name ("B harmonic
  minor"); with nothing playing it falls back to your own pick (saved on the device). `jamHost` shares the host's
  AudioContext so the keys play in the same context as the music.
- `chordRead.ts`: names the held notes with the theory package (`theory` nameChord) and says whether they fit
  the key. `jamSound.ts`: wawaw (three-osc) hosted into balab (-16 LUFS, true-peak limiter, phone speaker stage), 35%
  volume by default.
- `Kekek.tsx`: the panel. Keys are maia-ui's `ScaleKeys`; every other control is maia-ui too. Computer keys: A to '
  from C, W E T Y U O P the black keys, Z and X the octave; while on, they take the page's single-letter keys.
- **Looks:** A Glow (default), B Ledger, C Halo, from the `kekek-look` design pass; picked in the pop under "Key, keys
  and look" until the owner picks.
- `FmJam.tsx`: fm's own small dock deck with only kekek. `cloud.ts`: its Playground ports (the node itself is not
  built yet).
- The radio is `modules/radio` (one radio per page, through `ozo-fm/embed.ts`; play, pause, station, volume).
- **Jam on air** (8 Dec 2026): on the Streams cockpit (`#/command/streams` and its Pop out) kekek gets an On air switch
  (off each time, lit red when on), Panic, Snap to key (on), Quantize (off, 1/16, 1/8 on the stream's bar grid) and a
  velocity curve. `airTx.ts` (cockpit) batches notes per frame, in order, to `POST /api/streams/<id>/jam` (this Mac
  only) → the stream manager (`station-virtual/core/jam.ts` checks it: notes only) → the stream page's socket →
  `airRx.ts` (timing at a fixed lookahead, snap, quantize, 8-voice cap, release on panic, disarm or a silent cockpit) →
  wawaw on the `kekek` mixer strip before the limiter (`src/pages/broadcast/jam.ts`). The keys overlay is the Control
  spotlight (`src/pages/broadcast/controlSpot.ts`), off by default (cockpit Jam section; the Overlays tab can hide it
  per stream). `autoOpen.ts` opens kekek when a controller is plugged in while the cockpit is open.
- Starfield: WKWebView has no Web MIDI (`navigator.requestMIDIAccess` is undefined), so MIDI works in Chrome or Brave
  until Starfield bridges CoreMIDI to the page.
- Tests: `bun test modules/kekek`.

## Who made what

Built 7 Dec 2026 by Claude Code (claude-opus-5-5). The first draft of maia-ui's `docs/scale-keys.md` came from
qwen3:8b on Nova (Ollama) and was edited by Claude Code. Copilot was not used: its CLI showed no model that was
clearly outside premium requests. Reused as they are: wawaw's engine, balab, ozo fm's embed engine and genres, the
Keys page's MIDI hook and computer-key map, the theory package.
