# senes (code name daw): Session and Arrangement

ozo's focused clip-launch view, route `#/daw` (Make group). One song, two views of it:

- **Session**: tracks across, scenes down. Press a clip to launch it, a scene to launch its row, the square under a
  track (or an empty slot on a playing track) to stop it, Stop all to stop everything. Launches land on the next
  quantise boundary (Launch: 2 bars, 1 bar, 1/2, 1/4 or None). Queued slots breathe until then (a still dashed ring
  under Reduce Motion).
- **Arrangement**: the same tracks on a timeline. Loop brace (drag on the ruler; Alt-click clears; the Loop pill turns
  it on and off), playhead, zoom, click the ruler to move the start, drag, resize, duplicate (⌘D) and delete clips.
- **Record**: while it's on, every Session launch is written into the Arrangement where it played, and replaces what was
  under it on that track when it ends. Arm buttons appear on the track headers while recording (all armed by default).
  A launched clip takes its track off the Arrangement; **Back to arrangement** puts every track back on the next boundary.
- Full screen over the shell (a portal to `<body>`, under the pops). **Escape** leaves, **Space** plays or stops.
  Leaving stops the song, unless another senes window is open (then that window plays on).
- **Split** (`\\` or the Split segment): Session and Arrangement together on the same song and transport, stacked or
  side by side (Alt+\\), swapped (Shift+\\), with a draggable divider (maia-ui `SplitPane`; arrow keys move it,
  double-click centres it). F6 moves keyboard focus between the panes. The layout is remembered per window kind
  (`ozo.daw.layout`, `ozo.daw.layout.window`).
- **Detail** (Alt+D, or double-click an arrangement clip): the selected track's device (its engine, a preset menu,
  volume) and the selected clip in maia-ui's **PianoRoll**: click to select, drag to move or resize, double-click to
  add; Draw (B) to draw and click-remove; every note a button (arrows, Shift, Alt for velocity, Delete); a velocity
  lane; the song's key tinted; the playhead where the clip plays. Edits sync to a second window.
- **New window**: opens senes in a second window (`#/daw?pane=arrangement`). Both stay in step over BroadcastChannel:
  transport, launches, mute/solo/arm, volume, presets, loop and clip edits, selection. One window plays (the host);
  the other shows a mirror and sends every press to it. Closing either never stops the song in the other: the host
  hands its state over and the other window carries on playing. Escape closes a second window.

## Keys

One keymap, `keys.ts`, on ozo's shortcut registry (scope `page:/daw`): the cheat sheet (? or the Cheat sheet chip)
lists them, fetef finds them, and Keyboard shortcuts rebinds them (saved per browser). Titles show each chord.

| Keys | Does |
|---|---|
| Space | Play or stop (when no control has focus) |
| Tab | Session or Arrangement; in a split, the other pane (when no control has focus, so Tab still walks controls) |
| F9 | Record launches into the arrangement |
| ⌘D (⇧⌘D) | Duplicate the selected arrangement clip, or the selected slot's clip into the next empty slot |
| ⌘E | Split the selected arrangement clip at the playhead |
| ⌘J | Consolidate: the clip and the clips it touches become one new clip, notes written out |
| 0 | Turn the selected arrangement clip off or on; in the Session, stop the selected track |
| ⌘L (⇧⌘L) | Loop brace round the selected clip, loop on |
| ⌘R or F2 | Rename the selected clip (a dialog) |
| ⌘U | Quantise the selected clip's notes to sixteenths |
| B | Draw mode (the clip view) |
| Q / W | Zoom out / in |
| \\, Shift+\\, Alt+\\, F6, Alt+D | Split, swap, turn, next pane, detail |
| Escape | Leave (a second window closes) |

ozo's own keys stay free: ⌘K fetef, ⌘⇧. HUD, ⌥L lopol, H pops, ? cheat sheet. Where a browser keeps a chord (⌘D,
⌘L, ⌘R), the second chord always works. The edits themselves are pure functions in `edits.ts`.

## The song it opens with: Static Bloom

Written 6 Dec 2026 after the owner asked for a better default song, "more g jones like": that world's sound in our own
notes (nothing copied from any track). B harmonic minor, the project's home key, Bm G Em F# two bars each; 145 BPM
felt in half time. Six scenes coloured by the Structure Legend: Intro, Build, Drop, Half time, Drop 2, Outro; the
arrangement runs Intro 8, Build 8, Drop 16, Half time 16, Build 8, Drop 2 16, Outro 8 (80 bars, about 2:12).

| Track | Engine and preset | What it does |
|---|---|---|
| Drums | tumut, Deep Halftime | Half time: kick 1, snare 3; late ghost snares, 16th hats, 32nd stutters, a fill every 4 bars, bar 3 drops a beat. Builds roll from quarters to 32nds |
| Sub | wubuw, Wobble Wub | The sub with its own LFO wobble; octave growls in the gaps, pitch ramps into each chord |
| Growl | ziriz, Iron Bass | Drop stabs that answer the sub: dives down, climbs up in triplet 32nds |
| Haze | polop, Choir Pad | Wide chords; colour notes in the half time (9ths, a maj7, the b9 over F#) |
| Twinkle | dusud, Shimmer, tuned: grains 45 ms, density 60, ±24 st by octaves and fifths, full random pan, 35% reversed, 5 ms attack, 3.2 s tail; reads wawaw's glass pad on C3 | The feature (the owner likes twinkly grains): scattered glints, swelling denser through builds, a reverse sparkle into every drop, a field of glass in the half time |
| Glass | rinir, Glass Mallets | tikit's up-down arp over the chords |
| Static | sasas, Static storm | Hiss bed, and reverse swells that stop dead on the drop |

Every build clip goes silent for the last half beat, so each drop lands out of nothing. The direction came from the
G Jones sound profile Parcel (gjones-sound-profile) and the project's own songs in that vein (Hold the Static, Bloom,
Test Songflow 01). The song's own tweaks to a preset live on the track (`params`); dusud's grain source is `feed`.

