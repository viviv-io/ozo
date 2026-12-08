# Broadcast: the station

ozo's 24/7 station puts Holo and your own music on air: on YouTube, on Twitch, on both at once, or in a local file, and as audio-only HLS radio for fm. It runs on the dev server and in station mode, never in a public flavour.

- **Output:** `#/broadcast` is a 1920×1080 canvas with nothing to click. All overlays are drawn into the frame itself.
- **Dashboard:** `#/command/broadcast`, with a card on the Command center. Every control is there.

## How it works

1. **The page:**
   - plays the queue: your songs from the feed, with Generate filling the gaps;
   - renders Holo and the overlays into the output canvas;
   - records canvas and audio with MediaRecorder: H.264/AAC MP4 where the browser has it, otherwise WebM;
   - sends the chunks over a WebSocket to `/api/broadcast/ingest`.
2. **The server** pipes the chunks into ffmpeg:
   - **MP4 input:** the video is copied, not re-encoded.
   - **WebM input:** the video is re-encoded with `h264_videotoolbox`.
   - **Output:** FLV to RTMP(S), with 2-second keyframes, about 6000 kb/s of video and 160 kb/s AAC. Twitch is CBR.
   - **Both at once:** the two destinations go through ffmpeg's tee muxer, and one failing doesn't stop the other.
3. **Watchdog:** when chunks stop, it reconnects with backoff (1 s up to 60 s). After three watchdog periods it reloads the page.
4. **Scheduled reload:** the page reloads at a track boundary every `reloadHours`.

**Keep the output window visible.** Browsers slow hidden tabs to a few frames a second. `bun run station` opens its own window with throttling turned off.

## Running a station

```sh
bun run station            # builds dist/station if needed, starts the server (--station), opens #/broadcast
bun run station --build    # rebuild first
tools/station-login-item.sh print     # the login item that keeps it running (KeepAlive)
tools/station-login-item.sh install   # only when you want it; uninstall removes it
```

## Stream keys

Stream keys live only in the macOS Keychain. Add each one yourself in Terminal. The command asks for the value, so the key never shows on screen or lands in a file.

```sh
security add-generic-password -a "$USER" -s ozo-youtube-stream-key -w
security add-generic-password -a "$USER" -s ozo-twitch-stream-key -w
security add-generic-password -a "$USER" -s ozo-kick-stream-key -w     # Kick (virtual station only)
security add-generic-password -a "$USER" -s ozo-station-token -w        # optional: Stop from another machine
```

Kick gives each account its own ingest server: copy the **Stream URL** from Kick's dashboard (`rtmps://<id>.global-contribute.live-video.net/app`) into the stream's `url` on the Streams page or in `virtual.json`, and only the **Stream Key** into the Keychain. Kick is a virtual-station destination (`station-virtual/`); the single station's sinks (YouTube, Twitch, both) don't offer it yet.

The station reads a key only at Go live and keeps it in memory. It shows the key as `****` everywhere: in logs, status, events and errors.

ffmpeg never holds a key: it publishes to the key relay on 127.0.0.1 (`relay.ts`) with a stand-in, and the relay swaps the key in and carries the stream on, over TLS for an `rtmps://` address. `ps` shows only the stand-in.

**Every default ingest is RTMPS**, so the key never crosses the network in the clear: YouTube `rtmps://a.rtmps.youtube.com:443/live2`, Twitch `rtmps://ingest.global-contribute.live-video.net/app`. A station.json (or a virtual.json stream) that still names YouTube's old plain address, `rtmp://a.rtmp.youtube.com/live2`, is read as the rtmps one: same server and key, over TLS. Any other plain `rtmp://` address is kept as written, and the station logs a warning when it goes live with one (`run.ts plan` says so for a virtual stream).

## Machine settings: `~/.config/ozo/station.json`

This file sits outside every repo. Every field is optional:

```json
{
  "remote": { "enabled": false, "listen": "127.0.0.1", "port": 47139, "allow": ["127.0.0.1/32"] },
  "stations": [{ "name": "studio", "url": "http://<address>:47139" }],
  "youtube": { "url": "rtmps://a.rtmps.youtube.com:443/live2" },
  "twitch": { "url": "rtmps://ingest.global-contribute.live-video.net/app" },
  "uploadMbps": 20,
  "radio": { "enabled": false, "dir": "data/broadcast/radio", "r2": { "enabled": false, "bucket": "", "prefix": "" } },
  "watchdogSeconds": 10,
  "reloadHours": 4,
  "chrome": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
}
```

