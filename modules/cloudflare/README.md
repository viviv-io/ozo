# cloudflare

Cloudflare in starfield (`#/command/cloudflare`, a place beside Sites; dev build only). What used to take clicks
through Cloudflare's dashboard, from the Command center.

## The token (the owner makes it)

Cloudflare dashboard → My Profile → API Tokens → Create Token → **Custom token**:

| Permission | Why |
|---|---|
| Account › Cloudflare Pages › **Edit** | list projects, deployments, domains; roll back; delete a preview deployment; attach a domain |
| Account › Workers R2 Storage › **Read** | list buckets and lifecycle rules |
| Account › Account Settings › **Read** | list Web Analytics sites and their auto-install state |
| Zone › Zone › **Read** | find the viviv.io zone |
| Zone › DNS › **Read** | list its records (read only) |
| Account › Account Analytics › **Read** | Analytics: visits, pages, referrers, countries, devices, browsers, Core Web Vitals per site (Web Analytics) |
| Zone › Analytics › **Read** | Analytics: the viviv.io zone's requests, bandwidth, cache, status codes, top hosts and paths, threats |

- Account Resources: Include → the one account. Zone Resources: Include → Specific zone → viviv.io.
- Optional: Client IP Address Filtering, and a TTL.
- Optional: Account Settings › **Edit** instead of Read, only if the "Turn auto-install off" switch should work from
  starfield (Cloudflare's API accepts only Account Settings Write for that call, which is broader). Without it that
  one action shows Cloudflare's refusal; everything else works.

Store it (the owner types the value; it never goes in a file, a chat or a log):

    security add-generic-password -a "$USER" -s ozo-cloudflare-api -w
    security add-generic-password -a "$USER" -s ozo-cloudflare-account -w     # the 32-hex account id

The deploy pipeline uses wrangler's own login, a different credential; this module never reads it.

## How it works

- `api.ts`: one call = the token read from the Keychain (`security find-generic-password`), one HTTPS request to
  `api.cloudflare.com/client/v4`, the token dropped. Never logged, cached, written or sent to a page.
- `index.ts`: the overview (30 s cache, `?fresh=1` skips it) and the four changes. Answers carry only listed fields:
  no token, account id, zone id, env vars, analytics token or snippet.
- `routes.ts`: `GET /api/cloudflare` (this Mac, or its owner on the tailnet); `GET /api/cloudflare?demo=1` serves
  the recorded answers in `fixtures/responses.json` (made-up ids, changes off). The POSTs (`rollback`, `domain`,
  `delete`, `analytics-off`) answer only a page on this Mac: loopback peer, loopback Host, a loopback Origin that must
  be present, and the `X-Starfield-Confirm` header.

## Analytics (the Analytics tab, `#/command/cloudflare/analytics`, and the Command center's Site visits card)

`analytics.ts`, read only, through the GraphQL Analytics API (`POST /client/v4/graphql`, same token, read per call).
Dataset and field names were checked against the live schema by introspection (7 Dec 2026).

- **Sites:** one per Pages project (its custom domain on a viviv zone first, else its pages.dev host), plus any Web
  Analytics site on a viviv host no project claims. Web Analytics sites elsewhere are only counted. For a site with
  Web Analytics, `rumPageloadEventsAdaptiveGroups` by `siteTag` (account scope, bots out): visits, page views, an hourly
  (24 h) or daily (7 d, 30 d) series, top pages, referrers, countries, devices, browsers; and
  `rumWebVitalsEventsAdaptiveGroups`: LCP, INP and CLS at p75 with the share that is good (LCP and INP come in
  microseconds and are shown in ms).
- **Zone:** `httpRequests1hGroups` (24 h) or `httpRequests1dGroups`: requests, bandwidth, cached share, page views,
  threats, status classes, countries; `httpRequestsAdaptiveGroups` (eyeball traffic): top hosts (requests and visits,
  which also give each site its edge numbers) and paths; `firewallEventsAdaptiveGroups`: blocked or challenged by
  action. The adaptive lists are limited to the plan's window (read from `settings`), and say so ("last 3 days").
- **Missing permission:** Cloudflare answers `authz` per query; the answer then lists `needs` (the exact scope above)
  and the page shows it with "See it with demo data". A plan limit ("not on this plan") is said calmly, not an error.
- `GET /api/cloudflare/analytics?range=24h|7d|30d` (60 s cache per range, `?fresh=1`, `?demo=1` serves
  `fixtures/analytics.json`, made up, written by `tools/analytics-fixtures.ts`).
- Privacy: aggregates only. No IP, user agent string, ray id or visitor; paths lose query strings, email-like and
  id-like segments. Answers never carry the token, account id, zone id or a site tag. Cloudflare's messages (which can
  name the token's id and the zone id) are never passed on, only the permission they point at.
- The MCP tool `starfield_cloudflare` adds `analytics`: visits over 7 days and today per site, edge visits and
  requests, the zone's requests, cached share and threats, and which permission is missing.

Each Pages card starts with where the project is live: every active custom domain as a link, pending ones with their
status, then the pages.dev address and the live deployment's own address, each with Copy.

## Health (the Health tab, the place's first tab, laid out as the Site Rail (picked 7 Dec 2026): a rail of sites with a status dot each, the open site, then Needs a Look and the zone; on a phone Three Screens (picked 7 Dec 2026 from starfield-cloudflare-phone): Needs, Sites and Traffic behind maia-ui's BottomTabBar, one list per screen, each site an expander, everything else behind expanders; rail tabs for Health, Analytics, Pages, DNS, Web Analytics Setup and R2 are declared in `src/railMap.ts`; `GET /api/cloudflare/health`, `?fresh=1`, `?demo=1`)

`health.ts`, read only. It adds no Cloudflare call and no permission: it puts together three reads that already exist.
Every panel says where its numbers come from; a number that could not be read is shown as "—" with the reason, never
as zero and never filled in.

| Panel | Reads | Notes |
|---|---|---|
| Needs a look (attention list) | the panels below | failed build newer than live, failing smoke test, domain not active, Web Analytics off, zero edge visits, previews waiting for the owner's yes, commits not deployed; worst first |
| Live deploy age, Newest build | Pages overview: the project's live deployment and its 15 newest deployments | age in hours or days; "newest build" is the latest of any kind (a failed build is red here) |
| Failed builds | Pages overview | only failures newer than the live deployment; older ones stay on the timeline |
| Not deployed | Sites record (`modules/sites`, read-only git): commits the repo is past the live commit | "—" when the project is not tracked there, or the checkout is missing |
| Smoke test | Sites record: the newest smoke result on the live deployment | pass or fail, with its note |
| Preview vs production | Pages overview: newest successful preview against the live production deployment | same commit, newer or older; plus previews waiting (Sites record) |
| Domains and SSL | Pages overview: each custom domain's status and its certificate validation | |
| Web Analytics | Analytics read: whether the project's site has Web Analytics | off is an explicit row ("off, owner turns it on"); no visit numbers are invented |
| Edge visits | Analytics read: the zone's host table (7 days) | needs Zone › Analytics › Read; "—" when not read |
| Deployment timeline | Pages overview | newest ten |
| Zone, 7 days | Analytics read: requests, cached share, threats, bandwidth, a requests-per-day chart, top paths, countries, status codes | top paths are limited to the plan's window, said on the card |
| Cloudflare said not authorised | Analytics read | names the exact permission to add; nothing else changes |

Without the Sites record (demo data) the Sites-backed panels show "—" and say so.

## Changes (the page only, after the owner's click and a maia-ui ChangeConfirm naming the change)

| Change | Checks first | Recorded |
|---|---|---|
| Roll back a Pages project | the live deployment is still the one the page showed; the target is an earlier, finished production deployment | `rollback` event in `deploys.jsonl`; `status.json` live entry moves to it (`via: "rollback"`), and the pipeline's site gets `rollback`, which `deploy status` prints until the next approved deploy |
| Attach a custom domain | a real host name, not already on the project | `domain` event. DNS is not touched: it goes active once a CNAME points at `<project>.pages.dev` |
| Delete a deployment (permanent) | not production, not live, no branch alias (Cloudflare keeps the newest per alias); never `force` | `cloudflare` event, action `delete-deployment` |
| Web Analytics auto-install off | the site exists and auto-install is on | `cloudflare` event, action `analytics-auto-install-off` |

No DNS change and no token change from starfield. The MCP server (`starfield_cloudflare`) only reads.

Tests: `bun test modules/cloudflare` (recorded and made-up answers, no live calls).
