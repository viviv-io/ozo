# starfield-mcp

starfield's MCP server: the owner's Command center as tools for Claude Code and other agents. Stdio, bun, no SDK, 127.0.0.1 only.

    bun modules/starfield-mcp/main.ts      # the server (Claude Code starts it)
    bun modules/starfield-mcp/check.ts     # live check: every read tool against this Mac, prints live/partial/missing
    bun test modules/starfield-mcp         # fixture tests

| Tool | What | From |
|---|---|---|
| `starfield_status` | which servers and ports are up, and whether the app runs | the project's `Docs/health.json`, each port asked now |
| `starfield_attention` | the sky's events, ranked (filter by source, limit) | `GET 127.0.0.1:47137/api/attention` |
| `starfield_waiting` | waiting-on-you, open and waiting rows, priority first | the Parcel's `waiting.csv` |
| `starfield_designs` | design passes waiting, with local and tailnet links | `records/designs-pending.json`; pings the inbox (4377) |
| `starfield_sites` | live commit, smoke, health, gate, undeployed commits, a deploy waiting | `GET /api/sites`; `records/deploys/status.json` (partial) when ozo is down |
| `starfield_cloudflare` | Cloudflare Pages projects: live deployment, recent deployments (id, commit, when, production or preview, URL), custom domains with status; `project` to pick one | `GET /api/cloudflare` (the owner's narrow token stays in ozo's server); missing when ozo is down or not set up |
| `starfield_search` | every word across all of the above | the same |
| `starfield_open` | show a page (command, designs, browser, newtab, agents, promo, sites, cloudflare, streams) or a pass in the app | `open -g starfield://open?page=…` / `?pass=…` |

Every answer has `data`: `live`, `partial` (some sources down, and it says which) or `missing` (with why). Nothing is filled in when a server is down.

No tool deploys, rolls back, deletes a deployment, attaches a domain, archives, records a pick, changes DNS or reads a secret; those stay the owner's. Design archive addresses and deploy hashes are left out of answers. `starfield_open` never takes focus (`open -g`); the app needs the `starfield://` handler from the feature/starfield-apple branch.

Paths come from env (`OZO_HEALTH_FILE`, `OZO_WAITING_CSV`, `OZO_DESIGNS_PENDING`, `OZO_DEPLOYS_DIR`, `STARFIELD_PROJECT`) or the home folder.

Registered for Claude Code at user scope: `claude mcp add --scope user starfield -- bun <this folder>/main.ts`.