## Files

| File | Job |
|---|---|
| `song.ts` | The song model (tracks, scenes, slots, clips, arrangement, loop), `loopNotes`, `arrangementNotes`, `nextBoundary`, the section colours (`SECTION_COLORS`, from Structure Legend.md), and the demo song **Static Bloom** (below). **Low tide**, the first demo, stays as the tests' fixture |
| `transport.ts` | `DawTransport`: tikit's `InternalClock` and lookahead `Scheduler` (modules/sequencer), one Source per track that plays its segment timeline (a session clip looping from its launch, silence, or the arrangement through the loop brace), launches, scenes, stops, mute and solo, record into the arrangement |
| `audio.ts` | `dawRig`: each track plays its Instruments engine through `getEngine` (the shared instance, on the bus as `inst:<id>` with the bus flag on, with space and its FX rack), note times mapped onto each engine's own AudioContext; registers the transport as punup's clock |
| `DawPage.tsx`, `daw.css` | The page. Every control is maia-ui's: `SessionGrid`, `ClipSlot`, `TrackHeader` (added to maia-ui for this), `ClipLanes` with `laneHead`, `rulerMarks`, `PlayButton`, `PillButton`, `Segmented`, `Select`, `NumberField`, `Slider` |
| `sync.ts` | A generic host/guest link between windows (`openLink`, `memoryHub` for tests). No React, no ozo imports, so a stand-alone senes can take it as it is |
| `link.ts` | senes over the link: `DawState`, the command whitelist, `DawMirror` (a guest's model, moving the playhead on by the wall clock), `createDawLink`, and `dawLink()` for other modules (Push 2) to ask whether this window plays |
| `layout.ts` | Split and detail layout state (`layoutReducer`, `parseLayout`) |
| `keys.ts`, `edits.ts` | The keymap (every senes key, for the registry) and the edits the keys run (duplicate, split, consolidate, deactivate, loop, rename, quantise) |
| `looks.ts` | The three looks from the design pass `senes-look` (Glass default, Console, Ecto). The Look menu stays off (`LOOK_MENU`) until the owner picks |

## What it reuses

tikit's clock, scheduler and arp order (modules/sequencer); the Instruments registry and its engines (tumut drums,
wubuw bass, tabat chords, wawaw arp) with their presets, space and FX rack inserts; the bus (each engine's `inst:<id>`
channel, so the Mixer, master stage and Console see it when the bus flag is on); punup follows this transport
(`punup.setTransport('daw', …)`); the lopol, punup and kerek FX pops open from the bar (the pops registry and the dock).

## Seams (left for the agents who own them)

- lopol's transport mode reads Live link or its own clock only. A hook like punup's `setTransport` in lopol's store
  would let it follow senes; until then set lopol to its own clock at the same BPM.
- nobon, cosoc (LFO) and cevec (CV) are being built: a per-track modulation lane would take cosoc sources here.
- The fx pops for every effect are being built: the FX pop menu lists whatever the pops registry holds.
- Track volume is the engine's own volume; with the bus flag on, Mixer faders on `inst:<id>` work too.

## Not done yet

- Audio clips (only note clips); editing notes inside a clip (opens the engine on Instruments instead); saving songs;
  importing a song from Create, pipip or MIDI files; following the playhead while scrolling; capture's own CaptureBar
  here (capture it on the bus from the Mixer); two tracks on one engine share that engine (one instance per engine).
- A window that takes the song over in the background may need a Play press if the browser blocks its audio without
  a gesture. A hidden host tab can be timer-throttled.
- Static Bloom: dusud's frozen Stutter preset is silent on a fed source, so the twinkle layer uses Shimmer tuned
  short; the glitch stutters live in the drums, sub and growl. No per-clip preset or param changes yet (kerek and
  rezer moves per section would need automation lanes).
- Heard only through measured levels in a headless browser (every engine sounded); not yet listened to.

## Checks

`bun test modules/daw` (33 tests. `keys.test.ts`: the keymap against ozo's keys and the browser's, scope and focus rules, rebinding, and every edit. `link.test.ts`: two windows on one channel (in-memory and a real BroadcastChannel), handover when the host closes, a host race, a guest's commands on the host, the whitelist, the mirror's playhead, and the layout state and keys. `daw.test.ts`: loop maths, launches on the bar, scenes, stop all with no hanging notes, quantise
None, mute and solo, arrangement with the loop brace, back to arrangement, recording with overwrite and a recorded
arrangement playing back the same notes). maia-ui's `tests/session.test.tsx` and `tests/split-pane.test.tsx` cover the grid and the divider. Two windows were
checked in headless Brave: a scene pressed in the second window played in the first (levels measured), mute and
selection showed in both, and closing the first left the second playing the same clips.

## Provenance

Code, tests, README and both demo songs' notes (Low tide; Static Bloom, every part written as code in `song.ts`:
drums, sub, growl, haze, twinkle, glass and static by Claude; the arp order by tikit's `arpOrder`; the sounds are
ozo's own engine presets named above): Claude (Claude Code, claude-opus-5-5), 6 Dec 2026. Nobody has listened to
Static Bloom yet; it was checked by tests (key, ranges, density, gaps) and by measured levels in a headless browser. No samples, no
third-party code. Name: **senes** ("scenes"), auto-picked and checked 6 Dec 2026 (~/singularity/viviv/NAMES.md).
