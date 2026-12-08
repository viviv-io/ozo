// The Streams page's routes (#/command/streams): dev server and station only. They pass each request on to a stream
// manager (station-virtual/run.ts serve), which holds the browsers and encoders so streams outlive a dev-server restart.
// Which manager: on the dev server, the station picked under Stream from (stations.ts, ~/.config/ozo/stream-stations.json),
// reached on this Mac or through an ssh tunnel to the other Mac; without that file, or on a station's own server, this
// Mac's (OZO_STREAMS_PORT, default 5849). The page's cards (tune in, auto blend, the autopilot, the genre blend, viewer
// commands, looks) go to the same station's server (`steer`).
// This Mac only, unless station.json turns on "streams": { "tailnet": true }, and then only the owner's own devices
// (access.ts `refuse`). Go live is never a plain request: the manager's gate wants the owner's typed answer to a
// challenge, it works from this Mac only, and it refuses while another station is live.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { localOrOwner, originHere, viaTailnet } from 'maia-ui/tailnet';
import BRAND from '../../brand.json';
import { fail, json, type Ctx } from '../../server/http';
import { readConfig } from '../broadcast/config';
import { APP } from '../library';
import { DEV } from '../mode';
import { refuse, tailnetName } from './access';
import { pilot } from '../broadcast/pilot';
import { ensureTunnel, liveElsewhere, picked, reach, readFrom, readStations, stationLive, switchPlan, writeFrom, type Station, type Stations } from './stations';

const LOCAL_MANAGER = `http://127.0.0.1:${Number(process.env.OZO_STREAMS_PORT ?? 5849)}`;
const OWN_PORT = Number(process.env.OZO_PORT ?? BRAND.port);
const sh = (args: string[]) => { try { const r = Bun.spawnSync(args, { stdout: 'pipe', stderr: 'ignore', cwd: APP }); return r.exitCode === 0 ? new TextDecoder().decode(r.stdout) : ''; } catch { return ''; } };
const TAILSCALE = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
const tailscaleBin = () => Bun.which('tailscale') ?? TAILSCALE.find((p) => existsSync(p)) ?? null;

/** The station list, on the dev server only (a station's own server always drives its own manager and Broadcast). */
const stations = (): Stations | null => (DEV ? readStations().list : null);
interface Target { station: Station | null; manager: string; server: string | null }
/** Where this request goes: the picked station's manager, and its server (null: this server answers itself). */
function target(list: Stations | null): Target {
  if (!list) return { station: null, manager: LOCAL_MANAGER, server: null };
  const s = picked(list, readFrom()), r = reach(s);
  return { station: s, manager: r.manager, server: !s.ssh && s.server === OWN_PORT ? null : r.server };
}

async function ask(base: string, path: string, init?: RequestInit): Promise<Response | null> {
  try { return await fetch(base + path, { ...init, signal: AbortSignal.timeout(15_000) }); } catch { return null; }
}
let starting = 0;

