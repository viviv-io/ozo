# ozo

Folder `ozo`.

An open-source music program that remixes on the fly and generates endless playlists from any audio you have the rights to.

Revive and reinvigorate your own library. Restore lost gems, recompile your scattered demos, and turn the sounds you already own into new music, endlessly, with every source credited.

## Start

```sh
bun run setup
bun run build      # all three flavours
bun run start      # full, http://127.0.0.1:47137
```

The first run opens Setup: point ozo at a project folder and at the folders you want it to find sounds in. Settings stay on this machine in `~/.config/ozo/settings.json`.

**On your phone:** `../ts-serve.sh` serves every port in `Docs/health.json` on your tailnet (`tailscale serve`, https,
tailnet only, never Funnel); the servers still bind to 127.0.0.1. The dev page (5847) answers the tailnet name, hot
reload included, and the Command center and Health show each server's phone link with Copy and a QR code. Owner-only
dev routes (health, timeline, records, privacy audits, docs counts; scripts runs and captures from the same page)
answer this Mac, or your own Tailscale login through the tailnet, and nobody else; Broadcast and the site PIN stay on
this Mac only. See `modules/tailnet`.

## What's inside

Three verbs on the home screen:

- **Find what's buried:** one library across every pool, pack and folder you point it at, with swappable views (list, grid, by pool, source, rights, tag, key and tempo, date, waveform). Every sound has a credit and a rights status: yours, licensed for use, shareable, or unknown.
- **Bring it back:** resample, smear and meld, recompile and split, through the project's own tools with live steps.
- **Make new music:** a song flow from seeds (generate, critique, refine, with every version one click away), Create, Generate, Keys, a mixer, and Holo, the audio-driven background.

## Flavours

One codebase, three builds. Each build leaves out what it can't use: the code is removed from its bundle at build time, and the server refuses it too.

| Flavour | Build | Run | Includes | Leaves out |
|---|---|---|---|---|
| **full** | `bun run build:full` | `bun run start` | Everything: script tools, local AI (Ollama), free cloud and paid tools, handoffs to OpenCode, Copilot and Claude Code, internet links. With no internet, the badge says "Full · offline", and anything that needs the internet says it's unavailable offline. Everything else keeps working. | Nothing |
| **offline** | `bun run build:offline` | `bun run start:offline` | Library, review, credits and rights, tags, meld, tools up to local AI, the local agent and OpenCode handoff, song flow, mixer, Create, Generate, Keys, Holo, projects, tidy, docs | Free cloud and paid tools, Copilot and Claude Code handoffs, paid batch jobs, links to internet pages |
| **no-agent** | `bun run build:no-agent` | `bun run start:no-agent` | Script tools only, plus everything above that needs no model (library, review, credits, tags, meld, songs, mixer, Create, Generate, Keys, Holo, projects, tidy, docs) | Everything offline leaves out, and also the local agent, the quick ask, the OpenCode handoff, local-model suggestions and mood words (measured tags only) |

`bun run build` makes all three (`dist/full`, `dist/offline`, `dist/no-agent`); the server serves the one matching its `--mode`. Offline and no-agent are enforced, not just hidden:
- the server refuses any request to another machine, and in no-agent also any request to Ollama;
- tools above the mode's ceiling are left out of every list and refused when run;
- the project's tools run with proxy settings that send any outbound HTTP to a closed local port. In no-agent that includes localhost, so a tool's call to Ollama fails and it falls back to measured tags.

Fonts, icons, the Holo shaders and its WASM are all in the build: no CDN and no remote imports.

See `AGENTS.md` for commands and the module map, and `THIRD_PARTY.md` for where borrowed code came from. ozo's own licence is not chosen yet.
