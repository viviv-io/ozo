// fetef's server half (dev server only; server/index.ts imports it under DEV). Everything here only reads.
//   GET /api/fetef/index[?v=]   the server-side entries (sounds, captures, kept moments, fm playlists, loves, design
//                               passes, servers), or { same: true } when the screen's copy is current
//   GET /api/fetef/docs?q=      docs search, asked of the docs app at query time (never copied into the index)
//   GET /api/fetef/designs      designs waiting for a pick (records/designs-pending.json), blocking first, then oldest
//   GET /api/fetef/servers      each service in Docs/health.json pinged now (short timeout, cached 20 s)
// All three answer this Mac or its owner on the tailnet only (modules/tailnet ownerHere). The index is built on the
// first ask and kept warm: a copy older than two minutes still answers at once while one rebuild runs behind it. No
// timers, no watchers: CPU stays quiet until someone searches. Text shaped like a key never enters the index.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fail, json, type Ctx } from '../../server/http';
import { SANDBOX, parseCsv } from '../library';
import { sounds } from '../library/sounds';
import { capturesDir } from '../settings';
import { ownerHere } from '../tailnet';
import { DOCS_ORIGIN } from '../docs-public/index';
import { loadCfg, ping } from '../services';
import { clean, fingerprint, scrub, type Entry } from './core';
import { readDesigns } from './designs';

/** The design-pass folder (the same default starfield's promo uses; OZO_DESIGN_PASS moves it). */
export const DESIGN_PASS = process.env.OZO_DESIGN_PASS ?? join(homedir(), 'singularity/viviv/personal/design-pass');
/** Where the fm page and the design-pass inbox live (both loopback; the screen swaps in the tailnet name for phones). */
export const FM_ORIGIN = process.env.OZO_FM_ORIGIN ?? 'http://127.0.0.1:5848';
export const PASS_INBOX = process.env.OZO_PASS_INBOX ?? 'http://127.0.0.1:4377';
/** The loves catalogue sits beside the design passes, in the parcels folder. */
export const TASTE_CSV = process.env.OZO_TASTE_CSV ?? join(dirname(DESIGN_PASS), 'parcels', 'taste', 'taste.csv');
/** Designs waiting for a pick (kept by the names agent beside the other setup records). */
export const DESIGNS_PENDING = process.env.OZO_DESIGNS_PENDING ?? join(dirname(DESIGN_PASS), 'records', 'designs-pending.json');
const HEALTH_FILE = () => process.env.OZO_HEALTH_FILE || join(SANDBOX, 'Docs/health.json');
const FM = join(import.meta.dir, '../ozo-fm');
const STALE_MS = 2 * 60_000;
const MAX_SOUNDS = 4000;

const readJson = <T>(p: string): T | null => { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; } };

export function soundEntries(): Entry[] {
  return sounds(['pool', 'staging', 'review', 'longform']).slice(0, MAX_SOUNDS).map((s) => ({
    id: `sound:${s.id}`, kind: 'sound' as const, title: s.name, area: s.pool, sub: [s.kind, s.bpm ? `${s.bpm} BPM` : '', s.key].filter(Boolean).join(' · '),
    words: `${s.tags.join(' ')} ${s.source} ${s.status}`, audio: `/api/audio?p=${encodeURIComponent(s.path)}`, path: s.path, route: `/library?q=${encodeURIComponent(s.name)}`,
    facts: [['Pool', s.pool], ['From', s.source], ['Kind', s.kind], ...(s.bpm ? [['Tempo', `${s.bpm} BPM`] as [string, string]] : []), ...(s.key ? [['Key', s.key] as [string, string]] : []), ...(s.seconds ? [['Length', `${s.seconds.toFixed(1)} s`] as [string, string]] : []), ...(s.tags.length ? [['Tags', s.tags.slice(0, 8).join(', ')] as [string, string]] : [])],
  }));
}

