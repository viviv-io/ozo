// starfield's MCP server (the owner's Command center, as tools for Claude Code and other agents). Read tools for what
// starfield shows (servers and ports, attention events, waiting-on-you, design passes, sites and deploys, search across
// them) and one safe action: show a page or a design pass in the running starfield app (starfield://open, sent with
// `open -g`, so it never takes focus). Nothing here deploys, archives, records picks, changes DNS or reads secrets.
// Every answer says where its data came from and whether it is live or missing; when a server is down, the data is
// missing, never made up. Everything machine-specific comes from env or the home folder, never a path in the code.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseStatus, type Status } from '../sites/index';

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const VERSION = '0.1.0';

/* Where things live ---------------------------------------------------------------------------------------------- */

export interface Paths { health: string; waiting: string; designs: string; deploys: string }
export function defaultPaths(env = process.env, home = homedir()): Paths {
  const personal = join(home, 'singularity/viviv/personal');
  // The health list (Docs/health.json) lives in the project folder named by STARFIELD_PROJECT (no default).
  const project = env.STARFIELD_PROJECT || '';
  return {
    health: env.OZO_HEALTH_FILE || (project ? join(project, 'Docs/health.json') : ''),
    waiting: env.OZO_WAITING_CSV || join(personal, 'parcels/waiting-on-you/waiting.csv'),
    designs: env.OZO_DESIGNS_PENDING || join(personal, 'records/designs-pending.json'),
    deploys: env.OZO_DEPLOYS_DIR || join(personal, 'records/deploys'),
  };
}
export const API = 47137, UI = 5847, INBOX = 4377;

/** What the tools reach the outside through, so the tests can hand in fixtures. */
export interface Deps {
  paths: Paths;
  fetch: (url: string, ms: number) => Promise<{ status: number; json?: () => Promise<unknown> }>;
  tcp: (port: number, ms: number) => Promise<boolean>;
  /** Runs a fixed argv (no shell). Only `open -g starfield://…` and `pgrep -x starfield` are ever passed. */
  exec: (argv: string[]) => Promise<{ code: number; out: string }>;
  now: () => number;
}

const loopback = (port: number, path: string) => `http://127.0.0.1:${port}${path}`;
export const realDeps = (paths = defaultPaths()): Deps => ({
  paths,
  fetch: async (url, ms) => {
    if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) throw new Error('loopback only');
    const r = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    return { status: r.status, json: () => r.json() };
  },
  tcp: (port, ms) => new Promise((done) => {
    const t = setTimeout(() => done(false), ms);
    Bun.connect({ hostname: '127.0.0.1', port, socket: { open(s) { clearTimeout(t); s.end(); done(true); }, data() {}, error() { clearTimeout(t); done(false); }, connectError() { clearTimeout(t); done(false); } } }).catch(() => { clearTimeout(t); done(false); });
  }),
  exec: async (argv) => {
    try {
      const p = Bun.spawn(argv, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
      const out = await new Response(p.stdout).text();
      return { code: await p.exited, out };
    } catch { return { code: -1, out: '' }; }
  },
  now: () => Date.now(),
});

/* Small readers ------------------------------------------------------------------------------------------------- */

/** Every answer carries this: live (asked or read just now), partial (some of it live) or missing (with why). */
export type Data = 'live' | 'partial' | 'missing';
const missing = (source: string, why: string, extra: object = {}) => ({ data: 'missing' as Data, source, why, ...extra });

/** A small CSV reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows; if (!head) return [];
  return body.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

const tilde = (p: string, home = homedir()) => (p.startsWith(home) ? '~' + p.slice(home.length) : p);
const iso = (ms: number) => new Date(ms).toISOString();
function readJson(file: string): unknown { return JSON.parse(readFileSync(file, 'utf8')); }
const num = (v: unknown, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

async function getJson(d: Deps, port: number, path: string, ms = 6000): Promise<{ ok: true; body: unknown } | { ok: false; why: string }> {
  try {
    const r = await d.fetch(loopback(port, path), ms);
    if (r.status !== 200 || !r.json) return { ok: false, why: `127.0.0.1:${port}${path} answered ${r.status}` };
    return { ok: true, body: await r.json() };
  } catch (e) {
    const n = (e as Error)?.name;
    return { ok: false, why: n === 'TimeoutError' || n === 'AbortError' ? `127.0.0.1:${port} gave no answer in ${ms} ms` : `127.0.0.1:${port} is not answering (is ozo's dev server up? cd ozo && bun run dev)` };
  }
}

/* status -------------------------------------------------------------------------------------------------------- */