**Remote watching** is off by default.
- When it's on, other machines in `allow` can read the station's status.
- Stopping the station from another machine needs the station token, sent as a Bearer token.
- Nothing else can be changed remotely.

## Your music: the feed

The station catalog lives in `Broadcast/catalog.json` at the project root. That folder ignores itself in git.

**Where tracks come from:**
- `Broadcast/Inbox/`: anything you drop there counts as yours.
- Song renders.
- Opt-in watches of `Songs/*/Export/` and `Songs/*/Demo/`. Demos stay off air until you tick them.

**Measuring:** ffprobe and ebur128 measure each track's duration, loudness and true peak. The station stores a playback gain that brings the track to -14 LUFS with a -1 dBTP ceiling. Your files are never changed.

**Rights:**
- Anything matching `Docs/never-distribute.txt` is refused.
- A song whose provenance lists samples that aren't yours is held as "check rights" until you tick it.

**Rotation:**
- one of your songs at least every N minutes, with Generate in between;
- no repeat within X hours;
- favourites weighted.

**On screen:** only a song's title and "viviv". Never a path or a file name.

## folof as the picture

A stream can show a folof preset (the Chrome voxel garden, the Hacker shell) instead of Holo, or over it, and be steered on air: `?folof=<preset>` on `#/broadcast`, `"folof"` on a virtual stream, or the folof picker on the Streams page. Every change fades or melds, never cuts. A drift (`"drift"` on the stream, or the overlay's `&drift=…` options) lets the looks evolve on their own. A line sent to `POST /api/folof/command` (from a chat session, the starfield dashboard or the folof page's shell) changes it on the next frame. Details: `modules/folof/README.md`, On the broadcast station.

## Genre blend

The station drifts through a weighted set of genres on its own (`blend.ts`): Generate's on-air genres or ozo fm's
genre map (`fmGenres.ts`), each held for a number of bars between a minimum and a maximum, with density and morph
drifting too. Viewers lean it with `!more <genre>` (only genres in the blend count). The Station dashboard and the
Streams page have the panel (`src/pages/command/blend/BlendPanel.tsx`); every page reads `/api/broadcast/blend` once a
second, so a change applies within a second, with no restart. Each move posts a folof `section` event, so a drift that
follows the music moves on with it. Saved in `data/broadcast/blend.json`.

## Autopilot

When nothing has steered the stream for a while (2 minutes by default, 0.5 to 60), the autopilot steers it
(`autopilot.ts`, the server's one in `pilot.ts`), smoothly, and any manual touch hands control straight back:
- **Genre blend:** it plays the blend even when the blend is off (on Generate then, so no engine crossfade), within the
  blend's genres, holding each genre half as long again. Pages read it as `/api/broadcast/blend?play=1`; the panel
  still shows your own settings.
- **folof:** it turns folof's drift on with "follow the music" (the set the stream had, else the loved looks), and
  rides its hold on the music's energy every 10 seconds: 120 s when quiet, 45 s when busy. Drift already had "follow"
  (it moves on at each section event); the autopilot adds the energy ride and turning it on. Your drift comes back as
  it was when you take over.
- **Scenes:** a stream's pinned Holo look is let go, so the looks meld on by themselves (32 bars or 75 s, 4-bar melds),
  and the pin melds back in when you take over.
- **Overlays** stay as you set them: they switch on and off at once, and the autopilot never cuts.
- **ozo fm stations (Auto blend):** the Streams page shows ozo fm's seventeen stations (its own list, glyphs and
  clock; maia-ui's StationGrid). Tune in makes the stream play that synced station (`POST /api/broadcast/station`,
  a touch), joined where fm's shared clock says, crossfading on the playing station's next bar line; the stream's own
  live tile goes back to the genre blend, and the studio songs station plays on a stream of its own. The one on the
  stream is highlighted. The Auto blend button hands the steering to the autopilot at once
  (`POST /api/broadcast/autopilot/engage`), which then moves to one of the three nearest stations on the genre map
  (never one of the last four) every N of the station's sections (3 by default, `stationTune.ts`). Picking a card
  hands control back. The tuned station is saved with the settings, so it survives a restart or a station switch.

