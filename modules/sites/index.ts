// Sites (the Command center's #/command/sites, dev build only): what is live on each of ozo's sites, every deploy
// with its smoke check, and the deploy pipeline while it runs. Read only, no Cloudflare API, no secrets:
//   - the deploy agent's records (deploys.jsonl, append-only; status.json, rewritten while a deploy runs), in
//     OZO_DEPLOYS_DIR or ~/singularity/viviv/personal/records/deploys (format: modules/ozo-fm/tools/deploy-record.ts);
//   - the site PIN's state file (modules/site-pin: where and when each hash went, never a PIN or a hash) for the gate
//     and the guest code's expiry, shown as a date only;
//   - read-only git (rev-parse, rev-list) in each record's repo, for how many commits are not deployed;
//   - one cheap HEAD per live address, no cookies, short timeout, cached 60 s (401 means up behind the gate).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readState as readPinState, statePath as pinStatePath, type Push } from '../site-pin/index';

const HOME = homedir();
export const deploysDir = (env = process.env) => env.OZO_DEPLOYS_DIR || join(HOME, 'singularity/viviv/personal/records/deploys');
/** The sites shown even before a record names them (ozo-studio appears once a record has it). */
export const KNOWN = ['ozo-site', 'ozo-fm', 'viviv-site'] as const;
export const ORDER = ['ozo-site', 'ozo-fm', 'viviv-site', 'ozo-studio'];
/** A record's "repo" name, to a checkout on this Mac, and the folder inside it that the site is built from. */
export const REPOS: Record<string, string> = {
  'ozo': join(HOME, 'singularity/viviv/open-source/ozo'),
  'ozo-site': join(HOME, 'singularity/viviv/open-source/site'),
  'viviv-site': join(HOME, 'singularity/viviv/open-source/viviv-site'),
};
export const REPO_PATHS: Record<string, string> = { 'ozo-fm': 'Tools/ozo' };

export type Kind = 'deploy' | 'smoke' | 'fail' | 'rollback';
export interface Event { [k: string]: unknown; event: Kind; site: string; at: string; line: number }
export interface Carbon { gramsFirst: number | null; gramsReturn: number | null; gramsAfterPlay: number | null; green: boolean | null; model: string | null }
export interface Smoke { at: string; approx: boolean; result: string; gate: Record<string, unknown> | null; renders: boolean | null; play: string | null; consoleErrors: number | null; note: string; carbon: Carbon | null }
export interface Row {
  kind: Kind; site: string; at: string; approx: boolean; backfill: boolean;
  target: string | null; commit: string | null; deploymentId: string | null; url: string | null; alias: string | null;
  distSha256: string | null; maiaUi: string | null; approvedBy: string | null; approval: string; by: string;
  checks: Record<string, string>; smoke: Smoke | null; smokes: number; carbon: Carbon | null; step: string | null; note: string;
}
export interface Step { name: string; state: string; at: string | null; note: string; waiting: boolean }
export interface Run { site: string; target: string; commit: string; startedAt: string | null; step: string; steps: Step[]; waiting: Step | null }
export interface Status { updatedAt: string | null; running: Run | null; last: Run | null; live: Record<string, { commit?: string; deploymentId?: string; url?: string; at?: string; smoke?: string | null }>; pipeline: Record<string, PipelineSite> }
/** The local redeploy pipeline's view of a site (status.json "pipeline", Tools/deploy-pipeline): previews waiting for
 *  the owner's yes, with the exact approve command, and the bundle size and build-time stats over the last 20 runs. */
export interface Agg { last: number; median: number; p90: number; trendPct: number; n: number }
export interface PipelineSite {
  state: string; error: string | null;
  awaiting: Array<{ commit: string; url: string; smoke: string; summary: string; approve: string; /** First 12 hex of the dist hash the approval names. */ dist: string; at: string; /** A newer preview of this site is waiting: this one cannot be approved. */ superseded: boolean; /** The commit's subject line, from the repo on this Mac (null when it is not there). */ subject: string | null; /** False when the commit is no longer on main (after a history rewrite, say): it cannot be approved. Null when unknown. */ onMain: boolean | null }>;
  gzip: Agg | null; build: Agg | null; lastSummary: string | null;
}