interface Svc { id: string; name: string; group?: string; port: number; path?: string; tcp?: boolean; optional?: boolean }
export async function status(d: Deps) {
  const source = tilde(d.paths.health);
  if (!existsSync(d.paths.health)) return missing(source, 'the health list is not there');
  let svcs: Svc[];
  try { svcs = ((readJson(d.paths.health) as { services?: Svc[] }).services ?? []).filter((s) => Number.isInteger(s.port)); } catch { return missing(source, 'the health list is not valid JSON'); }
  const at = d.now();
  const services = await Promise.all(svcs.map(async (s) => {
    const t0 = performance.now();
    let up = false;
    if (s.tcp) up = await d.tcp(s.port, 1500);
    else { try { await d.fetch(loopback(s.port, s.path?.startsWith('/') ? s.path : '/'), 1500); up = true; } catch { up = false; } }
    return { id: s.id, name: s.name, group: s.group ?? 'other', port: s.port, up, ms: up ? Math.round(performance.now() - t0) : null, optional: Boolean(s.optional), url: `http://127.0.0.1:${s.port}/` };
  }));
  const app = await d.exec(['pgrep', '-x', 'starfield']);
  const down = services.filter((s) => !s.up && !s.optional).map((s) => `${s.name} (${s.port})`);
  return {
    data: 'live' as Data, source: `${source}, each port asked at ${iso(at)}`, checkedAt: iso(at),
    summary: `${services.filter((s) => s.up).length} of ${services.length} up${down.length ? `; down: ${down.join(', ')}` : ''}`,
    starfieldApp: app.code === 0 ? 'running' : 'not running',
    services,
  };
}

/* attention ----------------------------------------------------------------------------------------------------- */

interface AttentionItem { id: string; source: string; title: string; detail?: string; ageDays: number; weight: number; open: { kind: string; pass?: string; port?: number; path?: string } }
export async function attention(d: Deps, args: { source?: unknown; limit?: unknown } = {}) {
  const source = `GET 127.0.0.1:${API}/api/attention`;
  const r = await getJson(d, API, '/api/attention');
  if (!r.ok) return missing(source, r.why);
  const body = r.body as { count?: number; bySource?: Record<string, number>; items?: AttentionItem[] };
  const want = typeof args.source === 'string' && args.source ? args.source : null;
  const all = (body.items ?? []).filter((i) => !want || i.source === want);
  const limit = num(args.limit, 15, 1, 200);
  return {
    data: 'live' as Data, source, count: body.count ?? all.length, bySource: body.bySource ?? {}, shown: Math.min(limit, all.length),
    items: all.slice(0, limit).map((i) => ({ id: i.id, source: i.source, title: i.title, detail: i.detail, ageDays: Math.round(i.ageDays * 100) / 100, weight: i.weight, opens: i.open.kind === 'pass' ? `design pass ${i.open.pass}` : `http://127.0.0.1:${i.open.port}${i.open.path}` })),
  };
}

/* waiting ------------------------------------------------------------------------------------------------------- */

