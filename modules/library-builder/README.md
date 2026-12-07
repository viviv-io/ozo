# library-builder: bilib

**bilib** (public name; "build lib") builds a starter library from nothing: pick genres, a key and scale, a tempo
range and a size, and ozo renders a pack of original sounds with its own engines. Built 6 Dec 2026. Lives on the
Library page (**Build a library**; an empty library opens it by itself).

## What it makes

Per genre (counts by size small / medium / large in `plan.ts` `SIZES`):

| Category | Engine | Notes |
|---|---|---|
| Drum one-shots | tumut, the genre's kit | each voice; later ones nudged from the kit |
| Drum loops | tumut, the kit's own patterns | bar-exact at a tempo in your range; `.mid` on channel 10 |
| Bass, lead one-shots | wawaw, tabat, ziriz, humuh, gonog, wubuw, polop, rinir, pipip | root note in name, tags and sidecar |
| Chord stabs | the genre's pad engine, ziriz, polop, wubuw | chords stacked in your scale |
| Melodic loops | bass engines (seeded 16th lines), lead engines (tikit's arp order) | i-VI-iv-v, one chord a bar |
| Textures and beds | sasas beds, humuh, gonog, rinir, polop | faded in and out |
| FX | risers, impacts and downlifters through kerek's stage rack with nobon's riser, washout and filter-drop | |
| Vocal chops | vovov styles matched to the genre | pattern chops at tempo, or one-shots |

Each item: a 24-bit WAV, a `.mid` where notes were played, and a JSON sidecar (`types.ts` `Sidecar`: engine, preset,
seed, key, tempo, genre, tags, loudness, measurements, provenance with the full spec). Same spec, same WAV: the render
seeds `Math.random` in the context's worklet scope and on the page, and notes land on exact frames
(`render.ts`); finishing is pure (`post.ts`). Checked in the browser on 6 Dec 2026: two renders of the same spec gave
the same SHA-256 for tumut, pipip, vovov, ziriz, tabat, humuh, wubuw and sasas; wawaw (native oscillators and
biquads) differs by at most 7e-7 (about -123 dBFS, a few 24-bit steps), so its WAVs are the same sound but not
always the same bytes.

**Never in a pack:** lupul and dusud (they play other sounds), robor (no offline path yet), polop's six-op FM banks
(DX7-derived) and Speech model (TI words) until the owner rules on their rights (`EXCLUDED_POLOP_MODELS`), vovov's
robot styles. Exports refuse any path matching `Docs/never-distribute.txt`.

## Pieces

| File | What |
|---|---|
| `plan.ts` | Options to specs, seeded: genres from the fm genre matrix, roles to engines and presets, scales, bass lines, arps, drum hits, `variations()` ("more like this"). Pure. |
| `render.ts` | Browser: one spec in an OfflineAudioContext (engines through `hostIn`, tumut's worklet direct, vovov and pipip through Generate's timed hosts). |
| `post.ts` | Pure: one-shots trimmed, loops folded bar-exact, beds faded, nobon FX, normalise, WAV, `.mid`, sidecar, SHA-256. |
| `worker.ts` | Runs `post.ts` off the page. |
| `measure.ts` | Pure: BS.1770 loudness, spectral centroid, YIN pitch, onsets, crest; tags and sort order from them. |
| `pack.ts` | Pure: pack layout (category folders, Kits, README, LICENCE, manifest), kits, never-distribute globs, stored zip. |
| `names.ts` | Optional names from qwen3:8b: prompt and a strict check (2 to 4 words, no brands, no repeats). |
| `builder.ts` | Browser: batches with progress and cancel, IndexedDB (`ozo-bilib`), captures in, exports, Staging, drag out. |
| `StarterLibrary.tsx`, `builder.css` | The wizard and the list; maia-ui controls only. |
| `routes.ts`, `server.ts` | `POST /api/library-builder/stage` and `GET .../never` (dev server), `POST .../names` (AI flavours). This Mac only. |

## Hooks

- **Captures flow in:** Bring in captures reads the Captures folder (`root:captures`) and Staging rows tagged
  capture, decodes, measures and tags them with their sidecar's engine, preset, key and tempo.
- **Drag out:** `application/x-ozo-sound` (JSON: name, blob URL, `.mid` URL, category, engine, preset, root note,
  tempo, key, tags) plus `DownloadURL` (Finder or a DAW gets the WAV). Pages read it with `readDrag()`. Keys, lupul,
  the Playground and Generate don't take the drop yet (their owners' call).
- **Staging (dev):** Send to Staging runs `stage.py add` per item: kind sound, origin bilib, family the batch, why
  "starter library <genre>". The `.mid` and `.json` go beside it. Never the Pool.
- **Names:** the host is read at request time from `$OZO_NAMER_OLLAMA` or `namerOllama` in the settings file; there is
  no fallback to this machine. Output is checked before it is used.

## Tests

`builder.test.ts`: plan determinism by seed, ids, bar-exact loops, keys; no third-party engines, presets that exist,
polop's excluded models, never-distribute; loudness, pitch, centroid, onsets, tags and sort; loop folding, the nobon
riser, build hashes; pack layout and zip read back by `unzip`; the model-name check. Real engine renders are checked
in the browser (same seed, same hash), kept to a few items because the Mac is busy.