const str = (v: unknown) => (typeof v === 'string' ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (s: string) => Date.parse(s) || 0;

/** deploys.jsonl, leniently: bad lines, unknown events and lines with no site or time are skipped. */
export function parseDeploys(text: string): Event[] {
  const out: Event[] = [];
  text.split('\n').forEach((l, i) => {
    const t = l.trim(); if (!t) return;
    let o: unknown; try { o = JSON.parse(t); } catch { return; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    const e = o as Record<string, unknown>;
    if (!['deploy', 'smoke', 'fail', 'rollback'].includes(String(e.event)) || typeof e.site !== 'string' || !e.site || typeof e.at !== 'string' || !time(e.at)) return;
    out.push({ ...e, event: e.event as Kind, site: e.site, at: e.at, line: i });
  });
  return out;
}

/** Newest first; lines written at the same minute keep their file order (later line first). */
const newest = (a: Event, b: Event) => time(b.at) - time(a.at) || b.line - a.line;
const approx = (e: Record<string, unknown>) => e.atApprox === true;

export function carbonOf(c: unknown): Carbon | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  return { gramsFirst: num(o.gramsFirst), gramsReturn: num(o.gramsReturn), gramsAfterPlay: num(o.gramsAfterPlay), green: typeof o.green === 'boolean' ? o.green : null, model: str(o.model) };
}
function smokeOf(e: Event): Smoke {
  return {
    at: e.at, approx: approx(e), result: str(e.result) ?? 'unknown', gate: e.gate && typeof e.gate === 'object' ? e.gate as Record<string, unknown> : null,
    renders: typeof e.renders === 'boolean' ? e.renders : null, play: str(e.play), consoleErrors: num(e.consoleErrors), note: str(e.note) ?? '', carbon: carbonOf(e.carbon),
  };
}
/** "owner" is shown as "the owner"; no approver (a preview) is null. */
export const approver = (v: unknown) => (v === 'owner' ? 'the owner' : typeof v === 'string' && v ? v : null);
const checksOf = (v: unknown): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x)])) : {});

function rowOf(e: Event, smokes: Event[]): Row {
  const sm = [...smokes].sort(newest);
  const withCarbon = sm.find((s) => s.carbon && typeof s.carbon === 'object');
  // The verdict is the newest smoke that is not only a carbon measurement, else the newest.
  const verdict = sm.find((s) => !(s.carbon && s.note === 'carbon measurement')) ?? sm[0];
  return {
    kind: e.event, site: e.site, at: e.at, approx: approx(e), backfill: e.backfill === true,
    target: str(e.target), commit: str(e.commit), deploymentId: str(e.deploymentId), url: str(e.url), alias: str(e.alias),
    distSha256: str(e.distSha256), maiaUi: str(e.maiaUi), approvedBy: approver(e.approvedBy), approval: str(e.approval) ?? '', by: str(e.by) ?? '',
    checks: checksOf(e.checks), smoke: verdict ? smokeOf(verdict) : null, smokes: sm.length, carbon: withCarbon ? carbonOf(withCarbon.carbon) : null,
    step: str(e.step), note: str(e.note) ?? '',
  };
}

/** Every deploy (and every fail, and any smoke with no deploy line) per site, newest first, smoke lines joined on
 *  deploymentId. Nothing is dropped: the history is the file. */
export function history(events: Event[]): Record<string, Row[]> {
  const smokes = new Map<string, Event[]>();
  for (const e of events) if (e.event === 'smoke' && typeof e.deploymentId === 'string') smokes.set(`${e.site}|${e.deploymentId}`, [...(smokes.get(`${e.site}|${e.deploymentId}`) ?? []), e]);
  const deployed = new Set(events.filter((e) => e.event === 'deploy' && typeof e.deploymentId === 'string').map((e) => `${e.site}|${e.deploymentId}`));
  const out: Record<string, Row[]> = {};
  for (const e of [...events].sort(newest)) {
    let r: Row;
    if (e.event === 'deploy') r = rowOf(e, typeof e.deploymentId === 'string' ? smokes.get(`${e.site}|${e.deploymentId}`) ?? [] : []);
    else if (e.event === 'fail' || e.event === 'rollback') r = rowOf(e, []);   // a rollback (starfield's Cloudflare page) names the deployment it went back to
    else if (typeof e.deploymentId !== 'string' || !deployed.has(`${e.site}|${e.deploymentId}`)) r = rowOf(e, [e]);   // a smoke with no deploy line
    else continue;
    (out[e.site] ??= []).push(r);
  }
  return out;
}