/** Captures kept with Keep (a sidecar JSON of kind "capture" beside each file). Shallow: the captures folder only. */
export function captureEntries(dir = capturesDir()): Entry[] {
  if (!existsSync(dir)) return [];
  const out: Entry[] = [];
  for (const f of readdirSync(dir)) {
    if (extname(f) !== '.json') continue;
    const j = readJson<{ kind?: string; source?: { name?: string }; preset?: string; key?: string; tempo?: number; seconds?: number; tags?: string[] }>(join(dir, f));
    if (j?.kind !== 'capture') continue;
    const stem = basename(f, '.json');
    const media = readdirSync(dir).find((x) => x.startsWith(stem + '.') && x !== f);
    out.push({
      id: `capture:${stem}`, kind: 'capture', title: stem, area: 'Captures', sub: [j.source?.name, j.preset, j.key, j.tempo ? `${j.tempo} BPM` : ''].filter(Boolean).join(' · '),
      words: (j.tags ?? []).join(' '), ...(media ? { audio: `/api/audio?root=captures&p=${encodeURIComponent(media)}`, path: `root:captures/${media}` } : {}),
      facts: [['From', j.source?.name ?? 'a tool'], ...(j.preset ? [['Preset', j.preset] as [string, string]] : []), ...(j.seconds ? [['Length', `${Math.round(j.seconds)} s`] as [string, string]] : [])],
    });
  }
  return out;
}

/** Kept moments that ship with ozo fm (moments/*.json). Opened in the fm page, which plays only on a click. */
export function momentEntries(dir = join(FM, 'moments')): Entry[] {
  if (!existsSync(dir)) return [];
  const out: Entry[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = readJson<unknown>(join(dir, f));
    const list = Array.isArray(j) ? j : [];
    for (const m of list as { id?: string; name?: string; savedAt?: string; seed?: number; info?: { genre?: string; key?: string; tempo?: number; layers?: string; meldName?: string } }[]) {
      if (!m?.id || !m.name) continue;
      out.push({
        id: `moment:${m.id}`, kind: 'moment', title: m.name, area: 'Kept moments', sub: [m.info?.layers, m.info?.meldName].filter(Boolean).join(' · ') || 'ozo fm',
        words: `${m.info?.genre ?? ''} ${m.info?.key ?? ''} fm`, url: `${FM_ORIGIN}/?moment=${encodeURIComponent(m.id)}`,
        facts: [['Genre', m.info?.genre ?? ''], ['Key', m.info?.key ?? ''], ['Tempo', m.info?.tempo ? `${m.info.tempo} BPM` : ''], ['Seed', String(m.seed ?? '')], ['Kept', (m.savedAt ?? '').slice(0, 10)]].filter(([, v]) => v) as [string, string][],
      });
    }
  }
  return out;
}

interface Playlist { id: string; title: string; subtitle?: string; keywords?: string[]; moments?: string[]; genres?: string[]; bpm?: number; key?: string; stops?: unknown[] }
/** fm playlists (the shipped set, modules/ozo-fm/playlists.json, from the fm module): Play here, Open in fm, start a stream. */
export function playlistEntries(...files: string[]): Entry[] {
  // The shipped set, plus the dev-only one (the dev server is the only place fetef's server runs).
  const from = files.length ? files : [join(FM, 'playlists.json'), join(FM, 'playlists.dev.json')];
  const list = from.flatMap((file) => { const j = readJson<Playlist[] | { playlists?: Playlist[] }>(file); return Array.isArray(j) ? j : j?.playlists ?? []; });
  return list.filter((p) => p?.id && p.title).map((p) => ({
    id: `playlist:${p.id}`, kind: 'playlist' as const, title: p.title, area: 'fm playlists', sub: p.subtitle ?? (p.genres ?? []).join(' · '),
    words: [...(p.keywords ?? []), ...(p.genres ?? []), p.key ?? ''].join(' '), url: `${FM_ORIGIN}/?playlist=${encodeURIComponent(p.id)}`,
    route: `/command/streams?playlist=${encodeURIComponent(p.id)}`,
    facts: [['Genres', (p.genres ?? []).join(', ')], ['Tempo', p.bpm ? `${p.bpm} BPM` : ''], ['Key', p.key ?? ''], ['Moments', p.moments?.length ? String(p.moments.length) : ''], ['Stops', p.stops?.length ? String(p.stops.length) : '']].filter(([, v]) => v) as [string, string][],
  }));
}