export function readWaiting(d: Deps) {
  const source = tilde(d.paths.waiting);
  if (!existsSync(d.paths.waiting)) return { ...missing(source, 'waiting.csv is not there'), items: [] as WaitingRow[] };
  const updatedAt = iso(statSync(d.paths.waiting).mtimeMs);
  const items = parseCsv(readFileSync(d.paths.waiting, 'utf8'))
    .map((r, i) => ({ row: i + 1, priority: Number(r.priority) || 3, group: r.group ?? '', item: r.item ?? '', why: r.why ?? '', from: r.from ?? '', status: r.status ?? '' }))
    .filter((r) => /^(waiting|open)\b/i.test(r.status))
    .sort((a, b) => a.priority - b.priority || a.row - b.row);
  return { data: 'live' as Data, source, updatedAt, items };
}
type WaitingRow = { row: number; priority: number; group: string; item: string; why: string; from: string; status: string };
export function waiting(d: Deps, args: { limit?: unknown; group?: unknown } = {}) {
  const w = readWaiting(d);
  if (w.data === 'missing') return w;
  const g = typeof args.group === 'string' && args.group ? args.group.toLowerCase() : null;
  const items = w.items.filter((r) => !g || r.group.toLowerCase() === g);
  const limit = num(args.limit, 10, 1, 200);
  const groups: Record<string, number> = {};
  for (const r of w.items) groups[r.group || 'other'] = (groups[r.group || 'other'] ?? 0) + 1;
  return { data: w.data, source: w.source, updatedAt: w.updatedAt, count: w.items.length, groups, shown: Math.min(limit, items.length), items: items.slice(0, limit), page: 'http://127.0.0.1:1112/docs/parcels/waiting-on-you' };
}

/* designs ------------------------------------------------------------------------------------------------------- */

interface Pending { pass?: string; title?: string; project?: string; status?: string; variants?: string[]; suggested?: string | null; since?: string; ageDays?: number; blocking?: string | null; url?: string; tailnetUrl?: string }
export async function designs(d: Deps, args: { project?: unknown } = {}) {
  const source = tilde(d.paths.designs);
  if (!existsSync(d.paths.designs)) return { ...missing(source, 'designs-pending.json is not there (the design-pass inbox job keeps it)'), items: [] };
  let file: { updatedAt?: string; count?: number; inbox?: { local?: string; tailnet?: string }; items?: Pending[] };
  try { file = readJson(d.paths.designs) as typeof file; } catch { return { ...missing(source, 'designs-pending.json is not valid JSON'), items: [] }; }
  let inbox = false;
  try { await d.fetch(loopback(INBOX, '/'), 1500); inbox = true; } catch { inbox = false; }
  const p = typeof args.project === 'string' && args.project ? args.project.toLowerCase() : null;
  // archiveUrl is left out on purpose: archiving a pass is the owner's.
  const items = (file.items ?? []).filter((i) => i.pass && (!p || (i.project ?? '').toLowerCase() === p)).map((i) => ({
    pass: i.pass!, title: i.title ?? i.pass!, project: i.project ?? null, status: i.status ?? null, variants: i.variants ?? [], suggested: i.suggested ?? null,
    since: i.since ?? null, ageDays: i.ageDays ?? null, blocking: i.blocking ?? null, url: i.url ?? null, tailnetUrl: i.tailnetUrl ?? null,
  }));
  return {
    data: (inbox ? 'live' : 'partial') as Data,
    source: `${source} (updated ${file.updatedAt ?? 'unknown'}); inbox 127.0.0.1:${INBOX} ${inbox ? 'answering' : 'not answering, so the links will not open until it is back'}`,
    updatedAt: file.updatedAt ?? null, inboxUp: inbox, inbox: { local: file.inbox?.local ?? null, tailnet: file.inbox?.tailnet ?? null },
    count: items.length, items,
  };
}

/* sites --------------------------------------------------------------------------------------------------------- */

