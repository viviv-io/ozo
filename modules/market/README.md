# Marketplace (`modules/market`, route `#/market`)

ozo's plugin catalog. Every engine, kerek effect and pop is described by one **plugin manifest**, generated from the
code's own descriptors, and listed on the Marketplace page with search, filters and a detail panel. The plan for the
rest (packages, install, third-party plugins, native formats, the open questions) is the Parcel `plugin-marketplace`.

- **`manifest.ts`:** the manifest (`schema: "ozo.plugin/1"`): `id` (`publisher.kind.name`), `name`, `title`, `kind`
  (engine, effect, pop, node), `format` (ozo-native, wam2, worklet, faust-wasm, vst3, au, auv3, clap, lv2, aax),
  `version` (semver), `summary`, `family`, `tags`, `publisher`, `channel` (ozo-private, viviv-io-open, third-party),
  `licence` (SPDX or `LicenseRef-…`), `credits`, `capabilities` (audio-in, audio-out, midi-in, microphone, library,
  storage, network), `ports`, `params`, `presets`, `entry`, `gaps` and `hash` (`sha256-…` of the canonical JSON of
  every other field). `validateManifest` returns every problem in plain words and never throws; `seal` fills the hash.
  Pure TypeScript with its own SHA-256, so the page, Bun and a developer's test run check it the same way.
- **`catalog.ts`:** builds the first-party catalog from the Instruments registry, each engine's `params.ts` (and its
  `PORTS` where declared), kerek's `EFFECTS` and `FAMILIES`, the effect pops' presets and ports, the pop registry, each
  node's `PortSpec`s and `modules/credits/open-source.json`. No item is listed by hand. Capabilities are read from each
  module's code (getUserMedia, the Pool, storage, outside fetches). What a manifest could not take from code goes in
  `gaps` and shows on the detail panel as "Not declared yet".
- **`bun tools/market.ts`** writes `catalog.gen.json`; `--check` fails when it is stale or a manifest is invalid. The
  test suite fails too, so run it after adding or changing an engine, effect or pop.
- **`search.ts`:** search (every word, over name, title, summary, family, tags and preset names) and facet counts.
- **The page** (`MarketPage.tsx`, `MarketCard.tsx`, `market.css`): maia-ui's TileGrid of cards, a SearchField, kind
  Segmented, family Select and tag chips (all kept in the address), and the detail panel (what it may use, Params,
  Presets, Ports, Credits, Manifest). "Open as pop" opens an installed item's pop; engines also open in Instruments.
  Three card looks (`data-look` a, b, c) from the design pass `market-card`; B (Specimen) is the default until a pick.
- Nothing here touches the network, accounts or payments.

## Who made what

Built 6 Dec 2026 by Claude Code (claude-opus-5-5). The survey of every descriptor for the manifest fields and gaps was a
Candle job (`market`, claude-opus-5-5 on the batch, about $0.58), read and checked before use. No local model (none on
this Mac) and no Copilot output is in this module.
