# Generate (ozo module)

Endless music from your own library, credited as it plays, with Holo as the visualiser. Plan: `Docs/generate-plan.md`.
Owner of this folder: the Generate builder (see `Docs/agents.json`).

**Mission:** revive and reinvigorate your own library: an open-source music program that remixes on the fly and
generates endless playlists from any audio you have the rights to, with every source credited.

## Commands (from ozo)

- Index (offline, script, no model): `/opt/homebrew/bin/python3.11 ../../Staging/gen_index.py` → `Staging/generate-index.json`
- Check: `bun run check` (types and tests; `bun test modules/generate` for this module alone, about 5 s, including six
  simulated hours)
- Demo alone: `bun run dev`, then http://127.0.0.1:5847/modules/generate/demo.html ; in the shell: `#/generate`

## Pieces

| File | Job |
|---|---|
| `flow/` | Fork of Sterope's engine at c73002e (see `flow/FORK.md`) |
| `anchors.ts` | Halftime 145 and Jungle 170, B minor, low resonance |
| `genindex.ts` | Index row types and the rights gate (`canPlay`) |
| `keys.ts` | Stay in key: drums exempt, tonal sounds fit or transpose (±5) or are left out; low confidence left out |
| `samples.ts` | Sample layer: buffer store (capped), seeded picks, a slow-changing kit, synth fallback, harsh-highs guard |
| `harmonyLane.ts` | Chords from theory, steered; the engine plays them, the log keeps them |
| `steer.ts` | Moods and dials → engine tilt, energy point, sample lean; `SETTINGS` with `runs_on` |
| `generator.ts` | The engine, layer, credits, play log and Holo signal in one object; no AudioContext before `play()` |
| `session.ts` | Keeps one generator alive across re-renders and hot reloads, so code edits do not cut the music |
| `log.ts`, `routes.ts` | Play log (`Staging/Generate/sessions/<id>.jsonl`) and the routes (`/api/generate/index`, `/api/generate/log`) |
| `signal.ts` | The generator's analyser as Holo's `HoloSignal` |
| `GenerateView.tsx`, `GeneratePage.tsx`, `demo.*` | The page in the shell (shell Holo via `setHoloSignal`) and the isolated demo (own Holo) |
| `voices/` | Our engines in Generate's parts (bass, pad, lead, vocal chops, chip): 3-Osc, Wavetable, vovov, pipip. `voiceMap.json` is the per-genre map (data); `host.ts` plays them on Generate's clock with bar-line crossfades; `caps.ts` studio/stream caps; `sing.ts` cleans words; `api.ts` the station API (`stationApi(gen)`); `VoicesPanel.tsx` the panel; `measure.ts`/`bench.ts` CPU. Built-in stays the default until the A/B listen |

Everything here runs on plain scripts (`runs_on: script`); no model at play time.

## The harmony lane (`harmonyLane.ts`, from theory)

Real chords: `plan()` from `theory` (imported as source) gives a key, a progression and its timeline; the engine
plays them through `FlowOptions.harmony`. The steering picks them: tension and brightness choose the scale on B
(Phrygian when tense and dark, harmonic minor when tense, melodic minor when bright and relaxed, natural minor otherwise),
the mood word and the leading groove (halftime or jungle) choose the progression, tense and busy gives a chord a bar.
A new plan every 32 bars; a steering move lands at the next 4-bar line. The bass sits on the roots, the pad voice-leads,
tonal samples are pitched to the chord that sounds (`chordKey` + `keys.ts`). The play log keeps each `plan` (with
theory's reasons) and each `chord` change at its bar. Next: theory's `parts.melody` and `parts.bass` as note lanes, and
tonal sample voices once the index has some.