const pick = (o: unknown, k: string) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined);
function runOf(r: Status['running']) {
  return r ? { site: r.site, target: r.target, commit: r.commit, startedAt: r.startedAt, step: r.step, waitingForOwner: r.waiting ? (r.waiting.note || r.waiting.name) : null } : null;
}
export async function sites(d: Deps) {
  const api = `GET 127.0.0.1:${API}/api/sites`;
  const r = await getJson(d, API, '/api/sites', 12_000);
  if (r.ok) {
    const b = r.body as { sites?: unknown[]; status?: Status };
    return {
      data: 'live' as Data, source: api,
      running: runOf(b.status?.running ?? null),
      sites: (b.sites ?? []).map((s) => {
        const live = pick(s, 'live'); const smoke = pick(live, 'smoke'); const h = pick(s, 'health'); const g = pick(s, 'gate'); const repo = pick(s, 'repo');
        return {
          id: pick(s, 'id'), address: pick(s, 'address') ?? null,
          live: live ? { commit: pick(live, 'commit') ?? null, at: pick(live, 'at') ?? null, url: pick(live, 'url') ?? null, approvedBy: pick(live, 'approvedBy') ?? null } : null,
          smoke: smoke ? { result: pick(smoke, 'result') ?? null, at: pick(smoke, 'at') ?? null, note: pick(smoke, 'note') ?? '' } : null,
          health: h ? { state: pick(h, 'state'), code: pick(h, 'code') ?? null, at: pick(h, 'at') ?? null } : null,
          gate: g ? { pin: pick(g, 'pin'), owner: pick(g, 'owner'), guestExpires: pick(g, 'guestExpires') ?? null } : null,
          notDeployed: repo ? pick(repo, 'behind') ?? null : null,
          deploys: pick(s, 'deploys') ?? 0,
        };
      }),
    };
  }
  // ozo's server is down: the deploy record is still a file. Health and gates need the server, so they are missing.
  const file = join(d.paths.deploys, 'status.json');
  if (!existsSync(file)) return missing(`${api}; ${tilde(file)}`, `${r.why}; and status.json is not there`);
  let st: Status;
  try { st = parseStatus(readFileSync(file, 'utf8')); } catch { return missing(tilde(file), 'status.json could not be read'); }
  return {
    data: 'partial' as Data, source: `${tilde(file)} (updated ${st.updatedAt ?? 'unknown'})`, why: `${r.why}; health, gates and undeployed commits are missing until it is back`,
    running: runOf(st.running),
    sites: Object.entries(st.live ?? {}).map(([id, l]) => ({ id, address: null, live: { commit: l.commit ?? null, at: l.at ?? null, url: l.url ?? null }, smoke: l.smoke ? { result: l.smoke } : null, health: null, gate: null })),
  };
}

/* cloudflare (read only) ---------------------------------------------------------------------------------------- */

const dep = (x: unknown) => (x ? { id: pick(x, 'shortId') ?? null, environment: pick(x, 'environment') ?? null, commit: pick(x, 'commit') ?? null, message: pick(x, 'message') ?? null, branch: pick(x, 'branch') ?? null, created: pick(x, 'created') ?? null, url: pick(x, 'url') ?? null, build: pick(x, 'status') ?? null, live: pick(x, 'live') === true } : null);
/** Pages projects, their live and recent deployments and custom domains, from ozo's /api/cloudflare (the owner's narrow
 *  token stays in the server). Read only: rollbacks, deletes, domains and analytics are the owner's, in the page. */
export async function cloudflare(d: Deps, args: { project?: unknown } = {}) {
  const api = `GET 127.0.0.1:${API}/api/cloudflare`;
  const r = await getJson(d, API, '/api/cloudflare', 20_000);
  if (!r.ok) return missing(api, `${r.why}; Cloudflare is read through ozo's dev server`);
  const b = r.body as Record<string, unknown>;
  const setup = pick(b, 'setup');
  if (!pick(setup, 'ready')) return missing(api, `not set up: ${pick(b, 'why') ?? 'no token in the Keychain'}; the owner makes the token (scopes in modules/cloudflare/README.md)`);
  const only = typeof args.project === 'string' && args.project ? args.project : null;
  const projects = (Array.isArray(b.projects) ? b.projects : []).filter((p) => !only || pick(p, 'name') === only).map((p) => ({
    name: pick(p, 'name'), pipeline: pick(p, 'pipeline') === true, productionBranch: pick(p, 'productionBranch') ?? null,
    live: dep(pick(p, 'live')),
    deployments: (Array.isArray(pick(p, 'deployments')) ? pick(p, 'deployments') as unknown[] : []).map(dep),
    domains: (Array.isArray(pick(p, 'domains')) ? pick(p, 'domains') as unknown[] : []).map((x) => ({ name: pick(x, 'name'), status: pick(x, 'status'), error: pick(x, 'error') ?? null })),
  }));
  const data = (pick(b, 'data') as Data) ?? 'partial';
  return { data, source: `${api} (read ${pick(b, 'at') ?? '?'}, cached up to 30 s)`, ...(data !== 'live' ? { why: pick(b, 'why') ?? 'some reads failed' } : {}), projects,
    analytics: only ? undefined : await cloudflareVisits(d),
    note: 'Read only. Rolling back, deleting a preview, attaching a domain and turning Web Analytics off are the owner\'s, behind a confirm on #/command/cloudflare.' };
}

