# ozo: notes for agents

ozo is a local music program: a Bun server (127.0.0.1, port in `brand.json`) and a React UI built with Vite. Name, tagline and mission live only in `brand.json`. The project's root `../../AGENTS.md` holds the house rules. Read it first.

## Baton first

Before starting work here, check baton (`viviv-io/baton`), the agents' job queue, for a job, brief or hand-off about
the task: its issues (`gh issue list --repo viviv-io/baton --state all --search "<words>"`) and its `briefs/` and
`handoffs/` folders. If there is one, work from its brief and newest hand-off, under baton's `AGENTS.md`. If there
isn't and the work is more than a quick fix, say so. When you stop, leave a hand-off in baton's format.

## Commands

| Step | Command |
|---|---|
| Set up | `bun run setup` (installs packages; `maia-ui`, `holo-arsenal`, `theory` and push-mapper come in by package name through `bun link`: run `bun link` once in each of those repos, they sit beside this one under `open-source/`). The Xcode team id is not in the project: put it in `~/.config/ozo/team-id` (the devhot files and install scripts pass it as `DEVELOPMENT_TEAM`). The music project opens from `OZO_PROJECT`, else `~/viviv/project-repo` when it has `Staging/stage.py`. |
| Check | `bun run check` (TypeScript, then every `*.test.ts`) |
| Build | `bun run build` (all three flavours into `dist/full`, `dist/offline`, `dist/no-agent`), or `bun run build:full`, `build:offline`, `build:no-agent` |
| Run | `bun run start` (full), `start:offline` or `start:no-agent` (the server's `--mode`; `OZO_PORT` picks the port), then open http://127.0.0.1:47137 |
| Dev | `bun run dev` (server with watch and `--dev`, plus Vite on http://127.0.0.1:5847 with hot updates). The dev build adds Progress (`#/progress`) |
| Command center | `bun run command-md` (writes the project's `Docs/command-center.md` from its JSON; a test checks they match), `bun run command-verify` (runs every entry's read-only check from `/`) |
| Holo WASM | `bun run wasm` (rebuilds `public/holo-shards.wasm` from `modules/holo/wasm/shards.ts`) |

## Rules

- ozo names no project and no person. Everything project-specific comes from a **project plugin** (`<project>/Staging/ozo/plugin.ts`, or `plugin` in settings): its catalogs, sound sources, tool cards, scripts, links, and the optional local integrations (a file index, a batch-job runner). The plugin is not part of ozo.
- Settings live in `~/.config/ozo/settings.json` (or `$OZO_SETTINGS`); the old folder and `AVA_*` variables are still read as a fallback (`modules/legacy/`). Never write a machine path into ozo's code.
- Library folders are read-only. ozo never moves or deletes a library file; changes go through the project's own tools, and anything that changes files asks first in a confirm dialog.
- Agents in order: a plain script, a local model (Ollama), a free cloud model, then a paid service. Handoffs go OpenCode, then Copilot, then Claude Code, then the clipboard.
- Playback is never cut by a code change: the audio bus lives on `globalThis`; `src/main.ts` is the only top-level renderer and `src/shell.tsx` exports only components, so hot updates swap in place. Keep it that way: no import loops (pages read the route list from `src/routeIndex.ts`), no non-component exports in `shell.tsx`.
- Each tool has its own route (`src/routes.tsx`) and, where it makes sense, a demo page (a Vite input in `vite.config.ts`).

## Glossary

- pop / pops = ozo's floating dockable tools (code: DockWindow). Not popups, not the hyperpop or k-pop genres, not Array.pop. Say "Pops" (settings heading), "Open the capture pop", "Hide all pops (H)", "Clean view" (Shift+H); ⌘K entries end in "… pop". Code keeps DockDeck and DockWindow and never uses "pop" as an identifier.
- punup (code: `modules/mess`) = the mess tool, a pop: 16 punch-in moves and nobon's transitions over any bus channel.

## Flavours

- **full:** everything.
- **offline:** no internet, local models allowed.
- **no-agent:** no AI and no internet, scripts only.
- **island** (`bun run build:island`, `check:island`): ozo island, the deserted-island build. The shared studio's pages plus senes and the Retro pack, bundled inside the native app as its own app ("ozo island", `io.viviv.ozo.island`) and served from it, so it needs no network and no Mac. `__OZO_ISLAND__` marks it. Install with `apps/ozo-app/tools/install.sh --island` and `install-ios.sh --island`. See `apps/ozo-app/ISLAND.md` (with the offline audit).
- **fm** (`bun run build:fm`, `check:fm`, `preview:fm`): ozo fm, the public static demo of endless generative music (pipip on top, wubuw acid through the filter meld, Holo behind), from `modules/ozo-fm` with its own Vite config into `dist/fm`. No server, no fetch. It deploys to its own Pages project only with the owner's yes (`modules/ozo-fm/DEPLOY.md`).

README.md has the feature lists. How it's wired:
- `modules/mode` reads `--mode`, holds the runs_on ceiling and the feature manifest (`features.json`), guards fetch, and gives the project's tools their proxy environment.
- `src/flavour.ts` declares the build-time constants `__OZO_FLAVOUR__`, `__OZO_NET__` and `__OZO_AI__`.
- When you add a feature:
  - list it in `features.json` with its runs_on and whether it needs the network;
  - guard its page or panel with `__OZO_AI__` or `__OZO_NET__` directly (so the bundler drops it);
  - guard its routes with `allows()` or `NET` on the server.
- Dev-only features (Progress): `"dev": true` in `features.json`, the page behind `__OZO_DEV__` (true only under `vite` serve), the routes behind `DEV` (the server's `--dev`, which `bun run dev` passes).
- After a build, check that no dist holds an http(s) address outside loopback (W3C namespace names excepted).

## Module map

| Folder | What |
|---|---|
| `server/` | Composes each module's `routes(ctx)`; serves `dist/`. |
| `src/` | Shell, routes, pages, shared UI (`ui/`: palette, context menus, tiers, update chip). |
| `modules/settings`, `modules/plugin` | Settings file and first run; the project plugin loader. |
| `modules/mode` | The flavour: ceiling, feature manifest, outbound guard, tool environment. |
| `modules/library` | Catalogs, folders, the one Sound model, audio and peaks. |
| `modules/audio` | The shared player and its analyser (drives Holo). |
| `modules/holo` | Holo, the WebGL2 background (fork of iris; see `modules/holo/FORK.md`). |
| `src/ui/arsenal.ts`, `src/pages/holo/` | Holo's library (routes #/holo/library, /player, /look/<id>, /background, /credits via the router's `sub`; hover previews never push history): the `holo-arsenal` package imported from `../holo-arsenal/src` (tsconfig `paths` and a Vite alias, not copied). The background runtime (player or one look), favourites under the arsenal's `holo-arsenal:prefs` key, the Library, Player and Credits tabs. One background engine at a time; a fresh canvas each, its context freed on the way out. |
| `modules/palette` | The server's commands (Staging/tools.json and ozo's own tools) that fetef lists; `src/ui/Palette.tsx` keeps the page commands. |
| `modules/runner`, `modules/runs-on` | Tool cards, manifest tools, live runs; the Script / Local AI / Free cloud / Paid tiers. |
| `modules/review`, `credits`, `tags` | Keep/discard queue; credits and rights marks; tags, looks and taste. |
| `modules/songs`, `meld` | Song flow (seeds, critique, refine, versions); smear and meld previews. |
| `modules/agents`, `projects`, `tidy`, `file-index`, `docs` | Local agent and handoffs; projects; reports; the optional file index; the docs viewer. |
| `modules/command` | Command center: the project's cheat sheet (`Docs/command-center.json`, or settings `commandCenter`), its markdown twin, Needs you now, and runs limited to non-owner tools.json tools that don't touch a Live set. Every flavour. |
| `modules/privacy`, `src/pages/command/` | Dev only: Privacy audits (`#/command/privacy`, a card on the Command center) from Umbra's reports in `~/.cache/umbra/audits` (or `$UMBRA_CACHE`), read at request time, GET and loopback only, `audit-*.md|json` names only. `src/pages/command/Root.tsx` is the Command center's route and picks its places. |
| `modules/progress` | Dev only: agents at work (Claude Code transcripts, token counts only), merges, checklist, engines, songs. |
| `modules/livelink` | Live link: a UDP listener on 127.0.0.1 (port `liveLink.port` in settings or `OZO_LIVELINK_PORT`, default 47141) for the ozo Link Max for Live device; `/api/livelink` (snapshot, `stream` events, `notes`, `panic`, `demo`); the page store `liveLink.read()` (beat, phase, bar phase, level, tempo, extrapolated per frame) and the status chip. Every flavour (loopback only). Holo hook-up: `src/ui/holoSignal.ts` (`holoSignalNow`, `LiveSignal`) feeds Live's level and a hit per beat to the Holo engine, and the library also takes Live's tempo and beat as its clock; order is a page's own signal, then Live while linked and playing, then ozo's audio bus. |
| `modules/bus` | The routing core: one shared AudioContext, channels, group/aux/master buses, inserts, pre/post sends, sidechain keys, output devices (`setSinkId`), taps, meters, versioned JSON (`modules/bus/README.md`). Sources mount with `routing().channel(id)`; the Mixer page's Console and Routing tabs edit it. |
| `modules/transport` | The global transport, in the shell corner beside the Full chip and in the Command center header: Stop all fades every sound in the tab out (a gate gain in front of every AudioContext's destination, wrapped before anything makes one: `install.ts`, first import in `src/main.ts`), pauses the radio, media elements and contexts, and remembers what was playing; Start resumes exactly that. Panic (hold, the Panic button, or ⌘. twice) cuts at once, runs the hooks that release voices and forgets. ⌘. toggles; fetef lists both commands. Count and master meter read each context's analyser. Local only: a MediaStreamDestination (the broadcast mix, capture) is a separate path. `core.ts` is the portable tested core. See its README. |
| `modules/broadcast` blend, autopilot | The genre blend (`blend.ts`, `fmGenres.ts`: the station drifts through weighted genres, chat leans it) and the stream autopilot (`autopilot.ts` pure, `pilot.ts` the server's one and its routes): after N quiet minutes it plays the blend, rides folof's drift on the music's energy and lets a pinned look meld on; any touch (folof line, blend, card, Streams set/owner, owner chat, `/api/broadcast/autopilot/touch`) hands it back. Overlays are never rotated (they cut). The card is `src/pages/command/autopilot/AutopilotCard.tsx`. ozo fm stations on the Streams page (`src/pages/command/stations/`): Tune in plays a synced station on the stream (crossfade on a bar line); Auto blend engages the autopilot, which moves to a neighbouring station every N sections (`stationTune.ts`). See modules/broadcast/README.md. |
| `modules/generate`, `create`, `keys` | Owned by their own builders; ozo only routes them. |
| `modules/keys` MIDI | One global MIDI setting per machine (`midiSettings.ts`, `ozo:midi:global:v1`: on, inputs or All, channel omni or 1 to 16, transpose, optional per-synth channel overrides off by default; the old per-page `ozo:midi:v1` migrates). `midiHub.ts` opens Web MIDI once (on `globalThis`) and every synth page plays from it through `useMidiInput(onEvent, onRaw, { scope })` (Instruments and the synth demos through `useMidiChoice`). Never listens to Push 2 ports (modules/push2 owns them). `MidiChip.tsx` (maia-ui MidiStatusChip) sits at the top of every synth page and opens `MidiPreferences.tsx`, made for Preferences' Audio and MIDI slot. Tests: `midi.test.ts`. |
| `modules/shortcuts` | The command and shortcut registry (`registry.ts`, portable): commands by scope (global, `page:<path>`, engine, tracker, playground), keys rebindable per machine with conflict and browser-reserved checks, the one key listener, search for fetef. `ozo.ts` lists ozo's commands, including the keys pages already handle themselves (`external`, listed but never run here). |
| `modules/fetef` | fetef, the power-user search on ⌘K and ⌘⇧Space (overlay, `#/command/fetef` page): every command, page, engine, sound, capture, fm moment and playlist, love, design pass, doc and server, with actions, pins, Recent and macros. `core.ts` is the portable core; the server index is dev only. See its README. |
| `modules/hud` | The performance HUD (⌘⇧. or the rail's Performance chip): audio load and dropouts, frame rate and long tasks, memory, voices per engine, bus LUFS; on the dev server also machine CPU, GPU, memory and streams (`/api/hud/machine`). `stats.ts` is the tested maths. |
| `modules/cheatsheets` | Cheat sheets in a dock (? or ⌘/): one per engine (every param in plain words, range, sweet spot, recipes) and per major page, plus Keyboard shortcuts with rebinding. `sheet.ts` is the portable core; `notes/*.json` are drafted by local qwen3:8b (`tools/draft.ts`) and kept only where every line agrees with the params. |
| `modules/nature`, `modules/synths/nature` | murum, the nature bed, `#/murum`: outdoor beds of water, birds, insects, fire, wind and thunder, all synthesised and seeded, on an XY pad (time of day, closeness) with weather, warmth, six scenes, layer strips and event pads; `onEvent` is its trigger out. Also in Instruments. See `modules/synths/nature/README.md`. |
| `modules/mess` | punup, the mess tool (a pop, DockWindow id `mess`): 16 hold-to-engage punch-in moves on one key row (1 to =, Shift for tape), an XY morph, nobon's transitions with a ride slider, Back to dry (Shift+Backspace), quantised to the transport, MIDI learn, a recorded 8-bar lane, motion events for folof. An insert on any bus channel (master by default). `host.ts` is the tested audio core; `demo.html` has a test loop. See its README. |
| `modules/retro` | The retro pack (`#/retro`): four one-click presets (Newsreel 1938, CRT Arcade, VHS Tape, Lofi Late Night) that set a folof retro look (`modules/folof/retro.ts`: CRT, Newsreel, VHS, Late night, each with Intensity and a still frame under Reduce Motion), yesey (the kerek `retro` effect: radio, gramophone, announcer, tape, vinyl, one-knob Lofi) and synthesised retro sounds (`sounds.ts`, staged by `tools/render-sounds.ts`). See its README. |
| `modules/market` | The plugin marketplace (`#/market`): `manifest.ts` is the plugin manifest (`ozo.plugin/1`: kind, format, version, ports, params, presets, credits, licence, capabilities, a sha-256 content hash) and its validator; `catalog.ts` builds one manifest per engine, kerek effect and pop from the code's own descriptors into `catalog.gen.json` (`bun tools/market.ts`, `--check`; a test fails when it is stale); `search.ts` the search and filters; the page uses maia-ui's TileGrid. Plan: Parcel `plugin-marketplace`. See its README. |
| `modules/sizes` | Build sizes: `tools/build-sizes.ts` records every build's size (web dists, the Mac and iOS apps) into a CSV on this machine (`~/.local/share/ozo/build-sizes.csv` or `$OZO_SIZES_CSV`); `bun run sizes` reports, the Command center's Build sizes card shows it (dev only, `/api/sizes`). Warns at 75 MB, alerts at 95 MB. `CORE-MODE.md` is the design note for the smallest full build. |
| `modules/mod` | cosoc (the LFO engine) and cevec (the CV engine): shared LFOs (every shape, Hz or tempo sync, fade-in, per voice), the port model (CV, gate, trigger, pitch 1V/oct, control or audio rate), patching with attenuverters and safe limits, sources (cosoc, welew's motion bus, nobon, envelopes), a sample-accurate LFO worklet. nobon's knobs take cosoc LFOs; kerek's filter runs on it. See its README. |
| `modules/daw` | senes, the focused Session and Arrangement view (`#/daw`): one song as a clip grid and a timeline, launches on the bar, record into the arrangement, tracks on Instruments engines, tikit's clock and scheduler. See its README. |
| `modules/push2` | Push 2 support in senes: pads, buttons, encoders, touch strip and LEDs over Web MIDI (User port, User mode only), the display over WebUSB, steps aside when Ableton Live has it (`/api/push2/live`). Built on `@quasar/push-mapper` (bun link; tsconfig paths and a Vite alias to its source). The chip sits in senes's top bar. See its README. |
| `modules/controls` | Right-click actions for knobs (reset, copy, paste, randomise, lock, MIDI learn, explain) and engine cards; `knob.ts` is the portable core. |
| `modules/cloudflare` | Dev only: Cloudflare in starfield (`#/command/cloudflare`): Pages projects, deployments, custom domains, viviv.io DNS (read only), Web Analytics, R2 and lifecycle rules through the owner's narrow API token (Keychain `ozo-cloudflare-api` and `ozo-cloudflare-account`, read server side per call, never sent to a page). Four changes, page only, each behind maia-ui's ChangeConfirm: roll back (recorded as a `rollback` event so Sites and `deploy status` stay truthful), attach a domain, delete a preview deployment, Web Analytics auto-install off. Each Pages card starts with its live addresses. Analytics (`analytics.ts`, GraphQL, aggregates only): visits, pages, referrers, countries, devices, browsers, Core Web Vitals per viviv site and the viviv.io zone's traffic over 24 h / 7 d / 30 d, the exact missing token permission per query, and the Command center's Site visits card. `?demo=1` serves recorded answers. See its README. |
| `modules/baton` | Dev only: baton in starfield (`#/command/baton`): the agents' job queue (`viviv-io/baton` issues, hand-off files and comments, briefs) read through the owner's own `gh` login, cached 60 s. Waiting on you first (with the question), a board by state, machines (what each holds, last hand-off, quiet for N hours), hand-offs; filters and search. Two changes, page only, behind maia-ui's ChangeConfirm: re-label (open ↔ waiting-on-owner, → done closes, done → open reopens) and comment (refused if it carries personal data). Waiting issues also feed the sky's attention (`source: baton`), and done hand-offs from the last day (`baton-done`). Agents section: one row per claimed job from the status lines (`status.ts`) and `POST /api/baton/heartbeat` (tailnet or loopback, never Funnel, 300 bytes, rate-limited, in memory only); stale after 2 h. See its README. |
| `modules/station-source` | Dev only: Station source in starfield (`#/command/station-source`): which ozo checkout the station Mac's standby runs, and moving it over ssh (`tools/station-source.sh`): Prepare (clone or update, or bundles sent from this Mac; install, link, build; nothing restarts), Switch (prepares first when needed), Switch back, Restart, each behind maia-ui's ChangeConfirm, refused while live unless confirmed. Settings in `~/.config/ozo/station-source.json`. See its README. |
| `modules/starfield-mcp` | starfield's MCP server (stdio, `bun modules/starfield-mcp/main.ts`, registered for Claude Code at user scope as `starfield`): read tools for servers and ports, attention, waiting-on-you, design passes, sites and deploys, search; one action, `starfield_open` (`open -g starfield://open?page=…`). Every answer says live, partial or missing. Nothing deploys, archives, picks, touches DNS or secrets. See its README. |
