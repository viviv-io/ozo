# ozo fm: building and deploying (nothing deployed yet)

ozo fm is a static page of endless generative music: pipip (the chip engine) on top, wubuw (the analog-style mono
synth) playing 303-style acid lines through a filter meld, Holo behind it. The code stays in this private repo; only
the built `dist/fm` ships, to its own Cloudflare Pages project, **ozo-fm**, on **fm.ozo.viviv.io**, behind the PIN
gate (below).

A deploy needs the owner's yes on the exact build: build it, play it with `bun run preview:fm`, then deploy that same
`dist/fm`. `deploy:fm` does not rebuild.

## 1. Build, check, listen (from ozo)

```sh
bun run build:fm       # dist/fm: minified, no sourcemaps, the worklets minified too
bun run check:fm       # composer and meld tests, then tools/check-dist.ts (and Umbra's scan when installed)
bun run preview:fm     # http://127.0.0.1:4331 with the _headers applied (CSP included)
bun modules/ozo-fm/tools/bench.ts 60   # audio CPU: share of one core
```

`build:fm` starts with `tools/maia-guard.ts`: it refuses when the linked maia-ui has uncommitted changes (Vite bundles it
from disk without typechecking; a half-finished maia-ui edit once shipped a blank page), and stamps the maia-ui commit
it used in `dist/fm.maia-ui`. While maia-ui is mid-edit, build against an export instead: `git -C <maia-ui> archive
<commit> | tar -x -C <dir>`, point `node_modules/maia-ui` at `<dir>`, set `MAIA_UI_HASH=<commit>`, and put the link back.

## 2. Create the Pages project (once)

Run from an **empty folder**, with `--force`: wrangler 4.171 otherwise turns `pages project create` into a Workers
project and deploys whatever its folder holds (on 6 Dec 2026 it published a scratch page that way).

```sh
mkdir -p /tmp/pages-create && cd /tmp/pages-create
bunx wrangler pages project create ozo-fm --production-branch main --force
```

`wrangler.toml` (this folder) names the project and the output folder. Wrangler builds `functions/` (the gate) from
this folder on deploy.

## 3. The PIN gate (replaces Access)

`functions/_middleware.ts` runs `gate/gate.ts`, the splash site's gate byte for byte (`check:fm` fails if they
differ), in front of every request on fm.ozo.viviv.io and every `*.ozo-fm.pages.dev` address:

- Without a valid cookie, a dark page with four PIN boxes and nothing else (`noindex`, `no-store`); without the
  `PIN_HASH` secret, "locked" (it fails closed).
- `PIN_HASH` is PBKDF2-SHA256 (100,000 rounds, random salt) of the one PIN that also opens ozo.viviv.io and viviv.io.
  The PIN lives only in this Mac's Keychain (service `ozo-site-pin`).
- Right PIN: a 7-day HttpOnly, Secure, SameSite=Lax cookie signed with a key from `PIN_HASH` (a reset logs everyone
  out). The PIN keypress starts the AudioContext and the page loads in place, so the music starts at once
  (`window.__gateAudio`, adopted by `FmRadio.setup()`).
- At least a second per try; 5 misses pause the address 15 min, then 30, 60, ... up to a day.
- After the PIN the page runs under the gate page's CSP: this folder's `_headers` CSP plus the gate script's hash,
  `form-action 'self'` and `connect-src 'self'` (the PIN goes by fetch). A visit with the cookie gets `_headers` as is.

Set, view and reset the PIN: the Command center's **Site PIN** card (dev build), or from ozo:

```sh
bun tools/site-pin.ts show      # the PIN, in this terminal only
bun tools/site-pin.ts reset     # new PIN to the Keychain, its hash to ozo-site, ozo-fm, viviv-site (prod + preview)
bun tools/site-pin.ts push ozo-fm   # the current PIN's hash again, to one project
bun tools/site-pin.ts status    # where and when the hash last went
```

`deploy:fm` refuses while `PIN_HASH` is missing on production or preview.

## 4. Deploy

```sh
CONFIRM_DEPLOY=1 bun run deploy:fm
```

`tools/deploy.ts` refuses without `CONFIRM_DEPLOY=1` or while the gate is unarmed. With both in place, it runs the tests and the dist check on the existing
`dist/fm`, then `bunx wrangler pages deploy <ozo>/dist/fm --branch main` from this folder. It also refuses a `dist/fm` that has no
maia-guard stamp from before it. After each deploy, unlock the live page once in a browser (the guest code is fine) and
check that it renders and the console shows no errors other than the gate page's own 401.

## 5. Custom domain

Pages project **ozo-fm → Custom domains → Set up a domain → `fm.ozo.viviv.io`**. viviv.io's DNS is on Cloudflare,
so it adds the CNAME itself. Open https://fm.ozo.viviv.io: you get the PIN page first.

## What the build may contain

`tools/check-dist.ts` fails on audio or project files, sourcemaps, home paths, the owner's names, "ozo" or "vavav" in
the text, API keys, loopback, LAN or `/api/` addresses, any web address but the W3C namespace names, and any file
other than the page, its assets, `_headers`, `robots.txt` and the favicon (so no `_worker.js` or `_routes.json`, which
would bypass the gate); it also checks the gate is in place and identical to the splash site's, and that no PIN hash
is anywhere. `public/_headers` sets a CSP with
`connect-src 'none'`: the page can fetch nothing. `robots.txt` and `X-Robots-Tag` keep it out of search engines
until the owner says otherwise.

## Trying the gate locally

```sh
bun run build:fm && cd modules/ozo-fm
bunx wrangler pages dev ../../dist/fm --binding "PIN_HASH=$(bun -e "import {makePinHash} from './gate/gate'; console.log(await makePinHash('<a test PIN>'))")"
```

## Instant guest code (one-time setup, the owner's yes)

Pages secrets reach a site only with its next deployment. To make a guest code (and End Now) live at once, the gate reads it
from one D1 row (`GATE_DB`, database `ozo-gate`, table `guest`; only a hash and an end time) on each request that needs it.
Free plan: 5 GB and 5 million reads a day; reads happen only for guest cookies, PIN attempts and the probe. If D1 is down or
has no row, the gate uses the `GUEST_*` secrets as before. Why D1 and not KV: KV caches reads at each edge for at least 30 s,
so End Now could take about a minute to bite; a D1 read sees the write at once.

1. `bun tools/gate-db.ts plan` shows the account changes. After the owner says yes: `CONFIRM_ACCOUNT_CHANGE=1 bun tools/gate-db.ts create`.
2. `bun tools/gate-db.ts bind <each gated site's folder>` adds the `[[d1_databases]]` block to its `wrangler.toml`.
3. Deploy each gated site once with the new gate (the usual owner press). From then on the Pins card sets a code live in seconds and
   shows the measured time per site (it asks each gate for its fingerprint; no code is sent).