/** Visits per viviv site over 7 days (and today), from ozo's /api/cloudflare/analytics: aggregate numbers only, never a
 *  visitor, an IP, a path list or an id. Says which token permission is missing when Cloudflare refuses. */
export async function cloudflareVisits(d: Deps) {
  const api = `GET 127.0.0.1:${API}/api/cloudflare/analytics?range=7d`;
  const r = await getJson(d, API, '/api/cloudflare/analytics?range=7d', 30_000);
  if (!r.ok) return missing(api, r.why);
  const b = r.body as Record<string, unknown>;
  if (!pick(b, 'ready')) return missing(api, `not set up: ${pick(b, 'why') ?? 'no token'}`);
  const n = (x: unknown) => (typeof x === 'number' ? x : null);
  const needs = (Array.isArray(b.needs) ? b.needs : []).map((x) => pick(x, 'scope')).filter(Boolean);
  const data = (pick(b, 'data') as Data) ?? 'partial';
  return {
    data, source: `${api} (read ${pick(b, 'at') ?? '?'}, cached up to 60 s)`, ...(data !== 'live' ? { why: pick(b, 'why') ?? 'some reads failed' } : {}),
    ...(needs.length ? { needs: `the token needs ${needs.join(' and ')} (the owner adds it in Cloudflare)` } : {}),
    sites: (Array.isArray(b.sites) ? b.sites : []).map((s) => ({
      host: pick(s, 'host'), project: pick(s, 'project') ?? null, webAnalytics: pick(s, 'webAnalytics') === true,
      visits7d: n(pick(s, 'visits')), pageViews7d: n(pick(s, 'pageViews')), visitsToday: n(pick(s, 'today')),
      edgeVisits: n(pick(pick(s, 'edge'), 'visits')), edgeRequests: n(pick(pick(s, 'edge'), 'requests')),
    })),
    zones: (Array.isArray(b.zones) ? b.zones : []).map((z) => ({ name: pick(z, 'name'), requests7d: pick(z, 'error') ? null : n(pick(z, 'requests')), cachedShare: n(pick(z, 'cachedShare')), threats7d: pick(z, 'error') ? null : n(pick(z, 'threats')), error: pick(z, 'error') ?? null })),
  };
}

/* baton (read only) --------------------------------------------------------------------------------------------- */

/** The agents' job queue (viviv-io/baton) as starfield's baton page shows it, from ozo's /api/baton (read through the
 *  owner's own gh login there): counts per state, what is waiting on the owner and the question, each machine. */
