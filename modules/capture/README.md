# capture

Look-back capture for ozo, like a DAW's Capture MIDI but for sound and video too. Built 6 Dec 2026.

## Core (`core/`, no app imports, no React)

A building block that could stand alone:

- `CaptureSession`: `setSources([audioNode, ...])` taps any AudioNode with an AudioWorklet ring (`tap-processor.js`,
  stereo float, memory only); `setSeconds(n)` (0 = off, clears); `logMidi(bytes)` / `logNote(on, note, vel, ch)`
  stamp MIDI on the first source's render clock; `capture(meta)` returns files: the WAV trimmed of silence (-60 dBFS,
  50 ms pre-roll, 150 ms tail), peak normalised to -1 dBFS, 24-bit stereo; the `.mid` of what played inside it
  (held notes and pedal carried in, 960 PPQ at the tempo if known); a JSON sidecar. Audio off: the last MIDI take
  alone (back to a 10 s gap).
- `VideoRing`: a MediaRecorder over any MediaStream, WebM chunks in memory, cut at keyframe clusters (`WebmScanner`)
  so a capture plays on its own; N seconds and a byte cap (200 MB). `canvasStream(canvas, audioNode)` builds one.
- Sinks: `downloadSink()`, `httpSink(url, label)`. Write your own: `{ id, label, save(result) }`.

## ozo side

Every ozo tool that makes sound or pictures keeps a look-back buffer, **only if permitted**: one switch, "Allow
capture on this device" (Setup's Capture card, or on any tool's bar), and then each tool's own switch. Both are off by
default. While any buffer listens, a corner chip says so ("Capture listening: N tools, X MB in memory"). Nothing
leaves the device. Under a hidden tab the buffer stops and clears unless the person picked "Keep listening".

- **One-line mount:** `<CaptureMount tool="generate" name="Generate" nodes={() => outputNode} describe={...} />`
  (`Mount.tsx`). Pages with MIDI use `useCapture({ tool, sources, describe })` + `<CaptureBar cap />`. Video:
  `useVideoCapture({ tool, open, source })` + `<VideoCaptureBar cap />` (Holo; the broadcast canvas can mount it too).
  Mixer: `<BusCapture />` taps any channel or bus, master included, through `routing().tap(id, 'post')`.
- **Coverage:** `sources.ts` lists every sound source (mounted, via the player, handed to its owner, planned, silent);
  `coverage.test.ts` fails when a route or demo page that makes sound has no capture.
- **Shift+R** captures in the newest tool with its buffer on (taken in the capture phase, so the update chip's R never
  sees it).
- **Prefs per machine:** `ozo:capture:v2` (allowed, tools, seconds, videoSeconds, midi, whenHidden). MIDI input: the one global
  setting, `modules/keys/midiSettings.ts` (`ozo:midi:global:v1`, migrated from the old per-page `ozo:midi:v1`).
- **Where it goes:** dev server: Save to Staging, `POST /api/capture` (`server.ts`, `--dev` only, loopback only,
  `Staging/stage.py add`). Built ozo: Keep, `POST /api/library/keep` (`keep.ts`, loopback only) into the Library's
  Captures folder (`~/Music/ozo Captures` by default, settings `captures`), named `<tool> <engine> <preset> <key>
  <bpm>bpm <time>`, with the .mid and the sidecar JSON (kind capture, source tool, engine, preset, key, tempo, genre,
  tags) beside it; the Library lists them as kind capture with those tags. Static sites (fm demo, splash): Download
  only, opt-in, with the note in `Allow.tsx`.
- Tests: `capture.test.ts`, `coverage.test.ts`. CPU: the ring writes a minute of 48 kHz stereo in about 15 to 60 ms
  (under 0.1% of a core). Memory: 120 s at 48 kHz stereo float is about 46 MB per tool while on; the bar shows MB.

## The capture pop (6 Dec 2026)

`CaptureDock.tsx`: the look-back buffer as a pop (a maia-ui DockWindow, id `capture`, in the shell's deck,
`modules/dock`). Open it from the rail's Capture chip, "Open the capture pop" in ⌘K or the phone Helpers menu, Pop out on
any capture strip, or Setup's Capture card. It shows the buffer Shift+R uses (the page's newest tool with its buffer on;
`captureHandles` in `useCapture.ts`), or on a page with no sound tool the master bus once the mixer runs (it never
starts audio itself). Inside: a live mini waveform of what Capture will grab (maia-ui BufferWave on the tap's overview:
`PeakColumns` in the worklet, 8 min/max columns a second, `PeakRing` and `session.overview()` / `level()` on the main
thread), a meter, "sound off" when the buffer is off, the length, Keep MIDI and Capture. Folded it is one line: Capture,
the level, the time held. Dock it to any edge or corner, float it, close it (it dissolves); the place is remembered per
page and per machine. Calm under Reduce Motion, Calm visuals and Performance mode. Memory only, as before.