/** The loves catalogue (taste.csv: at, kind, what, his words, where, how to get back), so a love is one search away. */
export function loveEntries(file = TASTE_CSV): Entry[] {
  if (!existsSync(file)) return [];
  const rows = parseCsv(readFileSync(file, 'utf8'));
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string) => r[head.indexOf(name)] ?? '';
  return rows.filter((r) => r.some(Boolean)).map((r, i) => {
    const what = col(r, 'what'), words = col(r, 'his words'), where = col(r, 'where');
    return {
      id: `love:${i}-${col(r, 'at')}`, kind: 'love' as const, title: what.split(',')[0]!.slice(0, 80) || `Love ${i + 1}`, area: 'Loves',
      sub: words ? `"${words}"` : where, words: `${what} ${words} ${where} ${col(r, 'kind')}`,
      facts: [['When', col(r, 'at')], ['Kind', col(r, 'kind')], ['What', what], ['Said', words], ['Where', where], ['Get back', col(r, 'how to get back')]].filter(([, v]) => v) as [string, string][],
    };
  });
}

/** Design passes: one per folder with a pass.tsx; the latest pick from picks.jsonl. Opened in the pass inbox. */
export function passEntries(root = join(DESIGN_PASS, 'passes')): Entry[] {
  if (!existsSync(root)) return [];
  const out: Entry[] = [];
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    if (!existsSync(join(dir, 'pass.tsx'))) continue;
    let pick: { variant?: string; name?: string; note?: string; at?: string } | null = null;
    const picks = join(dir, 'picks.jsonl');
    if (existsSync(picks)) { const lines = readFileSync(picks, 'utf8').trim().split('\n').filter(Boolean); try { pick = JSON.parse(lines.at(-1)!); } catch { pick = null; } }
    const edited = new Date(statSync(join(dir, 'pass.tsx')).mtimeMs).toISOString().slice(0, 10);
    out.push({
      id: `pass:${name}`, kind: 'pass', title: name, area: 'Design passes', sub: pick ? `Picked ${pick.variant ?? ''} ${pick.name ?? ''}`.trim() : 'Waiting for a pick',
      words: `${pick?.note ?? ''} design pass`, url: `${PASS_INBOX}/p/${encodeURIComponent(name)}/`,
      facts: [['Status', pick ? 'Picked' : 'Waiting'], ...(pick?.name ? [['Pick', `${pick.variant ?? ''} ${pick.name}`.trim()] as [string, string]] : []), ...(pick?.note ? [['Note', pick.note] as [string, string]] : []), ['Edited', edited]],
    });
  }
  return out;
}

/** Servers from Docs/health.json, without pinging (the index never waits on the network); /servers pings. */
export function serverEntries(file = HEALTH_FILE()): Entry[] {
  const cfg = loadCfg(file);
  return (cfg?.services ?? []).map((s) => ({
    id: `server:${s.id}`, kind: 'server' as const, title: s.name, area: 'Servers', sub: `${s.group ?? 'other'} · :${s.port}`,
    words: `${s.group ?? ''} ${s.port} health running`, url: `http://127.0.0.1:${s.port}/`, route: '/command/health',
    facts: [['Port', String(s.port)], ['Group', s.group ?? 'other'], ['Check', s.tcp ? 'TCP' : `HTTP ${s.path ?? '/'}`]],
  }));
}

