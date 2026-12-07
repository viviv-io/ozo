# Iris, vendored (a frozen copy)

This folder is a frozen copy of the Iris engine from **iris-lab** (`~/singularity/quasar/iris-lab`, the public viviv-io
repo), folder `src/iris`, at commit **3350adf** (`3350adf001c207a37f13720869342c99ba1b4f52`, "chore: ignore .env
files"). It was copied on 6 Dec 2026, the same way maia-iris-cockpit keeps its frozen copy in `app/iris/snapshot`.
`../states/iris-eye.json` is that repo's `src/states/iris-eye.json` at the same commit.

It is not a fork. Everything here is the upstream file unchanged, except these marked edits (search for
"starfield change to the snapshot"):

- `visualizer/renderer.ts`: three optional settings, `maxFps` (a frame-rate cap; starfield uses 30), `maxScale` (a
  render-scale cap; phones get less) and `paused` (hold the frame and stop asking for animation frames), plus
  `settle(frames)`, which runs a number of steps at once to develop a still frame under Reduce Motion.

To update: copy `src/iris` from a newer iris-lab commit over this folder, re-apply the marked edits, and change the
commit above. Run `bun test src/command-station/sky` afterwards.