A touch is any folof line not from the autopilot (the starfield dashboard, a shell, a chat session's steer), a blend or
card change on the dashboard, a Streams page `set` or owner line, an owner chat command, or
`POST /api/broadcast/autopilot/touch {from}` from anything else. The station has no MIDI steering yet; a controller
would send that touch. Changing the autopilot's own settings is not a touch, except turning it off while it steers.
`GET /api/broadcast/autopilot` says who steers and since when (loopback pages on other ports may read it, for the
starfield folof dashboard); `POST` changes the settings, saved in `data/broadcast/autopilot.json`. The card
(`src/pages/command/autopilot/AutopilotCard.tsx`) sits on the Station dashboard, the Streams page and the folof
dashboard: "Autopilot on, steering since 12:04" or "You're steering", an off switch and "Auto after N min".

## Looks

Every Holo look carries a licence class:
- **original:** ours.
- **open:** MIT, Apache, CC0, or CC-BY with credit.
- **needs-ok:** non-commercial, share-alike or otherwise restricted. These start off.
- **none:** no licence, or an unclear one. These are excluded and can't be turned on.

Non-commercial looks never play while the stream is monetised.

Every third-party look carries a credit watermark while it plays, and it can't be turned off. `data/broadcast/credits.md` keeps a running credits list for the stream description.

## Space (headphone 3D)

Space is off by default.
- Generate's textures get slow HRTF panning. Songs get gentle widening.
- Everything below about 120 Hz stays mono and centred.
- The dashboard shows a mono-compatibility (correlation) meter.
- The stream stays stereo. Atmos and multichannel come later.

## Chat

- **Platforms:** YouTube Live Chat and Twitch (anonymous IRC). A simulator on the dashboard lets you test without either.
- **Commands:** `!look`, `!vibe`, `!vowel`, `!next` and `!vote`, with rate limits.
- **Reactions** follow the chat's activity, emoji and mood.
- **Polls** take over when the crowd grows. Winners apply at track boundaries.
- **Off switch:** one switch turns all of it off.
- **Logging:** the change log keeps hashes only, never names or messages.

### Viewers: stations, lists and the cheat sheet

- `!station <name>` asks for one of ozo fm's 15 synced stations (never the stream's own live station or the studio
  songs one). Names, close spellings and genre words work (`garage`, `dnb`, `amen`, `footwork`, `lofi`, `techno`;
  `chat/stations.ts`). One a minute for the whole chat. In a quiet chat it tunes the stream at once (a crossfade on a
  bar line); in a busy one it counts toward a station poll. `!lock` stops it. A viewer's pick doesn't hand control
  back from the autopilot: Auto blend moves on from it after its sections.
- `!stations`, `!looks` and `!commands` (or `!help`) show a list on stream for a few seconds: the stations with their
  glyphs and the word that picks each, the looks, or the cheat sheet (stations, looks, vibes and commands). The cheat
  sheet also cycles in every 10 minutes (`sheetEveryMin` in the chat settings; 0 turns that off).
- `!genre <name>` is the same gentle lean as `!more`: a vote toward a genre in the blend.
- The bot answers the lists in chat with one short line, at most one every 15 seconds, only with a linked Twitch
  account and `"reply": true` under `chat.twitch` in station.json (off by default). Fixed words only.
- One source for all of it (`chat/cheatsheet.ts`): the on-stream card, the chat replies, the Twitch About panels
  (three, ready to copy on the Streams page) and the Streams page's Viewer commands card, which also shows what viewers
  asked for lately. Twitch can't autocomplete bot commands, so these stand in for it.
- Now Playing names what is on air: the ozo fm station with its glyph, or the blend's genre, updated every frame, so
  a card, Auto blend, the autopilot or a viewer's `!station` shows up on its own.

### Owner commands

The channel owner steers from chat at once: genre, look, theme, drops, builds, tempo, key, rewind, and fun visuals (hyperspace, confetti, emoji rain, spotlight, blackout). Who the owner is comes from the platform (Twitch broadcaster tags, YouTube isChatOwner), never a name; moderators only with `"chat": { "ownerMods": true }` in station.json. Every command is in `chat/registry.ts`, which also makes the cheat sheets: the dashboard's "Your commands" card (`!help` opens it), the private stream-commands Parcel and the Twitch Commands panel (`bun tools/stream-commands.ts --parcels <folder>`). Flashes are capped at 3 a second.

Music commands go to Generate's voices layer through its station API (`modules/generate/voices/api`, one per Generate, set to stream caps): its 19 genres, drop, build, breakdown, bpm, key, slow-mo, double, pipip chip and keygen tunes, and vovov's `!sing` and `!vox`, each landing on a bar line. Its answers go to the station log. Without it (no Generate playing), genres fall back to Generate's own moods, crossfaded.

