// The station's routes. Only on the dev server (--dev) or a station (--station); never in a built public flavour.
// Loopback only, except the opt-in remote listener (station.json "remote"), which answers just two things to the
// addresses on its allow-list: the status (read-only) and Stop, which needs the token kept in the Keychain.
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import type { Server, ServerWebSocket, WebSocketHandler } from 'bun';
import { body, fail, json, type Ctx } from '../../server/http';
import { APP, SANDBOX } from '../library';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { VirtualStatus } from '../../station-virtual/config';
import { loopback } from '../mode';
import { allowed, readConfig } from './config';
import { Feed, tool } from './feed';
import { readSecret, SERVICES } from './keychain';
import type { ScreenCard } from './layout';
import { lookRows } from './looks';
import { stationLooks } from '../folof/presets';
import { Station, type PageConn } from './station';
import { uploadPlan } from './radio';
import { chatRoutes, makeController } from './chat/routes';
import type { ChatController } from './chat/controller';
import { BlendStore } from './blend';
import { steeredBlend } from './autopilot';
import { pilot, pilotRoutes } from './pilot';
import { ownMixInstruments, stationInstrumentPatch } from './stationInstruments';
import { SoundStore } from './soundStore';
import { voiceCatalog, voiceName } from '../ozo-fm/leadPick';

