# fetef

The power-user command center: one keyboard-first search over everything ozo knows, with actions on each result.
Public name **fetef** (says "fetch"); code name fetef. Drawn with maia-ui's `SearchDeck`.

## Ways in

- **Overlay:** ⌘K (Ctrl+K off the Mac; it took over the old command palette, and lists everything that palette did)
  or Mod+Shift+Space on any page (registry id `fetef.open`, rebindable in Keyboard shortcuts), the rail's Search chip,
  the HUD's header button, the right-click menu's "Search fetef for …", or the phone Helpers menu (Search everything). From code: `openFetef(q?, scope?)` in `store.ts`.
- **Full page:** `#/command/fetef` (dev build), plus a card on the Command center.

## Inside starfield

starfield (`command.html`, the Mac, iPhone and iPad apps) never mounted ozo's shell, so ⌘K had nothing listening. It now
mounts `StationSearch` (`StationSearch.tsx`): ⌘K or ⌘⇧Space (Ctrl off the Mac, also on an iPad with a hardware keyboard),
and a Search button in the top rail for touch. The overlay loads on first use. It runs `Fetef` with `profile="station"`, whose
index is `starfield.ts`: **Places** (every Command center page), **Actions** (Site PIN: show / copy, Reset site PIN, Cloudflare
health, Deploys waiting, Design queue, Docs, and gated ones), **Passes** (designs waiting), **Jobs** (baton, waiting on you).
Safety: no result holds a secret (the PIN is read only when its action runs, on the Site PIN card at `#/command/pin`, and
Copy does not show it). Deploy, approve, rollback, DNS and delete entries only open their page; the Reset opens the card's
confirm. The runner (`stationRun.ts`) has no network call. Tests: `starfield.test.ts`.

## What it finds

| Scope | Prefix / word | From |
|---|---|---|
| Commands | `>` `cmd:` | the shortcut registry, the palette's page and server commands, capture, cheat sheets, macros |
| Pages | `/` `page:` | the route list and the Command center's places |
| Engines | `#` `engine:` | the Instruments registry and each engine's featured presets |
| Sounds | `~` `sound:` | the Library (pool, staging, review, long form) |
| Captures | `^` `capture:` | kept captures (sidecar JSON of kind `capture`) |
| fm | `*` `fm:` | kept moments (`ozo-fm/moments/*.json`) and fm playlists (`ozo-fm/playlists.json`) |
| Loves | `+` `love:` | the taste catalogue (`taste.csv` beside the design passes, or `OZO_TASTE_CSV`) |
| Passes | `!` `pass:` | design passes and their latest pick (`OZO_DESIGN_PASS`, opened in the inbox, `OZO_PASS_INBOX`) |
| Docs | `?` `doc:` | the docs app's search, asked as you type (`OZO_DOCS_ORIGIN`), never copied |
| Servers | `@` `server:` | `Docs/health.json` services, pinged when fetef opens |

A typed prefix turns into the scope chip; Tab and Shift+Tab cycle scopes; Backspace in an empty field leaves one.

**Ranking** (`core.ts`, pure): per word, title start 100, a word of the title 80, inside the title 55, letters in order
30, details 22; every word must match. The best match is the Top hit, then sections strongest first. A habit (picked
often, lately; half-life a week) adds at most 30, so it lifts equals but never a weak match over a strong one.

## Actions

Enter runs the first action, Mod+Enter the second, → (caret at the end) or Mod+. opens the list, and each has a chord:
Play preview (Alt+Enter), Show in Library, Send to Smear and meld (Alt+S), Reveal in Finder (Alt+R), Copy link (Alt+C),
Copy phone link on the tailnet (Alt+Shift+C), Pin (Alt+P), Add to a macro (Alt+M). Playlists: Play here, Open in fm,
**Start a stream from this** (opens Streams with the playlist chosen; going live stays there, behind the frame check
and typing `live <hash>`; fetef never starts a stream). Commands run; a pick list opens inside fetef (Backspace steps back) and a form opens on its tool page. The tier filter (script, local, cloud, paid) sits at the end of the field, as it did in the old palette.

**Recent and pins** fill the empty view. **Macros:** Record a macro (or Alt+M on a result), add steps, type a name and
pick Save; a macro runs its steps in order and says which ones it can no longer find.

## Server (dev only, read only, `ownerHere`)

`GET /api/fetef/index[?v=]` (the server's entries, or `{same}`), `GET /api/fetef/docs?q=`, `GET /api/fetef/servers`.
Built on first ask, kept warm (a stale copy answers while one rebuild runs), no timers or watchers. Key-shaped text is
scrubbed before anything is indexed. State in the browser: `localStorage` `ozo.fetef.v1` (picks, pins, macros); the
server's index is kept in memory only.

## Not checked yet

Play here for playlists waits on fm's `playHere(id)` in `ozo-fm/playlists.ts`; until then it opens the fm page. The
phone link needs the tailnet route (`/api/tailnet`). Not tried on a phone or with VoiceOver.
