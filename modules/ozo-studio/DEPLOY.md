# ozo studio: the shared build (previews only until the owner says yes)

The studio itself, for friends, behind the same PIN gate as ozo.viviv.io, fm and viviv.io: the instruments and engines,
kerek FX with nobon and the tape effects, beleb, welew, pipip, Keys, Holo and folof, capture to the visitor's own
Downloads, fetef and the comfort and Performance controls. It runs in the browser alone: no ozo server behind it.
Only the built `dist/studio` ships, to its own Cloudflare Pages project, **ozo-studio**.

## What is in, what is out, and how

- `bun run build:studio` (OZO_FLAVOUR=studio, `vite.studio.ts` here): ozo's own pages with `__OZO_SHARED__` true. The
  dev app and the other flavours are unchanged (the flag is false there).
- **Out**, with their code swapped for a "not in the shared build" note at build time (`LEFT_OUT` in vite.studio.ts):
  Home, the Command center (health, records, timeline, privacy, site PIN, scripts, streams, promo, broadcast), Library,
  Review, Credits, Tags and taste, Meld, Tools (runs), Local agent, Song flow, Mixer, Create, Generate, Projects, Tidy,
  Docs, Setup, Progress, Broadcast, the sukus marketplace. lupul (the sampler, Pool only), the granular engine's Pool source, the vocoder's
  Pool talker, pipip's server save and staging export, the Holo engine-look save and lab, Follow Live and the Live
  link chip are left out or hidden too. Reaching an address of a page that is out shows the note, never a broken page.
- `guard.ts` answers any leftover `/api/...` call on the page (503, "Not in the shared build", empty lists); nothing
  reaches a server. The CSP allows connections to this origin only.
- Capture saves as a download only (ozo fm's `public-sinks.ts`).

## Offline after the first load

`sw.js` (written by the build from `sw.ts`) caches every file of the build, versioned by their contents, once the
visitor is past the gate (before the PIN, /sw.js and every file answer with the gate page, so the install fails).
It never stores the gate page (only plain 200s without `X-Gate`) and never touches `/__gate`. maia-ui's OfflineBadge
on the studio's home says "Works offline" only when every file in `sw-assets.json` is cached. Mic and camera inputs
need the device, not the network, so they work offline too; nothing in the studio needs the network after load.

## Build, check, preview, deploy (from ozo, in a clean worktree)

```sh
bun run build:studio      # maia-guard first: refuses a dirty maia-ui (or set MAIA_UI_HASH for an export)
bun run check:studio      # tools/check-dist.ts: private words, paths, addresses, guarded /api/ names, gate, Umbra
bun run preview:studio    # http://127.0.0.1:4332 with _headers (no gate)
CONFIRM_DEPLOY=1 DEPLOY_PREVIEW=share bun run deploy:studio      # a preview: https://share.ozo-studio.pages.dev
```

Production (`--branch main`) needs `DEPLOY_APPROVAL="<who said yes, how>"` and the owner's yes on that exact build.

## The gate

`functions/_middleware.ts` runs ozo fm's `gate/gate.ts` (identical to the splash site's). `wrangler.toml` names the
project, sets `GATE_TITLE = "ozo studio"` and binds the shared `ozo-gate` KV for owner sign-in. Secrets, created once
from the Keychain through stdin, changing nothing on the other sites:

```sh
bun tools/site-pin.ts join ozo-studio   # PIN_HASH, OWNER_TOKEN_KEY, OWNER_TOTP, and the open guest code with its end time
```

`ozo-studio` is in site-pin's project list, so a PIN reset or a new guest code reaches it with the others.

Two notes from the deploy session (6 Dec 2026):
- If ozo studio gets a viviv.io subdomain, set the var `RP_ID = "viviv.io"` here too. The other sites will use it once
  their custom domains land, and without it passkeys made there won't sign in here.
- `functions/_middleware.ts` imports ozo fm's gate directly, so a gate change in ozo-fm reaches the studio at its next
  deploy. The deploy session says when it touches the gate.
