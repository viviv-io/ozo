# ozo fm playlists (format v1)

A playlist is a list of stops. The station travels between them in order, and after the last stop it goes back to the first.

It moves about 0.015 of the genre matrix each phrase, so the blend passes through the genres in between. When it reaches a stop, it stays there for `bars` bars, then sets off for the next one.

Every phrase's puck goes into the moment path, so **Keep this** still rebuilds any moment exactly.

```json
{
  "v": 1,
  "id": "garage-nights",
  "title": "Garage nights",
  "subtitle": "optional, one line",
  "keywords": ["uk garage", "future garage"],
  "devOnly": false,
  "stops": [
    { "moment": "liked-2026-12-06-ukg", "bars": 32, "atmos": 1, "meld": null,
      "look": { "look": "foil-smear", "theme": "D", "lockup": "L3" } },
    { "zone": { "x": 0.59, "y": 0.58 }, "bars": 32 },
    { "genres": { "house-deep-house": 0.6, "uk-garage-2-step": 0.4 }, "bars": 24, "atmos": 2, "vox": 2 }
  ]
}
```

## Fields

| Field | Meaning |
| --- | --- |
| `v` | Always `1`. A page refuses versions it doesn't know. |
| `id` | Lower-case letters, digits and dashes, up to 64 characters. |
| `title`, `subtitle`, `keywords` | Shown in the list, and searched by the command centre. |
| `devOnly` | Dev server only. Such playlists live in `playlists.dev.json`, which no build includes. |
| `stops[].moment` | A kept moment's id, shipped or saved in this browser. The first stop plays the moment exactly as kept. Later moment stops travel to its spot. |
| `stops[].zone` | A puck on the matrix, `x` and `y` each 0 to 1. |
| `stops[].genres` | Genre ids from `genres.gen.json` with weights. The stop's puck is the weighted middle of those genres. |
| `stops[].bars` | How many bars to stay once there, 2 to 512. |
| `stops[].atmos` | Atmosphere: 0 none, 1 some, 2 lots. Left unset, it stays as it was. |
| `stops[].meld` | Filter meld held at 0 to 4, or `null` to let it move with the music. |
| `stops[].look` | The picture: Holo look id, overlay theme A to F, lockup L1 to L4. Auto looks is turned off while a playlist sets a look. |
| `stops[].vox` | vovov's boost from this stop on. 1 is the matrix's own weight. |
| `stops[].energy` | How hard the section plays, 0 to 1 (an intro about 0.3, a drop 1), as the composer's density. Unset: as the genres play. Generated stations (ozo factory, `spark.ts`) set it per section. |

A stop needs at least one of `moment`, `zone` or `genres`.

## Where playlists live

- **Shipped:** `playlists.json`, in the form `{ "about": "...", "playlists": [...] }`.
- **Your own:** saved in this browser (localStorage key `ozo.fm.playlists`). You can export each one as a `.json` file and import it again on any device.
- **Remote control:**
  - Open the page at `/?playlist=<id>`. The playlist starts when you press Play; nothing plays by itself.
  - The dev server lists every playlist at `GET /api/fm/playlists` (this Mac, or its owner on the tailnet).
- **Embed:** pass `start(ctx, out, { playlist: 'warp-field' })`, or call `player.playPlaylist(id)`.

## Not yet steered

Tempo range, key or mode, and the layer list are not stop fields yet. The composer takes them from the genres at the puck, so choose the zone or genres for the sound you want.