const DATA = join(APP, 'data', 'broadcast');
const G = globalThis as unknown as { __ozoSound?: SoundStore; __ozoStation?: Station; __ozoFeed?: Feed | null; __ozoChat?: ChatController; __ozoBlend?: BlendStore; __ozoStationTimer?: ReturnType<typeof setInterval>; __ozoRemote?: Server<undefined>[] };
const feed = (G.__ozoFeed ??= SANDBOX ? new Feed(SANDBOX) : null);
// Viewers' !look: Holo's on-air looks, then folof's loved ones (`folof:<id>`; ours, so always on air).
const onAirLooks = () => [...(feed ? lookRows(feed.cat).filter((r) => r.onAir).map((r) => ({ id: r.id, name: r.name })) : []), ...stationLooks()];
// the genre blend (blend.ts): saved in data/broadcast/blend.json, changed live from the dashboard
const BLEND_FILE = join(DATA, 'blend.json');
const readJson = (f: string): unknown => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
export const blend = (G.__ozoBlend ??= new BlendStore(readJson(BLEND_FILE), (s) => { try { mkdirSync(DATA, { recursive: true }); writeFileSync(BLEND_FILE, JSON.stringify(s, null, 2) + '\n'); } catch (e) { station.log.add('warn', `blend: could not save (${(e as Error).message})`); } }));
// the stream's sound (sound.ts, the stream cockpit): saved in data/broadcast/sound.json, liked mixes beside it
const SOUND_FILE = join(DATA, 'sound.json'), LIKES_FILE = join(DATA, 'sound-likes.json');
const saveJson = (f: string, v: unknown, what: string) => { try { mkdirSync(DATA, { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); } catch (e) { station.log.add('warn', `${what}: could not save (${(e as Error).message})`); } };
export const sound = (G.__ozoSound ??= new SoundStore(readJson(SOUND_FILE), readJson(LIKES_FILE), (s) => saveJson(SOUND_FILE, s, 'sound'), (l) => saveJson(LIKES_FILE, l, 'sound likes')));
// A new station puts its own instruments back (the cockpit's last mix does not carry over).
pilot.onTuned = (id) => { const patch = id ? stationInstrumentPatch(id) : ownMixInstruments(); if (patch) sound.set(patch); };
/** The lead voices the cockpit can offer (leadPick's catalog), pipip first. */
const leadVoices = () => [{ id: 'pipip', name: 'pipip · chip', engine: 'chip' }, ...voiceCatalog().map((v) => ({ id: v.id, name: voiceName(v), engine: v.engine }))];
export const chat = (G.__ozoChat ??= makeController({ genreVote: (u, g) => blend.vote(u, g), looks: onAirLooks, songs: () => (feed?.onAir() ?? []).map((t) => ({ id: t.id, title: t.title })), dataDir: DATA, ownerMods: () => readConfig().chat.ownerMods, onOwner: (kind) => pilot.touch(`chat !${kind}`), stationPick: (id) => pilot.tune(id, 'chat'), tuned: () => pilot.tuned?.id ?? null, reply: (platform, text) => { if (platform === 'twitch') chat.twitch?.say(text); }, theme: () => feed?.cat.settings.overlay.theme ?? 'D' }));
export const station = (G.__ozoStation ??= new Station({ dataDir: DATA, config: () => readConfig(), feed, secret: (s) => readSecret(s), ffmpeg: () => tool('ffmpeg'), chat }));

let lastScan = 0;
const scanSoon = () => { if (feed && Date.now() - lastScan > 60_000) { lastScan = Date.now(); void feed.scan().catch((e) => station.log.add('warn', `feed scan: ${(e as Error).message}`)); } };
if (G.__ozoStationTimer) clearInterval(G.__ozoStationTimer);
// a theme chat voted for (or the owner picked) is kept: it becomes the saved theme
let themeSeen = 0;
const keepTheme = () => { const fx = chat.effects(); if (fx.themeSeq !== themeSeen) { themeSeen = fx.themeSeq; if (fx.theme && feed && feed.cat.settings.overlay.theme !== fx.theme) { feed.setSettings({ overlay: { theme: fx.theme } as never }); station.log.add('info', `overlay theme ${fx.theme}, picked in chat`); } } };
G.__ozoStationTimer = setInterval(() => { station.tick(); try { chat.tick(); keepTheme(); } catch (e) { station.log.add('warn', `chat: ${(e as Error).message}`); } scanSoon(); }, 1000);

const looks = () => ({ monetised: feed?.cat.settings.monetised ?? true, looks: feed ? lookRows(feed.cat) : [] });

function feedView() {
  if (!feed) return null;
  const last = new Map<string, number>(); for (const p of feed.cat.plays) last.set(p.id, Math.max(p.t, last.get(p.id) ?? 0));
  return { settings: feed.cat.settings, tracks: feed.list().map((t) => ({ ...t, eligible: feed.eligible(t), lastPlayed: last.get(t.id) ?? null })), inbox: 'Broadcast/Inbox/', scanning: feed.scanning, lastScan: feed.lastScan, ffmpeg: Boolean(tool('ffmpeg')) };
}

export async function routes({ req, p, q, m, url }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/broadcast')) return null;
  if (!loopback(url.hostname)) return fail('loopback only', 403);
  if (p === '/api/broadcast/frame' && m === 'POST') {
    const o = req.headers.get('origin');
    if (req.headers.get('content-type') !== 'image/jpeg') return fail('send a JPEG', 415);
    if (o) { try { if (!loopback(new URL(o).hostname)) return fail('loopback pages only', 403); } catch { return fail('bad origin', 403); } }
    const b = new Uint8Array(await req.arrayBuffer());
    if (b.byteLength > 2_000_000) return fail('too big', 413);
    station.frame = { t: Date.now(), jpeg: b };
    return json({ ok: true });
  }
  // the autopilot answers loopback pages on other ports too (the starfield folof dashboard)
  const ap = await pilotRoutes({ req, p, m });
  if (ap) return ap;
  // no cross-site writes: a POST must be JSON (so a browser asks first) from a loopback page
  if (m !== 'GET') {
    const o = req.headers.get('origin');
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return fail('send JSON', 415);
    if (o) { try { if (!loopback(new URL(o).hostname)) return fail('loopback pages only', 403); } catch { return fail('bad origin', 403); } }
  }
  const cfg = readConfig();
  if (p === '/api/broadcast/status') return json(station.status());
  if (p === '/api/broadcast/start' && m === 'POST') {
    const b = await body(req);
    try { station.start({ sink: (b.sink as 'test' | 'file' | 'youtube' | 'twitch' | 'both') ?? 'test', radio: b.radio === undefined ? undefined : Boolean(b.radio) }); return json({ ok: true }); } catch (e) { return fail(e, 409); }
  }
  if (p === '/api/broadcast/stop' && m === 'POST') { station.stop('stopped from the dashboard'); return json({ ok: true }); }
  if (p === '/api/broadcast/next') return json(station.next());
  if (p === '/api/broadcast/screen') return json(station.screen());
  if (p === '/api/broadcast/sink' && m === 'POST') {
    const b = await body(req), id = typeof b.id === 'string' ? b.id.slice(0, 200) : '', label = typeof b.label === 'string' ? b.label.slice(0, 120) : '';
    if (!id) return fail('id: an audio output device id');
    station.setSink({ id, label }); return json(station.screen());
  }
  if (p === '/api/broadcast/monitor' && m === 'POST') { const b = await body(req); station.setMonitor(b.on === true); return json(station.screen()); }
  if (p === '/api/broadcast/card' && m === 'POST') {
    const b = await body(req);
    pilot.touch('card');
    try { station.setCard((b.card as ScreenCard | null) ?? null); return json(station.screen()); } catch (e) { return fail(e, 400); }
  }
  if (p === '/api/broadcast/looks' && m === 'GET') return json(looks());
  if (p === '/api/broadcast/looks' && m === 'POST') {
    if (!feed) return fail('no project', 409);
    const b = await body(req), row = lookRows(feed.cat).find((r) => r.id === b.id);
    if (!row) return fail('no such look', 404);
    if (row.cls === 'none') return fail(`${row.name} has no licence we hold: it can't go on air`, 409);
    feed.setLook(row.id, Boolean(b.onAir));
    station.log.add('info', `look ${row.name}: ${b.onAir ? 'on air' : 'off air'} (${row.licence})`);
    return json(looks());
  }
  if (p === '/api/broadcast/credits') return json({ since: station.credits.since, text: station.credits.text(), file: 'data/broadcast/credits.md' });
  if (p === '/api/broadcast/frame' && m === 'GET') return station.frame ? new Response(station.frame.jpeg as unknown as BodyInit, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Frame-Time': String(station.frame.t) } }) : fail('no frame yet', 404);
  // the genre blend: every page reads it once a second (?play=1: as the autopilot plays it, while it steers); the dashboard
  // changes it, and that is a touch
  if (p === '/api/broadcast/blend' && m === 'GET') { if (!q.get('play')) return json(blend.view()); pilot.tick(); const st2 = pilot.steering(); return json({ ...steeredBlend(blend.view(), pilot.settings, st2.who), autopilot: st2.who === 'autopilot' ? { folof: pilot.settings.folof, scenes: pilot.settings.scenes } : null, station: pilot.tuned?.id ?? null }); }
  if (p === '/api/broadcast/blend' && m === 'POST') { pilot.touch('blend'); const v = blend.set(await body(req)); station.log.add('info', `genre blend: ${v.settings.on ? 'evolving' : 'off'} · ${Object.keys(v.settings.weights).join(', ') || 'no genres'} · ${v.settings.minBars}-${v.settings.maxBars} bars`); return json(v); }
  if (p === '/api/broadcast/blend/next' && m === 'POST') { pilot.touch('blend'); return json(blend.next()); }
  if (p === '/api/broadcast/blend/now' && m === 'POST') {
    const b = await body(req), str = (x: unknown) => (typeof x === 'string' ? x.slice(0, 40) : null), n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    const by = b.by === 'blend' || b.by === 'owner' ? b.by : 'start';
    blend.report({ stream: str(b.stream) ?? 'station', genre: str(b.genre), held: n(b.held), hold: n(b.hold), by });
    return json({ ok: true });
  }
  // the stream's sound: every stream page reads it once a second (?seq: the change counter, so it applies only news);
  // the cockpit sends partial patches
  if (p === '/api/broadcast/sound' && m === 'GET') return json({ ...sound.get(), seq: sound.seq });
  if (p === '/api/broadcast/sound' && m === 'POST') { const s = sound.set(await body(req)); station.log.add('info', 'stream sound changed'); return json({ ...s, seq: sound.seq }); }
  if (p === '/api/broadcast/sound/voices' && m === 'GET') return json(leadVoices());
  if (p === '/api/broadcast/sound/like' && m === 'POST') {
    const b = await body(req), cur = blend.view(), rep = station.pageReport;
    const tuned = pilot.tuned?.id ?? null, now = cur.now.find((x) => x.stream === 'station') ?? cur.now[0];
    const engine = tuned || (cur.settings.on && cur.settings.engine === 'fm') ? 'fm' : 'generate';
    const l = sound.like({ station: tuned, genre: now?.genre ?? null, engine, look: rep?.look?.id ?? null, stream: now?.stream ?? 'station' }, b.note);
    station.log.add('info', `sound liked${tuned ? ` on ${tuned}` : ''}`);
    return json(l);
  }
  if (p === '/api/broadcast/sound/likes' && m === 'GET') return json(sound.likes());
  if (p.startsWith('/api/broadcast/sound/likes/') && m === 'DELETE') return sound.unlike(decodeURIComponent(p.slice('/api/broadcast/sound/likes/'.length))) ? json({ ok: true }) : fail('no such like', 404);
  // live strip meters: the stream page POSTs a few times a second; the cockpit GETs them for ChannelStrip
  if (p === '/api/broadcast/sound/meters' && m === 'GET') return json({ meters: sound.meters() });
  if (p === '/api/broadcast/sound/meters' && m === 'POST') {
    const b = await body(req);
    const meters = sound.setMeters(b && typeof b === 'object' && 'meters' in (b as object) ? (b as { meters: unknown }).meters : b);
    return json({ meters });
  }
  if (p.startsWith('/api/broadcast/chat')) return (await chatRoutes({ req, p, q, m, url }, chat)) ?? fail('no such endpoint', 404);
  if (p === '/api/broadcast/radio') return json({ dir: 'data/broadcast/radio (or station.json radio.dir)', upload: uploadPlan(cfg), enabled: cfg.radio.enabled });
  // the feed
  if (p === '/api/broadcast/feed') return feed ? json(feedView()) : fail('no project', 409);
  if (p === '/api/broadcast/feed/scan' && m === 'POST') { if (!feed) return fail('no project', 409); lastScan = Date.now(); const r = await feed.scan(); return json({ ...r, ...feedView() }); }
  if (p === '/api/broadcast/feed/track' && m === 'POST') {
    if (!feed) return fail('no project', 409);
    const b = await body(req);
    try { feed.set(String(b.id), b as never); return json(feedView()); } catch (e) { return fail(e, 404); }
  }
  if (p === '/api/broadcast/feed/settings' && m === 'POST') { if (!feed) return fail('no project', 409); feed.setSettings((await body(req)) as never); return json(feedView()); }
  // other stations (from station.json): the server asks them, so the page never talks to another machine
  // the virtual station's streams (station-virtual/run.ts writes this every 2 s while it runs)
  if (p === '/api/broadcast/virtual') {
    try { const v = JSON.parse(readFileSync(join(DATA, 'virtual.json'), 'utf8')) as VirtualStatus; return json({ ...v, stale: Date.now() - v.updatedAt > 10_000 }); }
    catch { return json({ updatedAt: 0, mode: 'test', running: false, gpu: null, streams: [], stale: true }); }
  }
  if (p === '/api/broadcast/stations') return json(cfg.stations.map((s, i) => ({ i, name: s.name, url: s.url })));
  if (p === '/api/broadcast/remote' || p === '/api/broadcast/remote/stop') {
    const s = cfg.stations[Number(q.get('i'))];
    if (!s) return fail('no such station', 404);
    try {
      if (p.endsWith('/stop')) {
        if (m !== 'POST') return fail('POST', 405);
        const tok = readSecret(SERVICES.token);
        if (!tok) return fail(`no station token in the Keychain (${SERVICES.token})`, 409);
        const r = await fetch(new URL('/api/broadcast/stop', s.url), { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(4000) });
        return json({ ok: r.ok, status: r.status });
      }
      const r = await fetch(new URL('/api/broadcast/status', s.url), { signal: AbortSignal.timeout(4000) });
      return r.ok ? json(await r.json()) : fail(`station answered ${r.status}`, 502);
    } catch (e) { return fail(`station unreachable: ${(e as Error).message}`, 502); }
  }
  return fail('no such endpoint', 404);
}

// ---------- the WebSocket the page sends its chunks on ----------
export interface WsData { broadcast: true; page?: string; conn?: PageConn }
export const INGEST = '/api/broadcast/ingest';
/** Upgrade the ingest request (loopback, same machine page only). Returns true when it did. */
export function upgrade(req: Request, server: Server<WsData>, url: URL): boolean {
  if (url.pathname !== INGEST || !loopback(url.hostname)) return false;
  const origin = req.headers.get('origin');
  if (origin) { try { if (!loopback(new URL(origin).hostname)) return false; } catch { return false; } }
  return server.upgrade(req, { data: { broadcast: true, page: (url.searchParams.get('page') ?? '').replace(/[^a-z0-9]/g, '').slice(0, 8) } satisfies WsData });
}
export const websocket: WebSocketHandler<WsData> = {
  maxPayloadLength: 16 * 1024 * 1024,
  open(ws: ServerWebSocket<WsData>) { ws.data.conn = { id: ws.data.page || '?', send: (t) => { ws.send(t); }, close: (c, r) => ws.close(c, r) }; station.attach(ws.data.conn); },
  message(ws, msg) { const c = ws.data.conn!; if (typeof msg === 'string') station.message(c, msg); else station.chunk(c, new Uint8Array(msg)); },
  close(ws) { if (ws.data.conn) station.detach(ws.data.conn); },
};

// ---------- the opt-in remote listener ----------
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export function startRemote() {
  for (const s of G.__ozoRemote ?? []) s.stop(true);
  G.__ozoRemote = [];
  const cfg = readConfig();
  if (!cfg.remote.enabled) return;
  for (const host of cfg.remote.listen) {
    try {
      G.__ozoRemote.push(Bun.serve({
        hostname: host, port: cfg.remote.port,
        fetch(req, server) {
          const ip = server.requestIP(req)?.address ?? '';
          if (!allowed(ip, readConfig().remote.allow)) return new Response('not on the allow-list', { status: 403 });
          const u = new URL(req.url);
          if (u.pathname === '/api/broadcast/status' && req.method === 'GET') return json(station.publicStatus());
          if (u.pathname === '/api/broadcast/stop' && req.method === 'POST') {
            const tok = readSecret(SERVICES.token), got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
            if (!tok || !got || !same(tok, got)) return new Response('forbidden', { status: 403 });
            station.stop('stopped remotely'); return json({ ok: true });
          }
          return new Response('not here', { status: 404 });
        },
      }));
      station.log.add('info', `remote status listener on (port ${cfg.remote.port})`);
    } catch (e) { station.log.add('warn', `remote listener could not start: ${(e as Error).message}`); }
  }
}
