# Push 2 support in senes (code name push2)

Ableton Push 2 drives senes (`#/daw`): pads, buttons, encoders, touch strip and LEDs over Web MIDI, the display over
WebUSB. Everything goes through senes's own model (`DawModel`), so the screen and Push always agree. Built on
`@quasar/push-mapper` (viviv-io, `~/singularity/quasar/push-mapper`, bun-linked like maia-ui): its manual map,
decoders, normalized events, LED and palette helpers, display frame encoder, WebUSB adapter and conflict checks. No
second MIDI map lives here.

## The controls

| Push | senes |
|---|---|
| Pads (Session) | 8 tracks × 8 scenes. Clip lit dim in its track colour, bright while playing, red while recording, pulsing (dim to bright, at most 3 Hz) when queued. Empty slot dark; pressing it stops the track |
| Session (or Shift) held + pad | Fires that pad's scene row (the owner's habit from Performance/README.md) |
| Select + pad | Selects the slot without launching |
| Scene column (right) | Launch scenes 1-8 of the window |
| Stop Clip + pad or lower button | Stops that track; Shift + Stop Clip stops all |
| Mute / Solo + pad or lower button | Mute or solo that track |
| Arrows | Move the 8 × 8 window one track or scene (Shift: eight). In Note mode up and down change octave |
| Play | Play or stop (as Space) |
| Record | Record on: launches go into the Arrangement |
| Tap Tempo, tempo encoder | Tempo (Shift: 0.1 BPM steps) |
| Metronome | senes has none yet (the display says so) |
| Mix | The 8 encoders set track levels |
| Device | The 8 encoders set the selected track's sound's parameters, Page left/right for the next 8 (Push's Device page habit) |
| Master encoder | Master level, once senes passes one in (`extras.master`) |
| Row under the display | Selects a track |
| Row above the display | Track on/off (mute); Shift solos |
| Note | The selected track's sound on the pads, in key (fourths: a degree to the right, a fourth up), root pads in the track colour, other pads dim, held notes green. Scale cycles minor, major, dorian, phrygian, harmonic minor, minor pentatonic; Shift + Scale moves the root; Octave up/down |
| Touch strip | Note mode: pitch bend ±2 semitones. Session: the selected track's level |
| Display | Encoder labels and values, each track's playing or queued clip, mute or solo, a level meter, a status line (song, BPM, REC, mode, window), the track names over the buttons that select them |

## Sharing Push with Ableton Live

- Only the **User port** is driven, and only while Push is in User mode (`Push2ModeTracker`: controls arriving on the
  User port, or the Set MIDI Mode reply). The Live port is opened input-only, to see the mode and the User button.
- The server says whether Live is running (`GET /api/push2/live`, process names only). While it is, senes never sends
  a mode change and shows "Ableton Live is using Push 2. Quit Live, or press User on Push" (Live answers the User
  button itself; once Push is in User mode senes takes the controls and Live ignores them).
- With nobody else on it, Connect switches Push to User mode (the documented Set MIDI Mode message), the User button
  toggles it, and Disconnect puts it back in Live mode.
- Only documented, RAM-only SysEx goes out: palette entries, reapply palette, Set MIDI Mode. push-mapper's
  `isSafePush2Sysex` and `WebMidiAdapter.send` refuse anything else (no flash writes, resets or firmware commands).
- The display claim failing (Live holds the USB interface) shows the same plain message; MIDI keeps working.
- Safari and Firefox have no Web MIDI or WebUSB: the panel says so.

## Safety and comfort

- Reduce Motion: no pulsing; queued clips are steady white.
- Pulses use the device's own clock (120 BPM unless clock is sent), and `push2AnimationChannel` never picks one faster
  than 3 Hz (a quarter note, 2 Hz). Nothing blinks.
- The display runs at up to 30 fps and stops while the page is hidden (Push blanks it after two seconds).
- One session per page (`globalThis.__ozoPush2`); with senes's second window, only the window that holds the song
  (link role host) drives Push, and a guest takes over when it becomes the host.

## Files

| File | Job |
|---|---|
| `layout.ts` | Pad to Session cell and back with banking, the in-key note layout and scales |
| `colors.ts` | CSS colours to LED colours, the palette plan (programs entries 1-121, keeps the manual's fixed ones), fallbacks without SysEx |
| `controller.ts` | `Push2Controller`: normalized events to senes commands, the LED picture, encoder labels. Pure |
| `render.ts` | `writeLeds` (palette SysEx first, then only changed LEDs) and `drawDisplay` (the 960 × 160 screen on any 2D context) |
| `session.ts` | `Push2Session`: Web MIDI on both ports, mode and Live checks, LED loop, WebUSB display loop. Injectable for tests |
| `Push2Chip.tsx`, `push2.css` | The chip in senes's top bar (connected, User mode, display on or off) and its panel. maia-ui's `PillButton`, `Badge`, `Dialog` |
| `routes.ts` | `GET /api/push2/live` |

## Checks

`bun test modules/push2` (17 tests, all with fakes: pad map and banking, scene and stop buttons, encoder decoding into
levels and parameters, tempo and tap, the note layout, LED colour choice, palette SysEx, pulse rate and Reduce Motion,
Live detection, and whole sessions over fake ports: Live running, nobody else, no Web MIDI). push-mapper's own tests
cover the manual map, LED bytes, SysEx gate, display frame (header, XOR shaping, line padding) and WebUSB.

## Not checked yet

- No Push 2 was plugged in while this was built: nothing has driven a real device. See "Try it" below.
- Encoder touch notes (0-10) come from the manual's figure; the pad and button numbers are in the manual's text.

## Try it (owner, with Push 2)

1. Plug in Push 2. Quit Ableton Live (or leave it open to see the "Live has it" message).
2. Open ozo in Chrome, `#/daw`, click the **Push 2** chip, then **Connect Push 2**; allow MIDI (with SysEx).
3. Push should switch to User mode: clip pads lit in track colours. Press a pad, a scene button, Play, Record.
4. Turn an encoder (Mix: levels), press Device and turn again (the sound's parameters), Page right.
5. Press Note and play; Scale, Shift + Scale, Octave.
6. Click **Connect Push 2 display**, pick Push 2 in the browser's list. The display should show tracks and encoders.
7. Turn on Reduce Motion (ozo's comfort menu): queued pads go steady white.
8. Disconnect: Push goes back to Live mode.

## Provenance

Code, tests and docs: Claude (Claude Code, claude-opus-5-5), 6 Dec 2026, from Ableton's public Push 2 MIDI and Display
Interface Manual (github.com/Ableton/push-interface). No local or Copilot agents were used (the pieces were small and
tightly coupled). Name: no public palindrome name; it is "Push 2 support in senes".
