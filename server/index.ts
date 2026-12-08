// ozo's server: composes the modules' routes. Bun on 127.0.0.1 (port in brand.json), loopback only.
// It reads catalogs and folders, runs the project's own tools and nothing else, and talks to Ollama and an optional file index.
// It never moves or deletes a library file itself.

import '../modules/legacy/env'; // old codename names still work (retired 6 Dec 2026)
import { existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import BRAND from '../brand.json';
import { AI, CEILING, DEV, MODE, NET, STATION, allows, features, guardFetch, leftOut, loopback } from '../modules/mode';
import { settings } from '../modules/settings';
import { fail, json, type Ctx } from './http';
import { APP, SANDBOX, STAGING, listDir, readCatalog } from '../modules/library';
import { ideas, latestSession, projects } from '../modules/projects';
import { reviewQueue } from '../modules/review/routes';
import * as fileIndex from '../modules/file-index';
import { plugin } from '../modules/plugin';
import { routes as library } from '../modules/library/routes';
import { routes as runner } from '../modules/runner/routes';
import { routes as review } from '../modules/review/routes';
import { routes as projectRoutes } from '../modules/projects/routes';
import { routes as tidy } from '../modules/tidy/routes';
import { routes as agents } from '../modules/agents/routes';
import { routes as fileIndexRoutes } from '../modules/file-index/routes';
import { routes as holo } from '../modules/holo/routes';
import { routes as tags } from '../modules/tags/routes';
import { routes as meld } from '../modules/meld/routes';
import { routes as docs } from '../modules/docs/routes';
import { routes as palette } from '../modules/palette/routes';
import { routes as credits } from '../modules/credits/routes';
import { routes as songs } from '../modules/songs/routes';
import { routes as settingsRoutes } from '../modules/settings/routes';
import { routes as experimentalRoutes } from '../modules/folof/routes';
import { routes as generate } from '../modules/generate/routes';
import { routes as progress } from '../modules/progress/routes';
import { routes as command } from '../modules/command/routes';
import { routes as privacy } from '../modules/privacy/routes';
import { routes as livelink, ensure as startLiveLink } from '../modules/livelink/routes';
import { routes as sampler } from '../modules/synths/sampler/server/routes';
import { routes as pipip } from '../modules/pipip/routes';
import { routes as push2 } from '../modules/push2/routes';
import { cachedCheckout } from '../modules/checkout';
import type * as BroadcastRoutes from '../modules/broadcast/routes';

const PORT = Number(process.env.OZO_PORT ?? BRAND.port);
guardFetch(settings().ollama);
const DIST = join(APP, 'dist', STATION ? 'station' : MODE);
/** Project links that can open in this mode (no internet pages in offline and no-agent). */
const links = () => (plugin.links ?? []).filter((l) => { try { return NET || loopback(new URL(l.url).hostname); } catch { return false; } });
const MODULES = [command, settingsRoutes, experimentalRoutes, library, runner, review, projectRoutes, tidy, agents, fileIndexRoutes, holo, tags, meld, docs, palette, credits, songs, generate, livelink, sampler, pipip, push2];
// Dev-only routes: Progress (agents at work, merges, checklist) and Privacy audits (Umbra's reports) exist only on the
// dev server, never with a built flavour.
if (DEV) MODULES.push(progress, privacy);
// Broadcast (the station): dev server or --station only, loopback only; loaded only then, so a public server never
// even imports it.
const broadcast: typeof BroadcastRoutes | null = DEV || STATION ? await import('../modules/broadcast/routes') : null;
// The Streams page's cards on Broadcast's routes go first through Stream from (the picked station's server) and the
// owner's devices on the tailnet when station.json allows them (modules/streams `steer`); anything else falls through.
if (broadcast) MODULES.push((await import('../modules/streams/routes')).steer, broadcast.routes);
// Feature timeline (#/command/timeline): dev server only, loopback only, read only; a public server never imports it.
const timeline: typeof import('../modules/timeline/routes') | null = DEV ? await import('../modules/timeline/routes') : null;
if (timeline) MODULES.push(timeline.routes);
// Records (#/command/records): dev server only, loopback only, read only; secrets show only as their Keychain service.
const records: typeof import('../modules/records/routes') | null = DEV ? await import('../modules/records/routes') : null;
if (records) MODULES.push(records.routes);
// Scripts (#/command/scripts): dev server only, loopback only; runs only exact read-only commands from the registry.
const scripts: typeof import('../modules/scripts/routes') | null = DEV ? await import('../modules/scripts/routes') : null;
if (scripts) MODULES.push(scripts.routes);
// Docs counts (the Command center's docs card): dev server only, loopback only, read only; asks the docs app on this Mac.
const docsPublic: typeof import('../modules/docs-public/routes') | null = DEV ? await import('../modules/docs-public/routes') : null;
if (docsPublic) MODULES.push(docsPublic.routes);
// Build sizes (dev only): the Command center's Build sizes card.
const sizes: typeof import('../modules/sizes/routes') | null = DEV ? await import('../modules/sizes/routes') : null;
if (sizes) MODULES.push(sizes.routes);
// Health (#/command/health and the VS Code health view): dev server only, loopback only, read only; ports, states and counts.
const healthAll: typeof import('../modules/health/routes') | null = DEV ? await import('../modules/health/routes') : null;
if (healthAll) MODULES.push(healthAll.routes);
// Performance HUD machine readings (CPU, load, memory, GPU, running streams): dev server only, loopback only, GET only.
const hudRoutes: typeof import('../modules/hud/server') | null = DEV ? await import('../modules/hud/server') : null;
if (hudRoutes) MODULES.push(hudRoutes.routes);
// Site PIN (#/command, the Site PIN card): dev server only, loopback only; reads and resets the private sites' PIN in
// the Keychain. A public server never imports it.
const sitePin: typeof import('../modules/site-pin/routes') | null = DEV ? await import('../modules/site-pin/routes') : null;
if (sitePin) MODULES.push(sitePin.routes);
// Capture (#/instruments and every engine demo): stages look-back captures into Staging; dev server only, loopback only.
const captureRoutes: typeof import('../modules/capture/server') | null = DEV ? await import('../modules/capture/server') : null;
if (captureRoutes) MODULES.push(captureRoutes.routes);
// bilib, the library builder (Library > Build): model names in AI flavours; Staging and never-distribute on the dev server.
MODULES.push((await import('../modules/library-builder/server')).routes);
// ozo fm: its playlists for the command centre and remote control, and taste rows on keep and love (dev server only).
if (DEV) MODULES.push((await import('../modules/ozo-fm/server')).routes);
// Tailnet name (phone links on the Command center): dev server only; read at runtime, see modules/tailnet.
if (DEV) MODULES.push((await import('../modules/tailnet')).routes);
// Streams (#/command/streams): the virtual stream manager's page; dev server and station only, this Mac only unless
// station.json opts the tailnet in. A public server never imports it.
const streamsRoutes: typeof import('../modules/streams/routes') | null = DEV || STATION ? await import('../modules/streams/routes') : null;
if (streamsRoutes) MODULES.push(streamsRoutes.routes);
// Promo (#/command/promo, the marketing section) and hypership's quick links: dev server only. Reads answer
// this Mac and its owner on the tailnet; running the promo command and opening Finder are this Mac only.
const promoRoutes: typeof import('../modules/promo/routes') | null = DEV ? await import('../modules/promo/routes') : null;
if (promoRoutes) MODULES.push(promoRoutes.routes);
// Sites (#/command/sites): what's live on each site, the deploy history and the pipeline, from the deploy agent's
// records. Dev server only, GET only, read only, this Mac or its owner on the tailnet. A public server never imports it.
const sitesRoutes: typeof import('../modules/sites/routes') | null = DEV ? await import('../modules/sites/routes') : null;
if (sitesRoutes) MODULES.push(sitesRoutes.routes);
// Cloudflare (#/command/cloudflare): Pages projects, deployments, domains, DNS (read only), Web Analytics and R2 through
// the owner's narrow API token from the Keychain (server side only). Dev server only. Reads: this Mac or its owner on the
// tailnet; the four confirmed changes: the page on this Mac only. A public server never imports it.
const cloudflareRoutes: typeof import('../modules/cloudflare/routes') | null = DEV ? await import('../modules/cloudflare/routes') : null;
if (cloudflareRoutes) MODULES.push(cloudflareRoutes.routes);
// baton (#/command/baton): the agents' job queue (viviv-io/baton issues, hand-offs, briefs) through the owner's own gh
// login, cached 60 s. Dev server only. Reads: this Mac or its owner on the tailnet; re-label and comment: the page on
// this Mac only, behind a confirm. A public server never imports it.
const batonRoutes: typeof import('../modules/baton/routes') | null = DEV ? await import('../modules/baton/routes') : null;
if (batonRoutes) MODULES.push(batonRoutes.routes);
// Station source (#/command/station-source): which ozo checkout the station Mac's standby runs, and moving it (over ssh,
// tools/station-source.sh). Dev server only. Reads: this Mac or its owner on the tailnet; prepare, switch, back and
// restart: the page on this Mac only, behind a confirm. A public server never imports it.
const stationSourceRoutes: typeof import('../modules/station-source/routes') | null = DEV ? await import('../modules/station-source/routes') : null;
if (stationSourceRoutes) MODULES.push(stationSourceRoutes.routes);
// Approve inbox (top of the Command center): what needs the owner's yes, with a button each. Dev server only. Reads: this Mac
// or its owner on the tailnet; agents post asks from this Mac; decide and merge need the page's own click and a nonce.
const inboxRoutes: typeof import('../modules/inbox/routes') | null = DEV ? await import('../modules/inbox/routes') : null;
if (inboxRoutes) MODULES.push(inboxRoutes.routes);
const stationRoutes: typeof import('../modules/station/routes') | null = DEV ? await import('../modules/station/routes') : null;
if (stationRoutes) MODULES.push(stationRoutes.routes);
// fetef (#/command/fetef and the overlay): its server index (sounds, captures, fm, loves, passes, servers) and docs search;
// dev server only, read only, this Mac or its owner on the tailnet. A public server never imports it.
const fetefRoutes: typeof import('../modules/fetef/server') | null = DEV ? await import('../modules/fetef/server') : null;
if (fetefRoutes) MODULES.push(fetefRoutes.routes);
// Web stuff rail (the Command center's card): the docked tabs shared with starfield's floating browser
// (~/.config/ozo/web-rail.json). Dev server only, this Mac or its owner on the tailnet. A public server never imports it.
const webRailRoutes: typeof import('../modules/web-rail/routes') | null = DEV ? await import('../modules/web-rail/routes') : null;
if (webRailRoutes) MODULES.push(webRailRoutes.routes);
// Previews (the Browser place's Preview Bench): each site's preview server, with Start and Stop from previews.json. Dev server only.
const previewRoutes: typeof import('../modules/previews/routes') | null = DEV ? await import('../modules/previews/routes') : null;
if (previewRoutes) MODULES.push(previewRoutes.routes);
// Start voice queue (the Command center's top card): what's left in the voice queue (counts only), and a press that opens
// a Claude Code session with /voice-queue. Dev server only. Reads: this Mac or its owner on the tailnet; the start: the
// page on this Mac only (loopback, Host and Origin, X-Starfield-Confirm). A public server never imports it.
const voiceQueueRoutes: typeof import('../modules/voice-queue/routes') | null = DEV ? await import('../modules/voice-queue/routes') : null;
if (voiceQueueRoutes) MODULES.push(voiceQueueRoutes.routes);
// The Command Center's Card Board reads (last voice queue fingerprint, design passes waiting). Dev server only, read only.
const commandBoardRoutes: typeof import('../modules/command-board/routes') | null = DEV ? await import('../modules/command-board/routes') : null;
if (commandBoardRoutes) MODULES.push(commandBoardRoutes.routes);

function overview() {
  const staging = readCatalog('staging'), pool = readCatalog('pool');
  const by = (k: string) => staging.rows.reduce<Record<string, number>>((m, r) => { m[r[k] || '—'] = (m[r[k] || '—'] ?? 0) + 1; return m; }, {});
  const queue = reviewQueue();
  const ps = projects();
  const id = ideas();
  const session = latestSession();
  const handoffs = listDir(join(STAGING, 'Handoffs')).filter((f) => f.name.endsWith('.md')).slice(-5).reverse();
  return {
    staging: { total: staging.rows.length, byStatus: by('status'), byKind: by('kind'), waiting: staging.rows.filter((r) => r.status === 'waiting').length },
    pool: { total: pool.rows.length, byType: pool.rows.reduce<Record<string, number>>((m, r) => { m[r.type] = (m[r.type] ?? 0) + 1; return m; }, {}) },
    review: { waiting: queue.reduce((a, b) => a + b.items.length, 0), batches: queue.length, suggested: queue.reduce((a, b) => a + b.items.filter((i) => i.suggest).length, 0) },
    catalogs: Object.fromEntries(Object.keys(plugin.catalogs ?? {}).map((k) => [k, readCatalog(k).rows.length])),
    longform: readCatalog('longform').rows.length,
    projects: { total: ps.length, byStatus: ps.reduce<Record<string, number>>((m, p) => { m[p.status] = (m[p.status] ?? 0) + 1; return m; }, {}), recent: [...ps].sort((a, b) => b.modified - a.modified).slice(0, 6) },
    ideas: { open: id.open.length, latest: id.open.slice(-3) },
    session: session ? { name: session.name, modified: session.modified } : null,
    handoffs: handoffs.map((h) => ({ name: h.name, mtime: h.mtime })),
    links: links(),
  };
}

async function route(c: Ctx): Promise<Response> {
  if (c.p === '/api/health') return json({ ok: true, name: BRAND.name, project: SANDBOX || null, port: PORT, build: build() });
  if (c.p === '/api/brand') return json(BRAND);
  if (DEV && c.p === '/api/checkout') { const v = cachedCheckout(c.q.get('commit'), c.q.get('path'), c.q.get('repo')); return v ? json(v) : fail('no such checkout here', 404); }   // the apps' branch@commit stamp
  if (c.p === '/api/plugin') return json({ name: plugin.name ?? null, links: links(), batch: Boolean(plugin.batch) && allows('paid') && NET, fileIndex: fileIndex.available() });
  if (c.p === '/api/mode') return json({ mode: MODE, ceiling: CEILING, net: NET, ai: AI, features: features.map((f) => ({ ...f, in: !leftOut().includes(f) })), leftOut: leftOut() });
  if (!SANDBOX && c.p !== '/api/settings' && !c.p.startsWith('/api/livelink')) return fail('no project yet: open Setup', 409);
  if (c.p === '/api/overview') return json(overview());
  for (const r of MODULES) { const res = await r(c); if (res) return res; }
  return fail('no such endpoint', 404);
}

/** Which UI build is on disk: the page compares it with the one it loaded and offers the newer one at the next stop. */
const build = () => { try { return statSync(join(DIST, 'index.html')).mtimeMs; } catch { return 0; } };

function staticFile(url: URL): Response | null {
  if (!existsSync(DIST)) return null;
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || !extname(p)) p = p.startsWith('/holo') ? '/holo-lab.html' : '/index.html';
  const abs = join(DIST, p);
  if (!abs.startsWith(DIST) || !existsSync(abs)) return null;
  // HTML is never cached (it names the hashed bundles); the bundles can be cached forever.
  return new Response(Bun.file(abs), { headers: { 'Cache-Control': p.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable' } });
}

const server = Bun.serve({
  hostname: '127.0.0.1', port: PORT, idleTimeout: 255,
  websocket: broadcast?.websocket ?? { message() { /* no sockets without broadcast */ } },
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (broadcast?.upgrade(req, srv, url)) return undefined as unknown as Response;
    if (url.pathname.startsWith('/api/')) {
      try { return await route({ req, url, p: url.pathname, q: url.searchParams, m: req.method, ip: srv.requestIP(req)?.address }); } catch (e) { return fail(e, 500); }
    }
    // On the dev server the built UI in dist/ goes stale (it once showed the old name for a day): pages go to the Vite
    // dev server on 5847 instead, on the same host (127.0.0.1 or the tailnet name), so the app shown is always current.
    if (DEV && req.method === 'GET' && (url.pathname === '/' || !extname(url.pathname))) {
      const host = (req.headers.get('x-forwarded-host') ?? url.host).replace(/:\d+$/, '');
      const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
      return Response.redirect(`${proto}://${host}:5847${url.pathname}${url.search}`, 302);
    }
    return staticFile(url) ?? new Response(`run \`bun run build:${MODE}\` first, or use \`bun run dev\` (http://127.0.0.1:5847).`, { status: 404 });
  },
});
// Live link: hears the ozo Link device in Live over UDP on 127.0.0.1 (every flavour; loopback only).
void startLiveLink();
broadcast?.startRemote();
console.log(`${BRAND.name} on http://${server.hostname}:${server.port}  (mode: ${MODE}${DEV ? ', dev' : ''}${STATION ? ', station' : ''}; project: ${SANDBOX || 'none yet'})`);
process.on('SIGTERM', () => { fileIndex.close(); process.exit(0); });
process.on('SIGINT', () => { fileIndex.close(); process.exit(0); });
