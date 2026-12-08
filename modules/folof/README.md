# folof (shader system)

folof (says "flow") is ozo's shader system: a noise library, a shader graph that feeds shaders into shaders, one analysis feed from the ozo bus, music events, sacred geometry, and frame-exact offline renders. Page: `#/folof` (behind the Experimental switch). Code name and public name are both folof.

## Pieces

| File | What it is |
|---|---|
| `glsl/noise.ts` | Noise chunks (hash, value, Perlin classic and improved, simplex 2D/3D/4D, Worley, fBm, ridged, domain warp, curl, loop), each with its credit; `noiseGlsl(ids)` pulls in dependencies once. |
| `glsl/common.ts` | The quad vertex shader, shared uniforms, helpers (palettes, `kaleido`, `scanlines`, `specAt`, `waveAt`), and `fragmentFor()`. |
| `nodes.ts`, `sacred.ts` | Node kinds: sources (noise, image, video, camera, screen, canvas, text), effects (displace, grade, mirror, kaleido, tile, scan, blur, blend, feedback), looks (foil, iris, nebula, prism, stars, cells, smoke, ridges, waterfall, vapor), custom shader, output, starfield classic (the sky module from `src/command-station/sky/classic` as a live feed; its own clock, so not frame-exact offline); sacred 2D figures and raymarched 3D solids. |
| `voxel.ts`, `caption.ts` | Chrome voxel garden (`voxel`): an isometric field of chrome blocks with vines, a beat-pulsed grid, note blooms, a drifting camera, a seed, four palettes, a see-through ground and three quality steps; and the caption layer (`caption` plus a text feed with font `caption`: title, big line, sub line, `{date}` and `{time}`, a progress bar). |
| `overlay.ts`, `folof-overlay.html` | The stream overlay: one preset full window on a see-through ground (`?preset=voxel-overlay&strength=0.7&words=…&opaque=1`), following the Live link's tempo and level. |
| `pop.ts`, `FolofPop.tsx` | The folof look pop: any preset in a 3:4 window, with Look and Strength. |
| `graph.ts` | The graph: nodes, edges, loop refusal with plain reasons, render order. |
| `signals.ts`, `feed.ts` | Analysis (RMS, low/mid/high, 32-band spectrum, onset, kick, beat phase, centroid, waveform), mappings (source, amount, smoothing, curve, range), the flash guard. |
| `events.ts` | Music events (note, parameter lock, motion lane, punch, section, tempo); `followSequencer()` and `followMotionBus()`. |
| `runner.ts`, `player.ts` | WebGL2 multipass runner (ping-pong targets per node) and a comfort-aware player loop. |
| `ports.ts` | Playground ports: `video` in and out, `mod` inputs; `folofPatchable()` makes a player a Playground node. |
| `presets.ts` | 15 core presets (starfield-classic among them) and 8 sacred ones; `DEFAULT_PRESET` is prism-breathe. |
| `FolofPage.tsx`, `FolofLayer.tsx` | The page (presets, noise gallery, graph, dock panels) and a drop-in background layer for other surfaces. |
| `snapshots.ts`, `media.ts`, `demo.ts` | Snapshots with morph, media feeds (camera and screen start only from a click), the demo loop and its silent signal source. |
| `render/` | Offline renders (Spotify Canvas, video, square, vertical); see its README. |

## Shaders, not engines

An engine makes sound, or it is a whole instrument with its own page. A visual is a **shader**: a node in this graph, named in plain words (Foil smear, Chrome voxel garden). It gets a page background, the pop, the overlay, the renders and a Playground node from folof, so new visuals are built here (Parcel `shaders-vs-engines`).

## The node contract

A node shader defines `vec4 node(vec2 uv, vec2 p)`. Each param becomes `uniform float p_<id>`. Shared uniforms: `uIn0..3` (inputs), `uPrev` (its own last frame), `uSpec` (32×1), `uWave` (256×1), `uRms uLow uMid uHigh uOnset uKick uBeat uBar uCentroid uNote uPitch uVel uMotion uPunch uSection uStrength uReduce uLoop`, plus `uTime` and `uRes`.

## Comfort

Performance mode drops to 8 fps at half resolution. Otherwise the player steps its render size down by a fifth when frames run slower than 55 fps for most of a second (to a floor of 0.2), steps back up after 8 s with room, and holds once a step up runs slow again; the page shows a badge while it is stepped down. Reduce Motion slows time to a quarter, slows the signals and halves strength. No-flashing halves hits. The flash guard keeps every hit to at most 3 rises a second with a 50 ms attack, and a punch stutter is capped at 3 Hz. Every preset has a strength control.

## Events and the motion bus

`followMotionBus()` subscribes to welew's motion bus (`modules/kepek/motion.ts`, BroadcastChannel `ozo-motion`): scene, colour, shape and intensity steps; punup's punches (`kind: 'punch'`, `move`, `rate`; repeat, triplet and gate stutter the picture); and nobon's or punup's transition position (`kind: 'transition'`, read as motion intensity).

## Using it elsewhere

`<FolofLayer preset="prism-breathe" strength={0.7} />` draws a preset behind anything; it renders nothing unless the Experimental switch is on. Holo's Background tab uses it. The fm stage and stream cards are not wired yet.

## The shell and the control channel

Shell presets (`voxel-shell`, "Hacker shell") carry a director (`director.ts`). It types its own seeded script and runs lines typed by hand. The script is frame-exact for offline renders. The language lives in `commands.ts`: `help`, `preset <id>`, `palette`, `finish`, `morph --shape blocks|hex|pillars|spheres`, `grid`, `vines`, `camera`, `pump`, `hue`, `seed`, `strength`, `sudo rave [s]`, `exit`, `auto on|off`, `shell open|close` and `set <param> <value>`. Nothing typed runs outside the picture.