export async function baton(d: Deps, args: { limit?: unknown } = {}) {
  const api = `GET 127.0.0.1:${API}/api/baton`;
  const r = await getJson(d, API, '/api/baton', 30_000);
  if (!r.ok) return missing(api, `${r.why}; baton is read through ozo's dev server`);
  const b = r.body as Record<string, unknown>;
  const data = (pick(b, 'data') as Data) ?? 'partial';
  if (data === 'missing') return missing(api, String(pick(b, 'why') ?? 'gh could not read baton'));
  const arr = (k: string, o: unknown = b) => (Array.isArray(pick(o, k)) ? pick(o, k) as unknown[] : []);
  const limit = num(args.limit, 10, 1, 100);
  return {
    data, source: `${api} (read ${pick(b, 'at') ?? '?'}, cached up to 60 s)`, ...(data !== 'live' ? { why: pick(b, 'why') ?? 'some reads failed' } : {}),
    repo: pick(b, 'repoUrl') ?? null, counts: pick(b, 'counts') ?? {},
    waiting: arr('waiting').map((i) => ({ number: pick(i, 'number'), title: pick(i, 'title'), question: pick(i, 'question') ?? null, url: pick(i, 'url'), since: pick(i, 'lastActivity') ?? null })),
    machines: arr('machines').map((m) => ({ host: pick(m, 'host'), claimed: arr('claimed', m).map((c) => `#${pick(c, 'number')} ${pick(c, 'title')}`), open: pick(m, 'open') ?? 0, lastHandoff: pick(m, 'lastHandoff') ?? null, quietHours: pick(m, 'quietHours') ?? null })),
    agents: arr('agents').map((a) => ({ issue: pick(a, 'number'), title: pick(a, 'title'), status: pick(a, 'status') ?? null, agent: `${pick(a, 'kind')}${pick(a, 'model') ? `(${pick(a, 'model')})` : ''}`, host: pick(a, 'host'), step: pick(a, 'step') != null ? `${pick(a, 'step')}/${pick(a, 'steps')}` : null, line: pick(a, 'line') ?? null, minutesAgo: pick(a, 'ageMin') ?? null, stale: pick(a, 'stale') === true, subs: arr('subs', a).map((x) => `${pick(x, 'kind')}(${pick(x, 'model')}): ${pick(x, 'state')} · ${pick(x, 'line')}${pick(x, 'stale') ? ' (stale)' : ''}`) })),
    handoffs: arr('handoffs').slice(0, limit).map((h) => ({ title: pick(h, 'title'), state: pick(h, 'state') ?? null, at: pick(h, 'at') ?? null, issue: pick(h, 'issue') ?? null, summary: pick(h, 'summary') ?? '', url: pick(h, 'url') })),
    page: `http://127.0.0.1:${UI}/#/command/baton`,
    note: 'Read only. Re-labelling and commenting are the owner\'s, behind a confirm on #/command/baton; agents use gh and AGENTS.md in the baton repo.',
  };
}

/* search -------------------------------------------------------------------------------------------------------- */

export async function search(d: Deps, args: { query?: unknown; limit?: unknown }) {
  const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  if (!q) return { data: 'missing' as Data, why: 'give a query' };
  const words = q.split(/\s+/);
  const hit = (...xs: unknown[]) => { const t = xs.filter((x) => x != null).map(String).join(' ').toLowerCase(); return words.every((w) => t.includes(w)); };
  const [a, w, ds, s, st] = await Promise.all([attention(d, { limit: 200 }), Promise.resolve(waiting(d, { limit: 200 })), designs(d), sites(d), status(d)]);
  const hits: { kind: string; title: string; detail?: string; link?: string | null }[] = [];
  const looked: Record<string, string> = {};
  const note = (k: string, r: { data: Data; why?: string }) => { looked[k] = r.data === 'missing' ? `missing: ${r.why}` : r.data; };
  note('attention', a); note('waiting', w as { data: Data }); note('designs', ds); note('sites', s); note('status', st);
  if ('items' in a && a.data !== 'missing') for (const i of a.items) if (hit(i.title, i.detail, i.source)) hits.push({ kind: `attention/${i.source}`, title: i.title, detail: i.detail, link: i.opens });
  if ('items' in w && w.data !== 'missing') for (const i of w.items as WaitingRow[]) if (hit(i.item, i.why, i.group, i.from)) hits.push({ kind: 'waiting', title: i.item, detail: `${i.group}, priority ${i.priority}: ${i.why}`, link: 'http://127.0.0.1:1112/docs/parcels/waiting-on-you' });
  if (ds.data !== 'missing') for (const i of ds.items) if (hit(i.pass, i.title, i.project, i.status)) hits.push({ kind: 'design', title: i.title, detail: `${i.status ?? ''}${i.blocking ? `, blocking ${i.blocking}` : ''}`, link: i.tailnetUrl ?? i.url });
  if ('sites' in s) for (const i of s.sites) if (hit(i.id, i.address, i.live?.commit)) hits.push({ kind: 'site', title: String(i.id), detail: `live ${i.live?.commit ?? '?'}, smoke ${i.smoke?.result ?? '?'}, health ${i.health?.state ?? 'missing'}`, link: (i.address as string | null) ?? i.live?.url as string | null });
  if ('services' in st) for (const i of st.services) if (hit(i.name, i.id, i.group, i.port)) hits.push({ kind: 'server', title: `${i.name} :${i.port}`, detail: i.up ? 'up' : 'down', link: i.url });
  const limit = num(args.limit, 20, 1, 200);
  const anyMissing = Object.values(looked).some((v) => v.startsWith('missing'));
  return { data: (anyMissing ? 'partial' : 'live') as Data, query: q, looked, count: hits.length, hits: hits.slice(0, limit) };
}