/** The access check for every Streams and steering route: null to go on, or the refusal. */
function guard({ req, url, m }: Ctx, tailnet: boolean): Response | null {
  const h = req.headers;
  const why = refuse(
    { hostname: url.hostname, method: m, origin: h.get('origin'), fetchSite: h.get('sec-fetch-site'), confirm: h.get('x-starfield-confirm'), viaTailnet: viaTailnet(h) },
    tailnet,
    { localOrOwner: tailnet && localOrOwner(url.hostname, h), originHere: tailnet && originHere(h.get('origin')) },
  );
  if (why) return fail(why, 403);
  if (m !== 'GET' && m !== 'DELETE' && !(h.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
  return null;
}
const fromTailnet = (c: Ctx) => viaTailnet(c.req.headers) || !/^(127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i.test(c.url.hostname);

/** Pass a request on, as it came (JSON or a thumbnail back). No Origin goes with it: the far side sees a loopback call. */
async function pass(base: string, path: string, { req, m }: Ctx): Promise<Response | null> {
  const plain = m === 'GET' || m === 'DELETE';
  const r = await ask(base, path, { method: m, headers: plain ? {} : { 'content-type': 'application/json' }, body: plain ? undefined : await req.text() });
  if (!r) return null;
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store', ...(r.headers.get('x-frame-at') ? { 'x-frame-at': r.headers.get('x-frame-at')! } : {}) } });
}

// ---------- the Streams page's cards on Broadcast's routes ----------
/** The Broadcast routes the Streams page's cards use: tune in, auto blend and the autopilot, the genre blend, viewer
 *  commands, the looks list. Everything else under /api/broadcast (keys, chat, the station's own controls) stays as it was. */
export const STEER = /^\/api\/broadcast\/(autopilot(\/(engage|touch))?|station|blend(\/next)?|chat\/(cheatsheet|show)|looks)$/;

/** Registered before Broadcast's routes. A loopback request for this server's own station falls through to them
 *  unchanged; one for another station's server, or one from the owner's device on the tailnet, is checked here and
 *  passed on over loopback. */
export async function steer(c: Ctx): Promise<Response | null> {
  if (!STEER.test(c.p)) return null;
  const t = target(stations()), remote = fromTailnet(c);
  if (!t.server && !remote) return null;
  const no = guard(c, readConfig().streams.tailnet); if (no) return no;
  if (t.station && t.server && !(await ensureTunnel(t.station))) return fail(`can't reach ${t.station.name}`, 503);
  const r = await pass(t.server ?? `http://127.0.0.1:${OWN_PORT}`, c.p + c.url.search, c);
  return r ?? fail(`${t.station?.name ?? 'the station'} is not answering`, 503);
}

export async function routes(c: Ctx): Promise<Response | null> {
  const { p, m, url } = c;
  if (!p.startsWith('/api/streams')) return null;
  const tailnet = readConfig().streams.tailnet;
  const no = guard(c, tailnet); if (no) return no;
  // Go live only from this Mac: the owner's devices may watch and steer, never send a stream out
  if (/\/live(\/prepare)?$/.test(p) && fromTailnet(c)) return fail('Go live works on this Mac only', 403);
  const list = stations(), t = target(list);

  // where to open this page from a phone or iPad: this Mac's tailnet name, read now (never written down)
  if (p === '/api/streams/link' && m === 'GET') {
    const bin = tailscaleBin(), name = bin ? tailnetName(sh([bin, 'status', '--json'])) : null;
    const port = url.port || '5847';
    return json({ tailnet, name, url: name ? `https://${name}:${port}/#/command/streams` : null, why: !bin ? 'Tailscale is not installed' : !name ? 'Tailscale is not running' : !tailnet ? 'off in station.json ("streams": { "tailnet": true } turns it on, for your own devices only)' : null });
  }

  // Stream from: the stations, which one the page drives, and what each has live
  if (p === '/api/streams/from' && m === 'GET') {
    if (!list) return json({ stations: [], from: null, default: null, why: readStations().why });
    const rows = await Promise.all(list.stations.map(async (s) => ({ id: s.id, name: s.name, here: !s.ssh, live: await stationLive(s) })));
    return json({ stations: rows, from: t.station!.id, default: list.default, why: null });
  }
  if (p === '/api/streams/from' && m === 'POST') {
    if (!list) return fail('no stations listed (~/.config/ozo/stream-stations.json)', 404);
    if (c.req.headers.get('x-starfield-confirm') !== '1') return fail('missing X-Starfield-Confirm header', 403);
    const b = (await c.req.json().catch(() => ({}))) as { to?: unknown; stopLive?: unknown };
    const to = list.stations.find((s) => s.id === b.to);
    if (!to) return fail('no such station', 404);
    const from = t.station!;
    const plan = switchPlan(from, to, await stationLive(from), b.stopLive === true);
    if (plan.why) return fail(plan.why, 409);
    // one machine live per stream key: the old station's live streams stop before the new one may go live
    for (const id of plan.stop) {
      const r = await ask(reach(from).manager, `/streams/${encodeURIComponent(id)}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!r?.ok) return fail(`couldn't stop ${id} on ${from.name}: nothing was switched`, 502);
    }
    const still = await stationLive(from);
    if (still === null || still.length) return fail(`${from.name} still reports ${still === null ? 'nothing (not answering)' : `live: ${still.join(', ')}`}: nothing was switched`, 502);
    if (!(await ensureTunnel(to))) return fail(`can't reach ${to.name}: nothing was switched`, 503);
    writeFrom(to.id);
    return json({ ok: true, from: to.id, stopped: plan.stop, say: `Streaming from ${to.name}${plan.stop.length ? ` (stopped ${plan.stop.join(', ')} on ${from.name})` : ''}. Going live stays yours.` });
  }

  if (t.station && !(await ensureTunnel(t.station))) {
    if (p === '/api/streams' && m === 'GET') return json({ manager: false, rows: [], problems: [`can't reach ${t.station.name}`], gpu: null, build: '', dirty: 0, ready: null, station: t.station.id });
    return fail(`can't reach ${t.station.name}`, 503);
  }
  // start the manager when it isn't running (this Mac's own only: a station's comes back with its login item)
  if (p === '/api/streams/manager' && m === 'POST') {
    if (await ask(t.manager, '/streams')) return json({ ok: true, say: 'the manager is already running' });
    if (t.station) return fail(`${t.station.name}'s manager runs from its login item (tools/station-standby.sh): restart it on the Station source page`, 409);
    if (Date.now() - starting < 10_000) return json({ ok: true, say: 'starting…' });
    starting = Date.now();
    const log = join(APP, 'data', 'broadcast', 'streams-manager.log');
    Bun.spawn(['/bin/sh', '-c', 'nohup "$BUN" station-virtual/run.ts serve >>"$LOG" 2>&1 &'], { cwd: APP, env: { ...process.env, BUN: process.execPath, LOG: log }, stdout: 'ignore', stderr: 'ignore' });
    return json({ ok: true, say: 'starting the manager…' });
  }
  if (p === '/api/streams' && m === 'GET') {
    const r = await ask(t.manager, '/streams');
    // the checkout's changes are this Mac's only when the page drives this Mac's own manager
    const dirty = t.station ? 0 : sh(['git', 'status', '--porcelain', '--', '.']).split('\n').filter(Boolean).length;
    if (!r) return json({ manager: false, rows: [], problems: [], gpu: null, build: t.station ? '' : sh(['git', 'rev-parse', '--short=10', 'HEAD']).trim(), dirty, ready: null, station: t.station?.id ?? null });
    return json({ manager: true, dirty, station: t.station?.id ?? null, ...(await r.json()) });
  }
  const rest = p.slice('/api/streams'.length) || '';
  // one station live per stream key: Go live refuses while another station has a stream live
  if (m === 'POST' && /\/live(\/prepare)?$/.test(rest) && list && t.station) {
    const others = await Promise.all(list.stations.filter((s) => s.id !== t.station!.id).map(async (s) => ({ id: s.id, name: s.name, live: await stationLive(s) })));
    const why = liveElsewhere(t.station.id, others);
    if (why) return fail(why, 409);
  }
  // changing what a stream shows or plays, or an owner line to it, is steering: the autopilot hands control back
  if (m === 'POST' && /^\/[^/]+\/(set|owner)$/.test(rest)) {
    if (!t.server) pilot.touch('streams');
    else void ask(t.server, '/api/broadcast/autopilot/touch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: 'streams' }) });
  }
  const r = await pass(t.manager, `/streams${rest}`, c);
  return r ?? fail('the stream manager is not running', 503);
}
