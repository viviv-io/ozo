# space: width, placement, rooms, 3D and 4D for every engine

Owner, 6 Dec 2026: "can we add more panning and spacial elements to all of the engines", then "like 4d dimensional
audio, maybe an experimental on by default and able to be turned off, but made noticeable".

One portable module. Every engine mounts it with the same call, and no engine carries its own spatial code.

## How it mounts

- `mountSpace(engine, id, { bpm })` (`mount.ts`) runs from the Instruments registry's `getEngine` for every engine.
  - It waits for `engine.ready`.
  - It finds the engine's `Master` by its analyser (`masterOf` in `synths/engine/master.ts`).
  - It puts a `SpaceStage` in the Master's Space slot: voices, then the FX rack (`setInsert`), then Space (`setSpace`),
    then the limiter. The rack and Space never take each other's slot.
- Each engine kind gets this placement:

| Engines | What Space places |
|---|---|
| PolyEngine (wawaw, tabat, ziriz, humuh, gonog, lupul, dusud) | A stereo panner per voice slot (`setVoicePan`). Voices spread by alternate, round-robin or pitch. Notes under E2 stay centred. In 4D each voice swings round with its own phase. |
| tumut | A kit pan map (`setPanMap`), seen from the drummer's stool or from the audience. The kick stays centre. Room mics come from the early reflections. |
| pipip | Tracker channel pans (`setChannelPans`): hard LRRL like an Amiga, half LRRL, or a soft modern spread. |
| vovov | Double-track: a wandering second take in the side signal only, so it cancels cleanly in mono. |
| Everyone | The stage. |

## The stage (`stage.ts`, native nodes, no worklet)

- **Low band:** a Linkwitz-Riley split at `space.monoBass` (120 Hz). Everything below is summed to mono, so it stays
  centred and still.
- **Mid/side width.** Micro-delay (Haas) width and double-track feed the side only, so mono cancels them exactly.
- **Ensemble:** two slow, out-of-step delays.
- **Auto-pan:** synced to tempo.
- **Early reflections:** in 3D/4D their times follow the source's left/right position.
- **Ping-pong delay:** synced to tempo.
- **Room send:** goes to the bus's Reverb return (`bus:reverb`) when the routing flag is on and the engine plays on the
  bus. Otherwise it goes to a local convolver, built only while the send is up.
- **3D:** two HRTF panners (the left and right of the image) placed with the position pad.
- **4D, the experimental mode:**
  - The same panners move along tempo-synced paths: orbit, figure-8, tilted orbit, trade places.
  - Each path is a mix of six phase-locked oscillators (`path.ts`), so nothing runs on the main thread.
  - The distance is fitted onto the same oscillators. It drives a Doppler delay (exaggerated a little) and air damping
    (a low-pass that darkens with distance). Near/far level comes from the panner's distance model.
  - Layers start at different phases, so stacked parts circle and trade places.
  - The low band is untouched.

## Settings

- **The global 4D switch** (`prefs.ts`): on by default.
  - It is remembered per machine in localStorage `ozo.space.4d`.
  - It appears in Setup (`FourDSetupCard`) and in each Space panel.
  - Shortcut: Mod+Alt+4, registered with the app's shortcut registry when it is there.
- **Reduce Motion:** the orbit view stays still. The sound is unchanged.
- **CPU:** HRTF runs only while 3D or 4D is on. The CPU watch (bus `CpuMeter`) swaps HRTF for equal-power panning when
  the audio thread struggles, and the panel says so.

## Checks

- **Bun tests:** `space.test.ts` covers the pan laws, paths, profiles, the switch and the check maths.
- **Browser check:** `spaceCheck(ids)` in `check.ts` renders a test mix through the real stage in an
  OfflineAudioContext, with 4D off and then on. It reports:
  - peak and an RMS-based LUFS estimate, before and after;
  - the mono sum against the stereo;
  - the worst octave band in mono against the dry mono;
  - side energy below 120 Hz.

## Ports

`SpaceStage` is `Patchable` (`synths/wasm-dsp/ports.ts`):
- in and out;
- mod inputs for width, auto-pan, room, x and z.

The Playground can patch it like polop.