/** A site's live build: its latest "deploy" or "rollback" line with target "production". */
export const liveOf = (rows: Row[] = []) => rows.find((r) => (r.kind === 'deploy' || r.kind === 'rollback') && r.target === 'production') ?? null;

function stepOf(v: unknown): Step | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const name = str(o.name) ?? '', state = str(o.state) ?? 'unknown';
  return { name, state, at: str(o.at), note: str(o.note) ?? '', waiting: isWaiting(name, state) };
}
/** A step waiting for the owner's yes: state "waiting", or a running step named for an approval. */
export const isWaiting = (name: string, state: string) => state === 'waiting' || /^(wait|waiting)[-_ ]?/i.test(state) || (state === 'running' && /approv|owner|confirm|\byes\b/i.test(name));
function runOf(v: unknown): Run | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const steps = (Array.isArray(o.steps) ? o.steps : []).map(stepOf).filter((s): s is Step => s !== null);
  return { site: str(o.site) ?? '', target: str(o.target) ?? '', commit: str(o.commit) ?? '', startedAt: str(o.startedAt), step: str(o.step) ?? '', steps, waiting: steps.find((s) => s.waiting) ?? null };
}
/** status.json, leniently: a missing or broken file is "nothing running". */
export function parseStatus(text: string | null): Status {
  let o: Record<string, unknown> = {};
  try { const j = text ? JSON.parse(text) : {}; if (j && typeof j === 'object' && !Array.isArray(j)) o = j; } catch { /* empty */ }
  const live = o.live && typeof o.live === 'object' && !Array.isArray(o.live) ? o.live as Status['live'] : {};
  return { updatedAt: str(o.updatedAt), running: runOf(o.running), last: runOf(o.last), live, pipeline: pipelineOf(o.pipeline) };
}
const aggOf = (v: unknown): Agg | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => num(o[k]) ?? 0;
  return num(o.last) === null ? null : { last: n('last'), median: n('median'), p90: n('p90'), trendPct: n('trendPct'), n: n('n') };
};
export function pipelineOf(v: unknown): Record<string, PipelineSite> {
  if (!v || typeof v !== 'object') return {};
  const p = v as { sites?: Record<string, Record<string, unknown>>; stats?: Record<string, Record<string, unknown>> };
  const out: Record<string, PipelineSite> = {};
  for (const id of new Set([...Object.keys(p.sites ?? {}), ...Object.keys(p.stats ?? {})])) {
    const s = p.sites?.[id] ?? {}, st = p.stats?.[id] ?? {};
    const awaiting = (Array.isArray(s.awaiting) ? s.awaiting : []).map((a: Record<string, unknown>) => ({
      commit: str(a.commit) ?? '', url: str(a.url) ?? '', smoke: str(a.smoke) ?? '', summary: str(a.summary) ?? '',
      approve: `deploy approve ${id} ${str(a.commit) ?? ''} --dist ${(str(a.distSha256) ?? '').slice(0, 12)}`,
      dist: (str(a.distSha256) ?? '').slice(0, 12), at: str(a.at) ?? '', superseded: false, subject: null, onMain: null,
    })).filter((a) => a.commit);
    // Only the newest preview of a site can be approved from the page; every older one is superseded.
    const newest = awaiting.reduce((m, a) => (time(a.at) > m ? time(a.at) : m), -1);
    awaiting.forEach((a) => { a.superseded = awaiting.length > 1 && time(a.at) < newest; });
    out[id] = { state: str(s.state) ?? 'idle', error: str(s.lastError), awaiting, gzip: aggOf(st.gzip), build: aggOf(st.build), lastSummary: awaiting[0]?.summary || null };
  }
  return out;
}
const readText = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
export const readStatus = (dir = deploysDir()) => parseStatus(readText(join(dir, 'status.json')));
export const readEvents = (dir = deploysDir()) => parseDeploys(readText(join(dir, 'deploys.jsonl')) ?? '');