interface Built { entries: Entry[]; version: string; at: number; sources: { name: string; count: number; ms: number; error?: string }[] }
const SOURCES: [string, () => Entry[]][] = [
  ['sounds', soundEntries], ['captures', () => captureEntries()], ['moments', () => momentEntries()], ['playlists', () => playlistEntries()],
  ['loves', () => loveEntries()], ['passes', () => passEntries()], ['servers', () => serverEntries()],
];

/** Every source side by side; one that fails leaves the rest whole and says why. */
export function build(sources = SOURCES): Built {
  const times: Built['sources'] = [];
  const entries: Entry[] = [];
  for (const [name, run] of sources) {
    const t0 = performance.now();
    try { const got = run().map(clean); entries.push(...got); times.push({ name, count: got.length, ms: Math.round(performance.now() - t0) }); }
    catch (e) { times.push({ name, count: 0, ms: Math.round(performance.now() - t0), error: scrub((e as Error).message || 'failed') }); }
  }
  return { entries, version: fingerprint(entries), at: Date.now(), sources: times };
}

let current: Built | null = null;
let rebuilding = false;
function get(): Built {
  if (!current) current = build();
  else if (Date.now() - current.at > STALE_MS && !rebuilding) {
    rebuilding = true;
    setTimeout(() => { try { current = build(); } finally { rebuilding = false; } }, 0);
  }
  return current;
}

let pinged: { at: number; v: Promise<unknown> } | null = null;

export async function routes({ req, p, m, url, q }: Ctx): Promise<Response | null> {
  if (!p.startsWith('/api/fetef/')) return null;
  if (m !== 'GET') return fail('read only', 405);
  if (!ownerHere(req, url)) return fail('this Mac or its owner on the tailnet only', 403);
  if (p === '/api/fetef/index') {
    if (q.get('fresh') === '1') current = build();
    const b = get();
    if ((q.get('v') ?? '') === b.version) return json({ version: b.version, same: true });
    return json({ version: b.version, builtAt: new Date(b.at).toISOString(), sources: b.sources, entries: b.entries });
  }
  if (p === '/api/fetef/docs') {
    const text = (q.get('q') ?? '').slice(0, 120).trim();
    if (!text) return json({ hits: [] });
    try {
      const r = await fetch(`${DOCS_ORIGIN}/api/search?q=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(2000) });
      const j = (await r.json()) as { results?: { id: string; title: string; place?: string; group?: string; url?: string; score?: number }[] };
      const hits: Entry[] = (j.results ?? []).slice(0, 12).map((d) => clean({
        id: `doc:${d.id}`, kind: 'doc', title: d.title, area: 'Docs', sub: [d.group, d.place].filter(Boolean).join(' · '), words: d.id,
        url: d.url, facts: [['Where', d.place ?? ''], ['Group', d.group ?? '']].filter(([, v]) => v) as [string, string][],
      }));
      return json({ hits });
    } catch { return json({ hits: [], error: 'the docs app is not running' }); }
  }
  if (p === '/api/fetef/designs') {
    // Read at each ask (a small file); a missing or broken file is no designs, never an error on screen.
    const designs = existsSync(DESIGNS_PENDING) ? readDesigns(readJson<unknown>(DESIGNS_PENDING), PASS_INBOX) : [];
    return json({ count: designs.length, designs });
  }
  if (p === '/api/fetef/servers') {
    if (!pinged || Date.now() - pinged.at > 20_000) {
      const cfg = loadCfg(HEALTH_FILE());
      pinged = { at: Date.now(), v: Promise.all((cfg?.services ?? []).map((s) => ping(s, fetch, 900))).then((list) => list.map((s) => ({ id: `server:${s.id}`, up: s.up, ms: s.ms }))) };
    }
    return json({ servers: await pinged.v });
  }
  return fail('no such fetef route', 404);
}
