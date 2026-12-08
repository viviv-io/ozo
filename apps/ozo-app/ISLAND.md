# ozo island: the deserted-island build

A completely offline ozo, installed as its own app ("ozo island", bundle id `io.viviv.ozo.island`) next to the
normal ozo on the iPads, the iPhone and the Mac. Everything it plays and shows is inside the app: no network, no
Mac, no tailnet, no pairing. It is a build flag, not a fork: the same Xcode target and the same web code.

## How it's built

| Piece | What |
|---|---|
| Web | `bun run build:island` (`OZO_FLAVOUR=island`): the shared studio's config (`modules/ozo-studio/vite.studio.ts`, variant `island`) into `dist/island`. The studio's pages, plus senes and the Retro pack (`ISLAND_PATHS` in `src/routes.tsx`). `__OZO_ISLAND__` is true, `__OZO_SHARED__` too; no AI, no network flags. No service worker: it writes `island-assets.json` instead. `bun run check:island` checks the dist (no outside address, no audio, only guarded `/api/` names, Umbra). |
| Native | `Island.xcconfig` over the Ozo target, on the command line only: its own bundle id, name (`ozo-island.app`, shown as "ozo island"), icon (`AppIconIsland`) and the `OZO_ISLAND` compile flag. The **Island web** build phase copies `dist/island` into the app as `Resources/island` (it does nothing in the normal build). `Ozo/Island.swift` serves it at `ozo-island://app/` through a `WKURLSchemeHandler`, with the studio's CSP; `Origin.swift` treats that as ozo's only origin. A secure context, so AudioWorklets and WASM run. |
| Install | `tools/install.sh --island` (Mac, `~/Applications/ozo-island.app`) and `tools/install-ios.sh --island` (Antares, Electra, Lyra, Pollux; `--device X` for one). Both rebuild the web part first (`--no-web` skips it) and record the size. |
| Icon | Picked 7 Dec 2026 in the design pass `ozo-island-mark`: **B, Horizon**, the default, and **A, Palm badge**, the choice ("A is a close 2nd"). `tools/island/icons.sh` makes the sets from `tools/island/icon-{b,a}.svg` (C, Sand on sea, stays as a file): `AppIconIsland` (Horizon), `AppIconIslandPalm` (an iOS alternate icon, listed in `Island.xcconfig`), `IslandIconPalm` (the Mac's Dock icon) and the web favicon. The island home page has an **App icon** switch (Horizon, Palm badge), shown only inside the app: it calls the native handler's `appIcon`, so iOS swaps its alternate icon (with the system's notice) and the Mac sets its Dock icon at each launch (Finder keeps Horizon). |
| Offline badge | The island home page loads every file of `island-assets.json` from the app, one by one, and shows maia-ui's "Works offline" badge only when every one answered. It is measured on the device each launch, never assumed. |

Hot reload: the island is a Release build of shipped files, so it has no devhot entry of its own. Its Swift and web
code are the normal app's, which devhot already rebuilds (`ozo-app.devhot`, Vite); rebuild the island with the
install scripts when you want it on the devices.

## What it has, and what it leaves out

On the island: Instruments (every engine but the Pool-only ones), Keys, pipip, tumut, beleb EQ, kerek FX and nobon,
welew, folof shaders and presets, Holo and its whole library (54 looks), senes, the Retro pack, the radio (ozo fm's
generative stations, made on the device), pops, ⌘K search, cheat sheets, captures (saved as downloads).

Left out, with a plain "not on the island" note where you'd look for them: the Library, Pool and Staging, Song flow,
the Mixer, Generate, Create, Smear and meld, Projects, Docs, Setup, the Command center, the Live link, streams and the
station, agents and the tool runner. They work from the Mac's library and server.

## Offline audit: everything that reaches the network, and the island's answer

Audited 7 Dec 2026 across the Mac app, the iPhone and iPad shells, the web builds and the server.

| What reaches out | Where | Used for | On the island |
|---|---|---|---|
| "Waiting for the Mac" | iOS shell (`Origin.swift`, the first-run host screen, `-ozoHost`) | iPhone and iPad load every page from the Mac's dev server (5847) or offline build (47138) over the tailnet | Gone: the pages ship inside the app (`ozo-island://app/`); no host screen, no tailnet |
| Mac loopback servers | Mac shell (`Origin.swift`, `DevServer.ensure`) | Debug starts `bun run dev`; Release needs the offline build on 47138 | Gone: no server is started or needed |
| ozo's own API (`/api/...`) | the pages (`src/api.ts`, library, songs, settings, jobs, palette, Holo save, pipip save, Push 2 status, Live link stream) | everything that lives on the Mac | Answered on the page by `guard.ts` (empty lists, "not in this build"); pages built on it are left out with a note |
| Stream servers | ozo fm's live stations (HLS at `live.config.json`'s base, `/hls` or R2), the station and broadcast (YouTube, Twitch chat and viewers: `modules/broadcast`) | live radio and streaming | Left out; the radio plays fm's generative stations, made on the device |
| Cloudflare | `modules/cloudflare`, the Command center's Cloudflare and analytics cards (dev only) | deploys, DNS, analytics | Not in the island (dev only) |
| Analytics | Cloudflare Web Analytics on the deployed sites only; the app itself has none | site visits | None |
| CDN fonts and scripts | none found (no Google Fonts, unpkg, jsdelivr or `@import url`) | | Nothing to replace: system fonts, bundled code |
| Remote samples and assets | Pool and Library audio through the server (`/api/audio`, `/api/sounds`) | sampler, granular, catcher sources | Pool-only engines hidden; the rest synthesise or take live input. Holo's shaders and WASM, folof's shaders and presets are inline or bundled |
| Live link | UDP on 127.0.0.1 through the server (`modules/livelink`) | Ableton Live's clock | The chip is stubbed |
| AI | local models (Ollama), free and paid cloud models through the server (`modules/agents`, runner) | agents, drafts | None (`__OZO_AI__` false) |
| Promo and social | `modules/promo` (x, TikTok, Threads, Instagram, Bluesky, Mastodon links) | posting clips | Not in the island |
| Outbound links | Holo and folof credits (github.com and paper addresses) | credits | Plain text without a scheme: nothing to open or fetch |
| Web builds | ozo fm and the shared studio on Cloudflare Pages (service worker after the first load, PIN gate) | the public demo and the friends' studio | Not needed: the island is the studio, inside the app |

## Checked (7 Dec 2026)

- Mac, island Debug build: the page is `ozo-island://app/`, `isSecureContext` true, AudioWorklet and WebAssembly
  present, the badge reached "Works offline". Every island page opened in turn (senes, beleb EQ, Instruments, welew,
  pipip, tumut, Keys, folof, Retro pack, Holo, kerek FX) with no CSP violation and no script error; the Library's
  address showed the "not on the island" note. The CSP allows nothing but the app's own files, and the dist holds
  no outside address, so there is nothing for it to reach.
- iPad Simulator (iPad Pro 13-inch), island Debug build: the home page at `ozo-island://app/` with the Island chip,
  every tool listed, and the badge at "Works offline"; the probe saw no host screen and Web MIDI answering.
- Installed (Release) on Antares, Lyra and Pollux as "ozo island", next to ozo. Electra refused the install: not
  enough storage on the iPad.
- Not checked: a real Airplane-mode run on a device (it can't be switched from here, and cutting the Mac's network
  would cut the stream). Worth one try on Electra: Airplane mode on, open ozo island, play an instrument.