- **On the page:** the Shell panel holds a maia-ui `CommandLine`, the shell's log, and buttons to fold the terminal, turn the script on or off, and choose between running a line here only or sending it to every following player.
- **From anywhere on this machine:** `POST /api/folof/command {"line": "palette rose", "from": "chat"}` sends a line, up to 200 characters, from loopback pages only. Every player that follows `GET /api/folof/stream` (server-sent events) runs it. The folof page always follows. The stream overlay follows only with `&control=1`, so a stream changes only on purpose. `GET /api/folof/recent` lists the last 50 lines. For example, from a chat session:

  ```bash
  curl -s localhost:47137/api/folof/command -H 'content-type: application/json' -d '{"line":"sudo rave 12","from":"chat"}'
  ```

- **Meld, not cut:** `preset <id>` dissolves the old picture into the new one over 2.5 s (`setGraph(g, meld)` in the runner). A shell preset keeps the running shell's history. Two lines in one frame both land: a new morph keeps the targets of one still running, and list params (shape, palette, finish) snap instead of passing through the options in between.
- **Reduce Motion:** a rave is held and the script stops typing. Typed lines still run.

## Drift: the looks evolve on their own

A drift moves through a weighted set of presets without anyone steering. The Drift panel (or `drift voxel-shell=3 prism-drift=1` in the shell, or a remote line) sets which looks and how much of each.

- **Holds:** each look holds for `hold` seconds, give or take `vary`, then melds (`meld` seconds) into another, picked by weight and never the same one twice in a row.
- **Wander:** inside a look, `wander` slowly moves the shader's own params (density, height, hue, grid spread, vines), so a long hold never sits still.
- **Follow:** with `follow` on, a `section` event from the music (the generator posts one when it moves to a new part or genre) moves the drift on early, once `min` seconds have passed.
- **On the stream:** the overlay takes `&drift=voxel-shell:3,prism-drift:1&hold=90&meld=4&wander=0.5`, and with `&control=1` the shell's drift lines change it live.
- **Reduce Motion:** the look holds and the wander stops.
- **Density on its own:** `density 0.5` sets the field's density.

## On the broadcast station

A stream can show a folof preset as its picture (`station.ts`, loaded by the broadcast engine only when asked):

- **Asking for it:**
  - `#/broadcast?folof=voxel-shell` on the main station;
  - `"folof": "voxel-shell"` on a stream in `~/.config/ozo/virtual.json`;
  - the folof picker on a stream's card on the Streams page (`#/command/streams`), which applies while the stream runs.
- **Drawing:** the layer draws into the 1920×1080 output canvas in the station's own frame, so the capture never stops. An opaque preset replaces Holo (Holo stops drawing, and the on-screen look credit becomes the folof preset, which is ours). A see-through preset (one with a node at Ground = See-through, such as `voxel-overlay`) lies over Holo, and Holo's look credit stays.
- **Meld, never cut:** turning the layer on or off fades it over 2.5 s. `preset <id>` melds between presets, from any source: the shell, a curl, the starfield dashboard or the Streams picker.
- **Steering:** the layer follows the control channel unless the stream sets `"folofControl": false` (`&control=0`). A curl to `/api/folof/command` reaches it on the next frame.
- **Drift:** the same as the overlay's (`steerPlayer` in `remote.ts` runs it for both).
  - On the page, use the overlay's URL options: `&drift=voxel-shell:3,voxel-ecto-bloom:2,prism-drift:1&hold=90&meld=4&wander=0.5`, plus `vary`, `min` and `follow`.
  - On a stream, `"drift"` is one line: `"voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4"`. The Streams card has a folof drift field; Apply changes it live, and an empty field turns it off.
  - A drift alone starts folof on its first look.
  - `drift …` lines from the channel (`drift hold 120`, `drift add star-drift 2`, `drift off`) change it live.
  - Reports say whether it runs.
- **Silent:** the layer adds no sound. It reads the station's own mix for its audio reaction.
- **Reduce Motion:** the station's page follows the OS setting like every folof player: still frame, script held.
- **Reports:** the page reports `folof` (preset, how far faded in, see-through). The picture check reads the folof layer while it covers the frame.

## Making a series shader (learned from Chrome voxel garden)

1. **One node, plain name.** It defines `vec4 node(vec2 uv, vec2 p)` and registers with `registerNodes()`. Shape, palette and finish are list params, so the shell can switch them by name.
2. **Music in params, not code.** Give it a pump amount with a "by" list (spectrum, beat wave, kick) and a height. Use `max(p_pump, p_rave)` so one rave param can drive every reaction.
3. **A `rave` param, 0 to 1.** It sweeps hue, sways the camera, speeds up drift and brightens the glow. Sweeps only, never flashes.
4. **A `ground` param (Floor / See-through)** gives the stream overlay alpha with no special case.
5. **Reduce Motion gives a still frame** (`uReduce`). Quality steps (`VOXEL_STEPS`) plus the player's `QualityGovernor` keep 60 fps on an iPad mini.
6. **Presets:** a solo look, a shell look (field, then a terminal text feed, then `crt`, then `window`), and an overlay look.
7. **Shell words:** add the shader's list params to `commands.ts` LISTS and the director's library, so `morph --shape` and the like work for it.
8. **Tests:** the shader compiles (no missing forward declarations), every param is in range, presets parse, and the director stays frame-exact.