// ---- the gate, from the site PIN's state file ----
export interface Gate { pin: 'on' | 'failed' | 'unknown'; owner: 'on' | 'failed' | 'unknown'; guestExpires: string | null; guestExpired: boolean | null; checkedAt: string | null }
/** A date only (YYYY-MM-DD, this Mac's day), never a time or the code. */
export const dateOnly = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function gateOf(project: string, state: { pushes?: Push[]; guestExpires?: string }, now = Date.now()): Gate {
  const pushes = (state.pushes ?? []).filter((p) => p && p.project === project && p.env === 'production');
  const of = (secret: string | undefined) => {
    const ps = pushes.filter((p) => (p.secret ?? 'PIN_HASH') === (secret ?? 'PIN_HASH')).sort((a, b) => time(b.at) - time(a.at));
    return !ps.length ? 'unknown' as const : ps[0]!.ok ? 'on' as const : 'failed' as const;
  };
  const guestPushed = pushes.some((p) => p.secret === 'GUEST_EXPIRES' && p.ok);
  const exp = guestPushed && state.guestExpires ? state.guestExpires : null;
  const latest = pushes.map((p) => p.at).sort().at(-1) ?? null;
  return { pin: of(undefined), owner: of('OWNER_TOKEN_KEY'), guestExpires: exp ? dateOnly(exp) : null, guestExpired: exp ? time(exp) < now : null, checkedAt: latest };
}

