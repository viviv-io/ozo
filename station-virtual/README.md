# Virtual station

Several ozo streams at once, each with its own look and music, and no windows. Each stream runs the broadcast page in its own headless browser. The page's own recorder captures the 1920x1080 canvas and the stream mix, and sends the chunks over a loopback WebSocket to one ffmpeg per stream. There is no screen capture and no audio device.

```sh
cd ozo
bun run dev                                     # ozo must be running
bun station-virtual/run.ts plan                 # what would run; starts nothing
bun station-virtual/run.ts test --seconds 60    # every stream, into local files
bun station-virtual/run.ts test ozo-d           # one stream, until Ctrl-C
bun station-virtual/run.ts test --encode        # encode as live would (platform caps) into the file
bun station-virtual/run.ts scan                 # every look on air, headless: does each one draw?
```

- **Test files:** `data/broadcast/virtual/<id>-<time>.flv`. Open one in QuickTime or VLC (or `ffplay`) while it records.
- **Status:** the Command center's Broadcast card shows each stream's state and health (fps, bitrate, audio level, CPU and memory, and the whole machine's GPU). The runner writes it to `data/broadcast/virtual.json`.
- **Config:** `~/.config/ozo/virtual.json`. Copy `streams.example.json` there. Each stream sets:
  - `id`;
  - `dest` (`twitch`, `youtube`, `kick` or `file`);
  - `key`, the name of the Keychain item that holds its stream key (never the key itself; defaults `ozo-twitch-stream-key`, `ozo-youtube-stream-key`, `ozo-kick-stream-key`);
  - `theme` (A to F), `lockup` (L1 to L4) and `genre`;
  - optionally `look`, a Holo look id to hold instead of the rotation;
  - optionally `hide`, the overlay pieces this stream leaves out, a comma list (`nowPlaying`, `badge`, `viewers`, `poll`,
    `steering`, `bursts`; `modules/broadcast/overlayPick.ts`). The Streams page sets it with one switch per piece; the
    page gets it as `?hide=` and a running stream changes at once. The maker credit and a look's credit always show;
  - optionally `folof`, a folof preset id (`voxel-shell`) as the stream's picture, steered through folof's control channel
    (`"folofControl": false` keeps it deaf). The Streams page sets it with its folof picker, live, with a fade;
  - optionally `drift`, folof's drift in one line, in the overlay's terms: `"voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4"`.
    The looks evolve on their own, and a drift alone starts folof on its first look. The Streams card's folof drift field
    changes it live;
  - `url`, an RTMP(S) base address without the key: optional for Twitch and YouTube (their default ingests, both RTMPS: YouTube's is `rtmps://a.rtmps.youtube.com:443/live2`; YouTube's old plain `rtmp://a.rtmp.youtube.com/live2` is read as that, and `plan` warns about any other plain `rtmp://` address), **required for Kick**, which gives each account its own ingest server. Copy the dashboard's Stream URL (`rtmps://<id>.global-contribute.live-video.net/app`) into `url` and only the Stream Key into the Keychain (`security add-generic-password -a "$USER" -s ozo-kick-stream-key -w`). A kick stream without `url` is reported as a config problem and left out;
  - optionally `also`, more platforms for the same show: a list of `{ "dest", "key", "url" }`, each `dest` `twitch`, `youtube` or `kick`. `key` defaults to the platform's Keychain name; `url` follows the same rules as the stream's own (required for Kick, never a key in it). An entry with the same platform, address and key as the stream's own destination or another entry is refused, as is `also` on a `file` stream; a bad entry leaves the whole stream out, so it never goes live to fewer places than written. A second channel on the same platform is fine with its own `key`. Live, the page is encoded **once**, at the lowest cap among the destinations (with Twitch in the list: 5800k + 160k), and ffmpeg's tee muxer sends it to every one, each through its own key relay. Every key is read when the stream starts, and a missing one stops the start before anything goes out. If one platform fails, the others keep going (`onfail=ignore`): the stream's log names the destination that dropped (`✗ youtube (destination 2 of 3): …`), and it stays off until the stream restarts. `test` still writes one local file; `plan` lists every destination; `--bandwidth-test` covers only the Twitch ones and says which would go out for real. A key carries one show at a time: don't run a stream with `also` beside a single stream on the same key. Each destination keeps its own platform in the stream (`also[].dest`), ready for a chat per platform later. The Streams page doesn't edit `also` yet (it keeps it when it saves the stream);
  - optionally `radio`, an fm station slug (`ozo-live`): the stream's audio also goes out as HLS radio (see `modules/broadcast/README.md`, Radio).
- **Browser:** Chrome, Chromium, Brave or Edge, whichever is installed first; `"browser"` in the config overrides it. Each stream gets a throwaway profile, which is deleted when the run ends.
- **Silent on this Mac:** every stream browser starts with `--mute-audio --disable-audio-output`, so it opens no audio device: nothing plays out of the speakers, however many streams run. The page's recorder still carries the sound into the stream. `"localAudio": "on"` in `~/.config/ozo/station.json` is the only way to hear them here (default `"muted"`). `station-virtual/mute.test.ts` fails if a launch path starts unmuted, and the privacy check (claim 7) watches CoreAudio's list of processes playing sound during its rehearsal.
- **Live** (`run.ts live --live`) sends to the platforms. It is never run without the owner's yes on that exact build, and asks him to type `live <build hash>` at a terminal. `--bandwidth-test` uses Twitch's test mode (the channel never shows it): use it for the first real test. Keys are read from the Keychain at start, are never printed, and ffmpeg's output is redacted.
- **The key relay** (`modules/broadcast/relay.ts`): ffmpeg never holds a key. It publishes to `rtmp://127.0.0.1:<port>/app/<stand-in>`, a stand-in of the key's length; the relay, inside the runner, takes that one connection, swaps the stand-in for the key in the RTMP publish commands and carries the stream on over TLS. `ps` shows only the stand-in.
- **Loopback only:** the stream's browser gets no proxy and no name lookups except loopback (`LOOPBACK_ONLY` in config.ts): headless Brave otherwise reaches its own servers.
- **Privacy check before every go-live:** `bun station-virtual/privacy-check.ts` (`--quick`, `--static`). It rehearses the live path into a fake RTMP server on this Mac with a made-up key, tours every theme, lockup, owner command and look, reads a frame a second with macOS Vision, scans with Umbra, and records every argv and connection. Report: `data/broadcast/privacy/<time>/report.md`.

**What a stream costs**, measured on a 10-core Apple silicon Mac with 32 GB (6 Dec 2026):

| | 1 stream | 2 streams |
| --- | --- | --- |
| CPU per stream (browser and ffmpeg; 100% is one core) | 44% | 41% |
| Memory per stream | 1.0 GB | 0.85 GB |
| GPU, whole machine (idle about 16%) | 36% average | 45 to 58% average (two runs) |

The page renders at 60 fps. In test runs the video is copied (H.264 from the page), at the recorder's own rate of about 7-8 Mb/s. The GPU fills first, at roughly 4 streams.

**Live encode.** Live always re-encodes with the Mac's hardware encoder (h264_videotoolbox), so each stream keeps under its platform's limits: Twitch 5800k video plus 160k audio (5.96 Mb/s, under its 6000 kbps cap), YouTube and Kick 6000k plus 160k, constant bitrate, 2 s keyframes, 1080p at 30 fps. `plan` shows the encode for each stream; `test --encode` writes that same encode to the file, so the bitrate can be checked without going live.

**Picture check.** The page reports each look's picture (mean luma and spread of the Holo layer) every 2 s; the Command center card warns when the Holo layer stays near black. `scan` steps one headless page through every look on air and lists the ones that draw next to nothing (`data/broadcast/virtual-scan.json`).

## Radio stations and standby

- `bun station-virtual/radio.ts void-token [--seconds N] [--list] [--live]`: a songs-only station (no browser), your cleared songs only, AAC 128k fMP4 HLS (`index.m3u8`, `init.mp4`, `seg-<n>.m4s`, as fm's player reads them) into `data/broadcast/radio/void-token/`; `--live` also uploads to R2 behind the go-live phrase.
- `tools/station-standby.sh print|install|uninstall`: the always-on login item. It runs ozo's server in station mode (no window) and the stream manager, idle, with crash back-off and logs rotated under `~/Library/Logs/ozo-station`. It never goes live.
- `tools/station-source.sh status|prepare|switch|back|restart`: which checkout that login item runs, and moving it (starfield's Station source page sends it over ssh; `modules/station-source`). `station-standby.sh install` takes `OZO_PROJECT=<dir>` for a checkout outside its project's Tools/ folder.

## The stream manager and the Streams page

`bun station-virtual/run.ts serve` runs the stream manager on `127.0.0.1:5849` (loopback only). It holds each stream's
headless browser and ffmpeg, so streams keep going when the dev server restarts. The Streams page
(`#/command/streams`, dev server and station only) drives it through ozo's `/api/streams` routes, and its
"Start the manager" button starts it the same way. The manager refuses any request carrying an Origin header, so
browsers never reach it directly.

Per stream, the page has:
- a thumbnail: the page sends a 480×270 JPEG every 3 s over its ingest socket;
- pickers for theme, lockup, look, genre and mood, and a switch per overlay piece, which apply live and are saved to `~/.config/ozo/virtual.json`
  (a page that reloads is sent them again);
- start, stop and restart for a test (always a local file);
- health: fps, bitrate against the 6000 kbps cap, audio, the picture check, CPU, memory and the Mac's GPU;
- the last log lines, and owner commands for that stream alone (the chat parser, applied on that page only);
- add, duplicate and remove.

**Go live is gated** (`core/gate.ts`):
1. Ask for a challenge. It holds the exact frame it is tied to (shown in the dialog) and the build hash.
2. The owner types `live <hash>` himself within two minutes.

A new build, a stale frame, a used or wrong challenge, or a file-only stream all refuse. Restarting a live stream brings
it back as a test.

**Layout:**
- `core/` has no app imports (node and bun only; a test checks this). It holds the Stream run, the Manager and its HTTP
  API, the gate, the list edits and the types.
- `ozo.ts` is ozo's adapter: the broadcast page, the ffmpeg encode with platform caps, Keychain keys, the picture floor
  and the stream list file.

**Tailnet:** off by default. `"streams": { "tailnet": true }` in `~/.config/ozo/station.json` lets the Streams page
and its cards (tune in, auto blend, the autopilot, the genre blend, viewer commands, looks) answer the owner's own
devices: a request through `tailscale serve` to this Mac's own tailnet name, from the Tailscale login this Mac is signed
in as (`modules/streams/access.ts` `refuse`). Any other login, a shared or tagged device, or another host is refused.
A write from a device also needs a page on this Mac's own name and the `X-Starfield-Confirm` header. Go live stays this
Mac only, and the rest of Broadcast (keys, chat) stays loopback. The page shows the link, read from
`tailscale status --json` when asked; it is never written down.

**Stream from** (dev server only): with `~/.config/ozo/stream-stations.json` the Streams page drives one of several
station Macs, picked with its Stream from switch (kept in `~/.config/ozo/stream-from.json`; the list's `default`
otherwise). A station on another Mac (`"ssh"`) is reached through one ssh tunnel this server keeps (its `"tunnel"`
ports, loopback on both ends); one on this Mac by its own ports. One machine is live per stream key: Go live refuses
while another station has a stream live (or can't be checked), and switching away from a live station stops its
streams first, behind a confirm that says so. Without the file nothing changes.

```json
{ "default": "home",
  "stations": [
    { "id": "home",  "name": "Home",  "ssh": "<ssh host>", "server": 47137, "manager": 5849, "tunnel": { "server": 47169, "manager": 5869 } },
    { "id": "spare", "name": "Spare", "server": 47157, "manager": 5859 } ] }
```

**A second station beside a dev server:** install the standby login item with its own ports and stream list, from a
checkout of its own (`tools/station-source.sh prepare <dir> <origin>` links its packages inside that folder, so this
Mac's other checkouts keep theirs):
`OZO_PORT=47157 OZO_STREAMS_PORT=5859 OZO_VIRTUAL_CONFIG=~/.config/ozo/virtual-station.json OZO_PROJECT=<music project> tools/station-standby.sh install`.
Its stream list file holds `"ozo": "http://127.0.0.1:47157"` so its pages come from its own server.

**Load:** each stream is a full browser plus an encoder (about 45% of a core, about 0.9 GB, and GPU share). Keep test
runs short and few on a busy Mac.
