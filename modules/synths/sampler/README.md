# lupul, the sampler (code name sampler)

Plays the project's approved Pool sounds across the keyboard. Demo, with ozo's dev server running:
`/modules/synths/sampler/demo.html` (http://127.0.0.1:5847/modules/synths/sampler/demo.html).

## What it does

- **Pool browser:** search by id, name and tags; filter by type and by tag or mood chips (moods are the tags in the
  tag map's Mood family); audition. Only approved Pool items (vt ids) are listed. **Include staged (not approved)**
  is off by default; when on, waiting staged items are listed too, each marked with its stg id. Rejected items never.
- **Modes:** Keys (tracked from each zone's root, gated, optional loop), One-shot (plays at the root to the end, key-up
  ignored), Slices (a loop cut at its transients, one slice per key from First key, C1 by default).
- **Roots:** the catalog's note when it names one (C2), else a clear detected pitch (a simple YIN), else the catalog
  key's tonic in octave 3, else C3. Set any root by hand in the zone table.
- **Zones:** Add to keys spreads every sound by its root (each zone reaches halfway to its neighbours); edit low, high
  and root per zone; **Make velocity pair** puts a soft and a hard sound on the same keys, split at a velocity.
- **Region and loop:** start, end, loop start and end, loop crossfade (equal power, up to 500 ms), reverse.
- **Shaping:** amp ADSR and a low-pass with its own ADSR (`engine/adsr.ts`, click-free release), glide, velocity
  amount, pitch ±24 st and fine.
- **Pitch by resampling:** each voice is an AudioWorklet (`processor.js`) reading 4-point cubic (Hermite)
  interpolation from mip levels (`dsp.ts buildMips`: Blackman windowed-sinc low-pass, then halve). Pitching up blends
  the two levels around the step, so nothing aliases at +24 st. A file at another sample rate plays in tune.
- **Kits:** JSON with sound ids, roots, slice points, zones and the param values. Never audio. Saved to
  `<project>/Staging/ozo/sampler/kits/<name>.json` (or `$OZO_SAMPLER_DIR/kits`). `kit.ts validateKit` refuses any other
  field, any id that isn't a vt or stg id, and anything that isn't a number where a number belongs.
- **Credits:** every sound that starts (a note or an audition) is counted by id; the page sends the counts every 5 s
  to `<project>/Staging/ozo/sampler/plays.csv` (`at, id, path, count, kit`). `Staging/credits.py` and provenance can
  credit from the path or id.

## How audio is served

Through ozo's server on 127.0.0.1 only (`server/routes.ts`, the one file here that depends on ozo):

- `GET /api/sampler/sounds[?staged=1]`: the list (from the project plugin's `pool` and `staging` sources).
- `GET /api/sampler/audio?id=<id>`: the file, found by id in the catalog, never by a path from the page. Ids not in
  the list get 404; stg ids also need `staged=1`. Range requests work (ozo's `serveFile`).
- `GET|POST /api/sampler/kits`, `GET /api/sampler/kits/<name>`, `POST /api/sampler/plays`. Writes refuse any
  Origin that isn't loopback.

Audio is fetched, decoded and played in the page. Nothing is copied, bundled or built into any dist: the demo is not a
Vite build input, and the engine holds only what the page decoded. Third-party sounds listed in
`Docs/never-distribute.txt` stay where they are.

## Files

| File | What |
|---|---|
| `dsp.ts` | Rates, mip levels, zones, note names, pitch detection, slicing. Pure, tested. |
| `processor.js` (+ `.d.ts`) | The worklet and `SamplerCore` (the reader, loop crossfade, edge fades), also run in tests. |
| `engine.ts` | `SamplerEngine` (a `PolyEngine`): samples, zones, `plan()` per key, voices, glide, audition, `onPlay`. |
| `params.ts` | The param schema and six presets (Init, Held Pad, Dark Hit, Glide Bass, Chop Pads, Backwards). |
| `kit.ts` | The pool list filter (`listable`), search, the kit format and its validation. |
| `SamplerPanel.tsx`, `demo.*`, `sampler.css` | The demo page: Pool browser, waveform with region, loop and slice marks, zones, kits. maia-ui controls only. |
| `server/routes.ts` | The routes above. |
| `sampler.test.ts` | Zone mapping, velocity pairs, loop crossfade continuity (and that a bare loop does click), pitch-ratio accuracy at 0, ±7, ±12, +19 and ±24 st and across sample rates (under half a cent), mip anti-aliasing, root detection, slice detection on a synthetic loop, approved-only listing, kit validation. |

## Provenance

Written by Claude Code (Claude Opus 5.5) on 6 Dec 2026. A local model (Ollama qwen3:8b) was asked for a first draft of
the note-name and key parsers (`noteFromName`, `tonicFromKey`); Ollama was busy with other agents and the draft had not
come back when the code was written, so those two are Claude's, checked by the tests. No other model output is in here.
