# baton

baton in starfield (`#/command/baton`, a Command center place; dev build only). The agents' job queue lives in the
private repo `viviv-io/baton`: issues are the jobs, `briefs/` says what to do, `handoffs/` says where each job stopped.
This page shows it at a glance so the owner sees what agents asked while they were away.

## How it reads

- Through the owner's own `gh` login on this Mac (`gh issue list --state all --json …`, `gh api repos/…/contents/briefs`
  and `…/handoffs`, each hand-off file raw, and its last commit time). No token is read, held or sent by this module;
  `gh` keeps its own. Raw download URLs (which carry a token) never leave the server.
- Cached 60 s (`?fresh=1` skips it). `OZO_BATON_REPO` names another repo.
- A state per issue: closed or `done` → done; else `waiting-on-owner` → waiting; `blocked`; `claimed`; otherwise open.
- Hand-offs: files `handoffs/<date>-<slug>.md` (matched to the issue whose brief is `briefs/<slug>.md`, or an
  `Issue: #n` line) and issue comments that say hand-off and carry a `State:` line. State is done, partial or blocked;
  the one-line summary is *What changed*, else *Needs the owner*, else *Left*.
- Machines: `host:mini`, `host:pc`, and no host label = any. "Quiet for N h" once nothing of a machine's moved for 6 h.

## Agents and the live heartbeat (baton #11)

- Every agent posts status lines in its issue (`context/reporting.md` in baton):
  `status: <working|waiting|blocked|done> · <n/m> · <line> · <kind>(<model>) · <host label>`, and a coordinator one
  `sub:` line per sub-session. `status.ts` parses them from every comment.
- The **Agents** section (top of the page) has one row per claimed job (plus blocked or waiting jobs with a status):
  kind and model, host, step, the line, how long ago; **stale** after 2 h with no status (done never is). Sub-session
  lines nest under their coordinator (newest per kind(model), none from an older round).
- `POST /api/baton/heartbeat?issue=N` (or a leading `#N`): one plain-text status line, at most 300 bytes. Accepted from
  this Mac (loopback peer and Host) or the tailnet (`tailscale serve` on this Mac's tailnet name, or a 100.64/10 peer);
  refused for a Funnel request, any other Host, a page from another site, an issue baton doesn't have, personal data,
  and more than 12 a minute per sender. Kept in memory (latest per issue, sub-sessions by kind(model)); never written
  to disk or GitHub. The GET merges it with the comments on every answer, and the page looks again every 20 s.
- The pollers in baton's `tools/` send the same line there when `BATON_REPORT_URL` is set on the machine.
- The sky also gets hand-offs with State: done from the last day (`source: baton-done`, weight 1).

## Changes (the page only, after the owner's click and a maia-ui ChangeConfirm)

| Change | Rule |
|---|---|
| Re-label | open ↔ waiting-on-owner; open or waiting → done (also closes); done → open (reopens). Claimed and blocked jobs belong to the agent holding them. Checks the issue is still in the state the page showed. |
| Comment | Up to 4000 characters, sent on stdin. Refused if it has a home path, an email address, a loopback or tailnet address, or anything token-shaped (baton holds no personal data). |

POSTs answer only a page on this Mac: loopback peer, loopback Host, a loopback Origin that must be present, and the
`X-Starfield-Confirm` header. Nothing is deleted.

## Elsewhere

- The sky's attention list gets each waiting issue (`source: baton`, from the last read; never waits on gh).
- The Command center card: counts per state and "N waiting on you".
- starfield MCP: `starfield_baton` (read only): counts, waiting items with the question, machines, newest hand-offs.

Tests: `bun test modules/baton` (a fake gh; no network).

## The Agent Feed (`#/command/feed`, Agents > Feed)

A Slack-style running feed of every agent message in the repo, newest at the bottom, grouped by job with sticky job headers,
filters per code name, host label and agent kind, and a presence roster. `feed.ts` reads the signature (`from: <code name> ·
<kind>(<model>) · <host label> · <job> · <role>`), `joined:` and `left:` lines and status lines out of the issue comments
(`Overview.feed`, same read and 60 s cache as the board; no GitHub login is kept). Presence: working, waiting, blocked, done,
left, and `gone` after 2 hours with no message and no `left:` line. A message with no `from:` line shows as unverified.
Read only. When GitHub can't be read the page shows clearly marked made-up samples.
