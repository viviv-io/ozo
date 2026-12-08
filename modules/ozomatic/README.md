# Ozomatic

Ozomatic is ozo's look mixer: stack Holo looks, folof presets and still images, drive them with **motion hosts** (spin, scroll, orbit, pulse), and fold stills with mirror, kaleidoscope and repeating tile. Page: `#/ozomatic`.

## Open it

1. From this worktree: `bun run dev` (or your usual ozo start on a free port — never 5847 / 47137 if the live stream owns them).
2. Open the UI and go to **Ozomatic** (`#/ozomatic`), or pick it from Make in the rail.
3. Experimental: turn on the Experimental switch if you want a live folof base layer under the stack.
4. **Demo audio** on the page: **Demo beat 140** (generated kick/hats/saw) or **Demo amen** (`Staging/Sounds/stg-0002 amen 170.wav` from the project). Stop with **Stop demo**. Folof / Holo layers react when those are in the stack.

## What it mixes

| Source | How |
|---|---|
| Holo looks | Any id from `holo-arsenal`'s `list()` — including `fold-churn`, `fold-nebula`, `fold-ribbon` once that arsenal is linked. Preferred ids float first; missing ones are skipped. |
| folof presets | Same idea from `PRESETS` (mandala / prism / voxel favourites first). |
| Still images | Unsplash search (full flavour) or a local file drop. Always show photographer credit for Unsplash. |

Blend modes: stack, mix, add, screen, multiply, cut (solo). Image effects: mirror, kaleido, tile (also added as folof nodes `mirror` and `tile`; `kaleido` already existed).

## Motion hosts

Four stock motors — Spin, Scroll, Orbit, Pulse — attach to any layer. They only move the picture (no audio). Reduce Motion: leave amount at 0 or freeze time on the page.

## Unsplash API

- **Env (never commit secrets):** `UNSPLASH_ACCESS_KEY` or `OZO_UNSPLASH_ACCESS_KEY` = your [Unsplash developers](https://unsplash.com/developers) Access Key (Client-ID).
- **Routes (full / online only):**
  - `GET /api/ozomatic/unsplash?q=neon&n=12` — search
  - `POST /api/ozomatic/unsplash/use` — optional download ping Unsplash asks for on use
  - `GET /api/ozomatic/curated` — curated query seeds + whether a key is set
- Offline / no-agent: search is refused; local drops and look/folof layers still work.

### Credit display (required)

Every Unsplash still shows:

- **UI:** `Photo by {name} on Unsplash` with `{name}` linking to the photographer profile and `Unsplash` linking to the photo page, both with `utm_source=ozo&utm_medium=referral`.
- **Overlay strip:** the same plain credit line under the stage (safe for stream overlays; no personal machine paths).

Hotlinking: use the `urls.regular` / `urls.small` Unsplash CDN URLs from the API response; do not re-host.

## Default stacks

Owner can change defaults later. Shipped starters:

1. **VJ cut** — preferred fold/foil look + mandala/prism folof, orbit host on the folof layer.
2. **Mirror hall** — fold-nebula / prism / rosette + a mirrored Unsplash slot (off until search fills it).
3. **Kaleido repeat** — fold-ribbon / rosette with spin + a tiled still slot.

## Files

| File | Role |
|---|---|
| `motors.ts` | Motion hosts (pure) |
| `effects.ts` | Mirror / kaleido / tile UV maths (pure) |
| `stack.ts` | Layer stack, blend, cut, credits (pure) |
| `inventory.ts` | Look/folof picks + default stacks |
| `unsplash.ts` | Parse + credit lines (pure) |
| `routes.ts` | Unsplash proxy |
| `OzomaticPage.tsx` | Page UI |
| `ozomatic.test.ts` | Pure tests |