/* open (the one action) ----------------------------------------------------------------------------------------- */

export const PAGES = ['command', 'designs', 'browser', 'newtab', 'agents', 'promo', 'sites', 'cloudflare', 'baton', 'streams'] as const;
export const PASS_RE = /^[A-Za-z0-9._-]{1,80}$/;
export async function open(d: Deps, args: { page?: unknown; pass?: unknown }) {
  let url: string;
  if (typeof args.pass === 'string' && args.pass) {
    if (!PASS_RE.test(args.pass)) return { done: false, why: 'a pass id is letters, digits, dot, dash or underscore' };
    url = `starfield://open?pass=${encodeURIComponent(args.pass)}`;
  } else if (typeof args.page === 'string' && (PAGES as readonly string[]).includes(args.page)) {
    url = `starfield://open?page=${args.page}`;
  } else return { done: false, why: `say a page (${PAGES.join(', ')}) or a pass id` };
  // -g: in the background, never pulling starfield in front of what the owner is typing in.
  const r = await d.exec(['open', '-g', url]);
  if (r.code !== 0) return { done: false, url, why: 'macOS has no app for starfield:// yet: rebuild starfield from feature/starfield-apple (tools/hot.sh does it on save)' };
  return { done: true, url, note: 'starfield switched to it in the background; it does not come to the front by itself' };
}

/* MCP ----------------------------------------------------------------------------------------------------------- */

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const RO = { readOnlyHint: true, openWorldHint: false };
export const TOOLS = [
  { name: 'starfield_status', title: 'Servers and ports', description: 'Which of the owner\'s local servers are up (every service in the project\'s health list, asked now on 127.0.0.1) and whether the starfield app is running.', inputSchema: obj(), annotations: RO },
  { name: 'starfield_attention', title: 'Attention events', description: 'What is waiting on the owner, ranked, as starfield\'s sky shows it (GET /api/attention on ozo\'s server: waiting-on-you rows, design passes, Staging, a deploy waiting for a yes). Missing when ozo\'s dev server is down.', inputSchema: obj({ source: { type: 'string', description: 'only this source: waiting, pass, staging, deploy, experimental' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 15 } }), annotations: RO },
  { name: 'starfield_waiting', title: 'Waiting on you', description: 'The waiting-on-you list (open and waiting rows), most important first, read from the Parcel\'s waiting.csv.', inputSchema: obj({ group: { type: 'string', description: 'only this group (Approve, Decide, Try, …)' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 10 } }), annotations: RO },
  { name: 'starfield_designs', title: 'Design passes waiting', description: 'Design passes waiting on a pick, with their local and tailnet links, from records/designs-pending.json; says whether the design queue (4377) is answering. Picks and archiving stay the owner\'s.', inputSchema: obj({ project: { type: 'string', description: 'only this project' } }), annotations: RO },
  { name: 'starfield_sites', title: 'Sites and deploys', description: 'Each live site: live commit, smoke result, health, gate, commits not deployed, and any deploy running or waiting for the owner\'s yes. From ozo\'s /api/sites; from the deploy record file (partial) when the server is down.', inputSchema: obj(), annotations: RO },
  { name: 'starfield_cloudflare', title: 'Cloudflare Pages', description: 'Cloudflare Pages projects: the live deployment, recent deployments (id, commit, when, production or preview, URL) and custom domains with status, plus analytics: visits over 7 days and today per viviv site (Web Analytics), edge visits and requests per host, and the viviv.io zone\'s requests, cached share and threats (aggregates only; names the token permission to add when Cloudflare refuses). From ozo\'s /api/cloudflare, which holds the owner\'s narrow API token server side. Missing when ozo is down or Cloudflare is not set up. Read only: no rollback, delete, domain or analytics change from here.', inputSchema: obj({ project: { type: 'string', description: 'only this Pages project' } }), annotations: RO },
  { name: 'starfield_baton', title: 'baton job queue', description: 'The agents\' job queue (viviv-io/baton issues): counts per state (open, claimed, blocked, waiting, done), live agent rows (kind, model, host, step, line, age, stale after 2 h, sub-sessions), the issues waiting on the owner with the question asked, what each machine (mini, pc, any) holds and when it last handed off, and the newest hand-offs. From ozo\'s /api/baton (the owner\'s gh login, cached 60 s). Read only.', inputSchema: obj({ limit: { type: 'integer', minimum: 1, maximum: 100, default: 10, description: 'how many hand-offs' } }), annotations: RO },
  { name: 'starfield_search', title: 'Search starfield', description: 'Search across attention, waiting-on-you, design passes, sites and servers. Every word must match.', inputSchema: obj({ query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 20 } }, ['query']), annotations: RO },
  { name: 'starfield_open', title: 'Show in starfield', description: 'Show a page or a design pass in the running starfield app, in the background (open -g; never takes focus). Only changes what starfield shows.', inputSchema: obj({ page: { type: 'string', enum: [...PAGES] }, pass: { type: 'string', description: 'a design pass id (from starfield_designs)' } }), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
];

