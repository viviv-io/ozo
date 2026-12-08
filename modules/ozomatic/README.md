# Ozomatic

Ozomatic is ozo's look mixer: stack Holo looks, folof presets and still images, drive them with **motion hosts** (spin, scroll, orbit, pulse), and fold stills with mirror, kaleidoscope and repeating tile. Page: `#/ozomatic`.

## Open it

1. From this worktree: `bun run dev` (or your usual ozo start on a free port — never 5847 / 47137 if the live stream owns them).
2. Open the UI and go to **Ozomatic** (`#/ozomatic`), or pick it from Make in the rail.
3. The stage draws the active **Holo look** (WebGL) and **folof** layer without needing Experimental. Stills draw on the canvas on top.
4. The **Mixer** band under the stage is one strip per layer (look / folof / image): on/off, level, effect + motor chips, drag to reorder. Select a strip to edit blend / effect / motor.
5. **Infinite song** (by the Ozomatic title): starts Generate — endless music from your library. Keeps playing; drives looks / mosaic.
6. **Beat mosaic** (default stage mode): 2×2 live looks (shared Thumbs WebGL). Auto-on-music flips focus on the beat; a slam takes one cell fullscreen with a 3D flip, then returns. Per-cell look + **real** effect (mirror / kaleido / tile remapped onto each cell).
7. **Layer stack + Auto cut**: on Infinite song / demo play, cuts advance on the beat; occasional **stutter** bursts and **split** dissect layouts. Shade fold looks (`fold-churn` / `nebula` / `ribbon` / `bulb`) prefer first when the linked arsenal has them.
8. **Streams Visuals** (`#/command/streams`): compact auto-cut / stutter / Change often (engages autopilot). Full mixer stays on Ozomatic.

Lab arsenal link (Shade folds): `ln -sfn ../../holo-arsenal-preview-shader-2 node_modules/holo-arsenal` from this worktree.
7. **Demo audio** still there for short loops. Unsplash is optional.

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
