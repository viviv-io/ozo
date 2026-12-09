// The Streams page's routes (#/command/streams): dev server and station only. They pass each request on to the stream
// manager (station-virtual/run.ts serve, loopback port 5849), which holds the browsers and encoders so streams outlive
// a dev-server restart. This Mac only, unless station.json turns on "streams": { "tailnet": true } (see access.ts).
// Go live is never a plain request: the manager's gate wants the owner's typed answer to a challenge.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { readConfig } from '../broadcast/config';
import { APP } from '../library';
import { applyLivePlatforms, liveDests } from '../../station-virtual/config';
import { ozoStore } from '../../station-virtual/ozo';
import { hostAllowed, originAllowed, tailnetName } from './access';
import { pilot } from '../broadcast/pilot';

export const MANAGER = `http://127.0.0.1:${Number(process.env.OZO_STREAMS_PORT ?? 5849)}`;
const sh = (args: string[]) => { try { const r = Bun.spawnSync(args, { stdout: 'pipe', stderr: 'ignore', cwd: APP }); return r.exitCode === 0 ? new TextDecoder().decode(r.stdout) : ''; } catch { return ''; } };
const TAILSCALE = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
const tailscaleBin = () => Bun.which('tailscale') ?? TAILSCALE.find((p) => existsSync(p)) ?? null;

async function ask(path: string, init?: RequestInit): Promise<Response | null> {
  try { return await fetch(MANAGER + path, { ...init, signal: AbortSignal.timeout(15_000) }); } catch { return null; }
}
let starting = 0;

export async function routes({ req, p, m, url }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/streams')) return null;
  const tailnet = readConfig().streams.tailnet;
  if (!hostAllowed(url.hostname, tailnet)) return fail(tailnet ? 'this Mac or its tailnet only' : 'this Mac only (turn on "streams": { "tailnet": true } in station.json for the tailnet)', 403);
  // Go live only from this Mac: the tailnet may watch and steer tests, never send a stream out
  if (/\/live(\/prepare)?$/.test(p) && !hostAllowed(url.hostname, false)) return fail('Go live works on this Mac only', 403);
  // Jam on air (kekek's notes to a stream's page): this Mac only, like Go live; notes only (the manager checks the shape)
  if (/^\/api\/streams\/[^/]+\/jam$/.test(p) && !hostAllowed(url.hostname, false)) return fail('jam on air works on this Mac only', 403);
  if (m !== 'GET') {
    if (!originAllowed(req.headers.get('origin'), url.hostname, tailnet)) return fail('not from this page', 403);
    if (m !== 'DELETE' && !(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
  }

  // where to open this page from a phone: this Mac's tailnet name, read now (never written down)
  if (p === '/api/streams/link' && m === 'GET') {
    const bin = tailscaleBin(), name = bin ? tailnetName(sh([bin, 'status', '--json'])) : null;
    const port = url.port || '5847';
    return json({ tailnet, name, url: name ? `http://${name}:${port}/#/command/streams` : null, why: !bin ? 'Tailscale is not installed' : !name ? 'Tailscale is not running' : !tailnet ? 'off in station.json ("streams": { "tailnet": true } turns it on)' : null });
  }
  // start the manager when it isn't running (it keeps running when the dev server restarts)
  if (p === '/api/streams/manager' && m === 'POST') {
    if (await ask('/streams')) return json({ ok: true, say: 'the manager is already running' });
    if (Date.now() - starting < 10_000) return json({ ok: true, say: 'starting…' });
    starting = Date.now();
    const log = join(APP, 'data', 'broadcast', 'streams-manager.log');
    Bun.spawn(['/bin/sh', '-c', 'nohup "$BUN" station-virtual/run.ts serve >>"$LOG" 2>&1 &'], { cwd: APP, env: { ...process.env, BUN: process.execPath, LOG: log }, stdout: 'ignore', stderr: 'ignore' });
    return json({ ok: true, say: 'starting the manager…' });
  }
  if (p === '/api/streams' && m === 'GET') {
    const r = await ask('/streams');
    const dirty = sh(['git', 'status', '--porcelain', '--', '.']).split('\n').filter(Boolean).length;
    if (!r) return json({ manager: false, rows: [], problems: [], gpu: null, build: sh(['git', 'rev-parse', '--short=10', 'HEAD']).trim(), dirty, ready: null });
    return json({ manager: true, dirty, ...(await r.json()) });
  }
  // Platform destinations (Twitch / YouTube / Kick): write virtual.json here so Go live picks them up without a
  // manager code reload. An encode already running keeps its relays until Stop → Go live again.
  const destHit = p.match(/^\/api\/streams\/([^/]+)\/destinations$/);
  if (destHit && m === 'POST') {
    if (!hostAllowed(url.hostname, false)) return fail('platform destinations work on this Mac only', 403);
    let body: { platforms?: unknown };
    try { body = await req.json(); } catch { return fail('send JSON', 400); }
    const platforms = body.platforms;
    if (!Array.isArray(platforms) || !platforms.every((x) => typeof x === 'string')) return fail('platforms must be a list of twitch / youtube / kick', 400);
    const id = destHit[1]!;
    const store = ozoStore();
    const { streams } = store.read();
    const cur = streams.find((s) => s.id === id);
    if (!cur) return fail(`no stream ${id}`, 404);
    const { spec: drafted, problem } = applyLivePlatforms(cur, platforms);
    if (problem) return fail(problem, 409);
    const v = store.validate(drafted);
    if (!v.spec) return fail(v.problem ?? 'not a valid stream', 409);
    store.write(streams.map((s) => (s.id === id ? v.spec! : s)));
    pilot.touch('streams');
    const live = await ask(`/streams/${id}/log`); // manager may be mid-live; destinations still apply next gate
    void live;
    const mode = await (async () => {
      const r = await ask('/streams');
      if (!r) return null;
      const rows = (await r.json() as { rows?: { spec: { id: string }; status?: { mode?: string } | null }[] }).rows ?? [];
      return rows.find((x) => x.spec.id === id)?.status?.mode ?? null;
    })();
    const plats = liveDests(v.spec);
    const say = mode === 'live'
      ? `${id} platforms saved: ${plats.join(' + ')} (applies on the next Go live — Stop first)`
      : `${id} goes live to ${plats.join(' + ')}`;
    return json({ ok: true, spec: v.spec, say, platforms: plats, appliesNextGoLive: mode === 'live' });
  }
  // everything else goes to the manager as it is (thumbnails come back as JPEG)
  const rest = p.slice('/api/streams'.length) || '';
  // changing what a stream shows or plays, or an owner line to it, is steering: the autopilot hands control back
  if (m === 'POST' && /^\/[^/]+\/(set|owner)$/.test(rest)) pilot.touch('streams');
  const r = await ask(`/streams${rest}`, { method: m, headers: m === 'GET' || m === 'DELETE' ? {} : { 'content-type': 'application/json' }, body: m === 'GET' || m === 'DELETE' ? undefined : await req.text() });
  if (!r) return fail('the stream manager is not running', 503);
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store', ...(r.headers.get('x-frame-at') ? { 'x-frame-at': r.headers.get('x-frame-at')! } : {}) } });
}
