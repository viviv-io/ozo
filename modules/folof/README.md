# folof (shader system)

folof (says "flow") is ozo's shader system: a noise library, a shader graph that feeds shaders into shaders, one analysis feed from the ozo bus, music events, sacred geometry, and frame-exact offline renders. Page: `#/folof` (behind the Experimental switch). Code name and public name are both folof.

## Pieces

| File | What it is |
|---|---|
| `glsl/noise.ts` | Noise chunks (hash, value, Perlin classic and improved, simplex 2D/3D/4D, Worley, fBm, ridged, domain warp, curl, loop), each with its credit; `noiseGlsl(ids)` pulls in dependencies once. |
| `glsl/common.ts` | The quad vertex shader, shared uniforms, helpers (palettes, `kaleido`, `scanlines`, `specAt`, `waveAt`), and `fragmentFor()`. |
| `nodes.ts`, `sacred.ts` | Node kinds: sources (noise, image, video, camera, screen, canvas, text), effects (displace, grade, kaleido, scan, blur, blend, feedback), looks (foil, iris, nebula, prism, stars, cells, smoke, ridges, waterfall, vapor), custom shader, output, starfield classic (the sky module from `src/command-station/sky/classic` as a live feed; its own clock, so not frame-exact offline); sacred 2D figures and raymarched 3D solids. |
| `voxel.ts`, `caption.ts` | Chrome voxels (`voxel`): an isometric field of chrome blocks with vines, a beat-pulsed grid, note blooms, a drifting camera, a seed, four palettes, a see-through ground and three quality steps; and the caption layer (`caption` plus a text feed with font `caption`: title, big line, sub line, `{date}` and `{time}`, a progress bar). |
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

An engine makes sound, or it is a whole instrument with its own page. A visual is a **shader**: a node in this graph, named in plain words (Foil smear, Chrome voxels). It gets a page background, the pop, the overlay, the renders and a Playground node from folof, so new visuals are built here (Parcel `shaders-vs-engines`).

## The node contract

A node shader defines `vec4 node(vec2 uv, vec2 p)`. Each param becomes `uniform float p_<id>`. Shared uniforms: `uIn0..3` (inputs), `uPrev` (its own last frame), `uSpec` (32×1), `uWave` (256×1), `uRms uLow uMid uHigh uOnset uKick uBeat uBar uCentroid uNote uPitch uVel uMotion uPunch uSection uStrength uReduce uLoop`, plus `uTime` and `uRes`.

## Comfort

Performance mode drops to 8 fps at half resolution. Otherwise the player steps its render size down by a fifth when frames run slower than 55 fps for most of a second (to a floor of 0.2), steps back up after 8 s with room, and holds once a step up runs slow again; the page shows a badge while it is stepped down. Reduce Motion slows time to a quarter, slows the signals and halves strength. No-flashing halves hits. The flash guard keeps every hit to at most 3 rises a second with a 50 ms attack, and a punch stutter is capped at 3 Hz. Every preset has a strength control.

## Events and the motion bus

`followMotionBus()` subscribes to welew's motion bus (`modules/kepek/motion.ts`, BroadcastChannel `ozo-motion`): scene, colour, shape and intensity steps; punup's punches (`kind: 'punch'`, `move`, `rate`; repeat, triplet and gate stutter the picture); and nobon's or punup's transition position (`kind: 'transition'`, read as motion intensity).

## Using it elsewhere

`<FolofLayer preset="prism-breathe" strength={0.7} />` draws a preset behind anything; it renders nothing unless the Experimental switch is on. Holo's Background tab uses it. The fm stage and stream cards are not wired yet.