// ---- the repo: read-only git ----
export interface Repo { name: string | null; found: boolean; head: string | null; behind: number | null; path: string | null; why: string }
export type Git = (args: string[], cwd: string) => { code: number; out: string };
export const git: Git = (args, cwd) => {
  const r = Bun.spawnSync(['nice', '-n', '10', 'git', '--no-optional-locks', ...args], { cwd, stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { code: r.exitCode ?? 1, out: r.stdout.toString().trim() };
};
const SHA = /^[0-9a-f]{7,40}$/;
/** How many commits the repo's HEAD is past the live commit (only those touching the site's folder, when it has one). */
export function repoOf(site: string, repoName: string | null, commit: string | null, run: Git = git, repos = REPOS): Repo {
  const path = repoName === 'project-repo' ? (REPO_PATHS[site] ?? null) : null;
  const dir = repoName ? repos[repoName] : undefined;
  const base = { name: repoName, path, head: null, behind: null };
  if (!dir || !existsSync(join(dir, '.git'))) return { ...base, found: false, why: repoName ? `no checkout of ${repoName} on this Mac` : 'no repo in the record' };
  const head = run(['rev-parse', '--short', 'HEAD'], dir);
  if (head.code !== 0) return { ...base, found: true, why: 'git could not read HEAD' };
  if (!commit || !SHA.test(commit)) return { ...base, found: true, head: head.out, why: 'no live commit' };
  const n = run(['rev-list', '--count', `${commit}..HEAD`, ...(path ? ['--', path] : [])], dir);
  if (n.code !== 0 || !/^\d+$/.test(n.out)) return { ...base, found: true, head: head.out, why: `the live commit ${commit} is not in this checkout` };
  return { ...base, found: true, head: head.out, behind: Number(n.out), why: '' };
}

// ---- health: one HEAD, no cookies, cached ----
export interface Health { state: 'up' | 'gated' | 'down' | 'unknown'; code: number | null; at: string; ms: number | null; url: string | null }
export type Probe = (url: string) => Promise<{ status: number }>;
export const probe: Probe = (url) => fetch(url, { method: 'HEAD', redirect: 'manual', credentials: 'omit', headers: { 'User-Agent': 'ozo-command-health' }, signal: AbortSignal.timeout(4000) });
export const HEALTH_TTL = 60_000;
const healthCache = new Map<string, { t: number; h: Promise<Health> }>();
export const clearHealth = () => healthCache.clear();
export const healthState = (code: number): Health['state'] => (code === 401 ? 'gated' : code >= 200 && code < 400 ? 'up' : 'down');
export function health(url: string | null, p: Probe = probe, now = Date.now()): Promise<Health> {
  if (!url || !/^https:\/\//.test(url)) return Promise.resolve({ state: 'unknown', code: null, at: new Date(now).toISOString(), ms: null, url });
  const c = healthCache.get(url);
  if (c && now - c.t < HEALTH_TTL) return c.h;
  const t0 = performance.now();
  const h = p(url).then((r) => ({ state: healthState(r.status), code: r.status, at: new Date(now).toISOString(), ms: Math.round(performance.now() - t0), url }))
    .catch(() => ({ state: 'down' as const, code: null, at: new Date(now).toISOString(), ms: null, url }));
  healthCache.set(url, { t: now, h });
  return h;
}

// ---- the whole page ----
export interface Site { id: string; address: string | null; live: Row | null; repo: Repo; gate: Gate; health: Health; deploys: number; smokeGate: Record<string, unknown> | null; pipeline: PipelineSite | null }
export interface Overview { dir: string; exists: boolean; sites: Site[]; history: Record<string, Row[]>; status: Status; mtime: number | null }

export const siteIds = (hist: Record<string, Row[]>, status: Status) =>
  [...new Set([...KNOWN, ...Object.keys(hist).filter((s) => hist[s]!.some((r) => r.kind === 'deploy' && r.target === 'production')), ...Object.keys(status.live), ...Object.keys(status.pipeline)])]
    .sort((a, b) => (ORDER.indexOf(a) < 0 ? 99 : ORDER.indexOf(a)) - (ORDER.indexOf(b) < 0 ? 99 : ORDER.indexOf(b)) || a.localeCompare(b));

/** Which checkout a site's builds come from when the record has no repo name yet. */
const pipelineRepo = (id: string) => (id === 'ozo-site' ? 'ozo-site' : id === 'viviv-site' ? 'viviv-site' : 'ozo');
const repoDirOf = (name: string | null, repos: Record<string, string>) => { const d = name ? repos[name] : undefined; return d && existsSync(join(d, '.git')) ? d : null; };
/** Each waiting build's commit subject (one line, read only; null when the commit is not in the checkout). */
export function withSubjects(p: PipelineSite | null, dir: string | null, run: Git): PipelineSite | null {
  if (!p || !dir) return p;
  return { ...p, awaiting: p.awaiting.map((a) => {
    if (!SHA.test(a.commit)) return { ...a, subject: null };
    const r = run(['log', '-1', '--format=%s', a.commit], dir);
    // On main? 0 yes, 1 no, anything else (the commit is not in the checkout at all) also means it can no longer be approved.
    const m = run(['merge-base', '--is-ancestor', a.commit, 'main'], dir);
    return { ...a, subject: r.code === 0 && r.out ? r.out.split('\n')[0]!.slice(0, 120) : null, onMain: m.code === 0 };
  }) };
}

export interface Deps { dir?: string; pinState?: string; git?: Git; probe?: Probe; repos?: Record<string, string>; now?: number }
export async function overview(d: Deps = {}): Promise<Overview> {
  const dir = d.dir ?? deploysDir();
  const events = readEvents(dir), status = readStatus(dir), hist = history(events);
  const pin = readPinState(d.pinState ?? pinStatePath());
  const ids = siteIds(hist, status);
  const sites = await Promise.all(ids.map(async (id): Promise<Site> => {
    const live = liveOf(hist[id]);
    const s = status.live[id];
    const address = live?.alias ?? live?.url ?? str(s?.url);
    const repoName = live ? str(events.find((e) => e.event === 'deploy' && e.site === id && e.deploymentId === live.deploymentId)?.repo) ?? str(events.find((e) => e.event === 'deploy' && e.site === id)?.repo) : null;
    const repo = repoOf(id, repoName, live?.commit ?? str(s?.commit), d.git ?? git, d.repos ?? REPOS);
    return {
      id, address, live,
      repo,
      gate: gateOf(id, pin, d.now), health: await health(address, d.probe ?? probe, d.now),
      deploys: (hist[id] ?? []).filter((r) => r.kind === 'deploy').length,
      smokeGate: live?.smoke?.gate ?? null,
      pipeline: withSubjects(status.pipeline[id] ?? null, (repoDirOf(repoName, d.repos ?? REPOS) ?? repoDirOf(pipelineRepo(id), d.repos ?? REPOS)), d.git ?? git),
    };
  }));
  let mtime: number | null = null; try { mtime = statSync(join(dir, 'deploys.jsonl')).mtimeMs; } catch { /* none yet */ }
  return { dir: dir.replace(/^\/Users\/[^/]+/, '~'), exists: existsSync(dir), sites, history: hist, status, mtime };
}