## Overlay themes

Six themes (A Glass, B Minimal mono, C Tape deck, D Terminal / scope, E Broadcast TV, F Spectrum rail) drawn by one renderer from `src/pages/broadcast/themes.ts`. D is the default. Lockups L1 to L4 (L3 by default). Pick and customise them (accent, panel opacity, corners) on the dashboard's Overlay tab. The viewer count reads Twitch (Keychain `ozo-twitch-api`, "client_id:token") and YouTube (`ozo-youtube-api-key`) every 60 s; local tests show a SIM count.

## Stream audio

**Silent by default:** the station's browsers (its window and every headless stream) start muted, with no audio device opened (`localAudio` in station.json, default `"muted"`). The stream still carries the sound. Set `"localAudio": "on"` to hear the window here, or for the BlackHole path below.

The stream mix plays to its own output device, BlackHole 2ch by default (for a screen capture such as the quick stream), picked by name and saved per machine. "Hear it here" stays on the default output. Device names need a one-time "Allow audio devices" on the output page (or `#/broadcast?devices=1` in a window that grants it).

## Radio (fm's broadcast stations)

The station's audio goes out as HLS in the shape fm's `/live/<station>` player reads (`modules/ozo-fm/live.ts`, `hlsAudio.ts`): AAC at 128 kb/s in 6-second fMP4 segments (`seg-<n>.m4s`) behind one init segment (`init.mp4`, `#EXT-X-MAP`), and a rolling playlist (`index.m3u8`, the last 10 segments). Segment numbers are taken from the clock, so a restart never reuses a name. Safari plays it natively; other browsers through fm's own MSE player, which needs the fMP4 segments.

- **ozo live:** a virtual stream with `"radio": "ozo-live"` (station-virtual) tees its audio into `data/broadcast/radio/ozo-live/` while the video goes to Twitch.
- **Songs-only stations:** `bun station-virtual/radio.ts <station>` plays only the feed's cleared songs (the rights gate above), each at its playback gain, through one encoder into `data/broadcast/radio/<station>/`. `--list` shows what is on air for it.
- **R2 upload** (`radio.ts`): the init segment when it changed, new segments, then the playlist, and the playlist only once its init and every segment it names are up. Segments are cached for a day (immutable); the playlist and the init (rewritten under the same name when the encoder restarts) for 1 s. Objects go to `<bucket>/<prefix>/<station>/`.
  - Off unless station.json has `"radio": { "r2": { "enabled": true, "bucket": "<bucket>", "prefix": "live" } }` and the Keychain holds `ozo-r2-credentials` (the old `ava-r2-credentials` is still read) (JSON `{accountId, accessKeyId, secretAccessKey}`: an R2 token with write access to that one bucket).
  - Only in live mode, after the owner types `live <build hash>`. Test runs never upload.
  - Old segments: a bucket lifecycle rule deletes anything under the prefix after a day (`lifecycleRule()`). The one-bucket token can't set it, so the owner applies it once in Cloudflare.

## Loudness

The page's audio goes through ffmpeg's `loudnorm` in its live single-pass mode on every path (the Twitch or YouTube FLV, the tee, and the radio HLS): aimed at -15 so it lands near -14 LUFS, true-peak guard at -3 dBTP so the AAC encoder's overshoot stays under -1 dBTP. It looks 3 s ahead and moves the gain slowly, so it doesn't pump; timestamps are kept, so the video stays in sync. It is there because the page's sources differ: Generate plays near -20 LUFS, the feed's songs near -14 at their playback gain. Songs-only stations (`station-virtual/radio.ts`) skip it: each song is already at its gain with a limiter. `LOUDNESS` and `loudnessFilter()` in `ffmpeg.ts`; `hls.test.ts` runs ffmpeg on -22 and -15 dB noise and checks the result.

## Files

- **Under `data/broadcast/`** (git-ignored):
  - the event log (`events.jsonl`, rotated at 5 MB);
  - the running credits;
  - local recordings (`out/`);
  - the radio segments;
  - the station browser's profile.
- **Where the code lives:**
  - `modules/broadcast/` is the server side;
  - `src/pages/broadcast/` is the output page;
  - `src/pages/command/BroadcastDash.tsx` and `BroadcastCard.tsx` are the dashboard and its card.
