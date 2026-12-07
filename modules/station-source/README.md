# Station source

Which ozo checkout an always-on station Mac runs, and moving it, from starfield: `#/command/station-source` (dev build only).

The station Mac runs ozo through its standby login item (`tools/station-standby.sh`: ozo's server in station mode and the stream manager). This page reads where that login item runs and moves it to another checkout, one press each, behind maia-ui's ChangeConfirm:

- **Prepare:** clone or update ozo and the four packages it links (maia-ui, holo-arsenal, theory, push-mapper) beside the checkout, at `origin/main`, then install, link and build `dist/station`. Nothing restarts and the stream keeps going. The new checkout shares the old one's `data/` (streams, radio, chat salt).
- **Switch the station to ozo main:** prepares first when it needs to, then moves the login item to the checkout, with the music project as `OZO_PROJECT`, and starts it there.
- **Switch back:** moves it back to the checkout it ran before the last switch.
- **Restart:** restarts it where it is.

Switch, switch back and restart stop the stream manager, so every stream on the station Mac stops. While a stream is live they refuse unless the confirm said so. A live stream comes back only when the owner goes live again on the Streams page (`live <build hash>`, `station-virtual/core/gate.ts`). Nothing here goes live.

## Settings

The station Mac, the checkout and the music project are never in code. They come from `~/.config/ozo/station-source.json` on the Mac that runs starfield:

```json
{ "host": "<ssh host>", "dir": "~/<folder>/ozo", "origin": "git@<host>:<owner>", "project": "~/<music project>" }
```

A station Mac without a git login of its own takes `"origin": "bundle"`, plus `"repos"` with this Mac's clone of each of the five repos. Prepare then fetches each one here, bundles its `origin/main`, and copies the bundles over ssh to `~/Library/Caches/ozo-station-source` before the station Mac fetches from them.

## How it runs

`tools/station-source.sh` (status, prepare, switch, back, restart) goes to the station Mac on ssh's stdin (`/bin/zsh -s`), so nothing needs installing there first; it also runs there by hand. Its answers are key=value lines. One change runs at a time, as a job the page follows; reads are cached 10 s.

Routes: `GET /api/station-source` (this Mac, or its owner on the tailnet). `POST /api/station-source/<action>` comes only from the page on this Mac (loopback peer, Host and Origin, plus `X-Starfield-Confirm`). Tests: `station-source.test.ts`.