export async function callTool(d: Deps, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'starfield_status': return status(d);
    case 'starfield_attention': return attention(d, args);
    case 'starfield_waiting': return waiting(d, args);
    case 'starfield_designs': return designs(d, args);
    case 'starfield_sites': return sites(d);
    case 'starfield_cloudflare': return cloudflare(d, args);
    case 'starfield_baton': return baton(d, args);
    case 'starfield_search': return search(d, args);
    case 'starfield_open': return open(d, args);
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

const INSTRUCTIONS = 'starfield is the owner\'s Command center on this Mac. Read with starfield_status, starfield_attention, starfield_waiting, starfield_designs, starfield_sites, starfield_cloudflare, starfield_baton and starfield_search; every answer says whether its data is live, partial or missing (never fill in missing values). starfield_open shows a page or a design pass in the app in the background. Deploys, rollbacks, picks, archiving, DNS and secrets are the owner\'s: there are no tools for them.';

type Message = { jsonrpc?: string; id?: string | number | null; method?: unknown; params?: unknown };
const error = (id: Message['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Answers one JSON-RPC message: a response, or null for a notification or a response sent to us. */
export async function answer(d: Deps, msg: unknown): Promise<object | null> {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return error(null, -32600, 'Invalid request');
  const m = msg as Message;
  if (typeof m.method !== 'string') return 'result' in m || 'error' in m ? null : error(m.id, -32600, 'Invalid request');
  const isNote = !('id' in m);
  const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<string, unknown>;
  const ok = (result: object) => (isNote ? null : { jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok({ protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'starfield', title: 'starfield', version: VERSION }, instructions: INSTRUCTIONS });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      if (!TOOLS.some((t) => t.name === name)) return isNote ? null : error(m.id, -32602, `Unknown tool: ${name}`);
      try {
        const out = await callTool(d, name, args);
        // Missing data is an answer (it says why); only a failed action is an error.
        const bad = (out as { done?: boolean }).done === false;
        return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], ...(bad ? { isError: true } : {}) });
      } catch (e) { return ok({ content: [{ type: 'text', text: `starfield could not answer: ${(e as Error).message}` }], isError: true }); }
    }
    default:
      if (m.method.startsWith('notifications/')) return null;
      return isNote ? null : error(m.id, -32601, `Method not found: ${m.method}`);
  }
}
