// Cloudflare in starfield (#/command/cloudflare, dev build only): what the owner used to click through Cloudflare's
// dashboard for. Reads are free: Pages projects with their live and recent deployments, custom domains with status,
// the viviv.io zone's DNS records (read only), Web Analytics auto-install per site, R2 buckets and lifecycle rules.
// Four changes, each run only from the page after the owner's click and a confirm that names what changes:
// roll back a Pages project, attach a custom domain, delete a non-production deployment, turn Web Analytics
// auto-install off. No DNS change and no token change here. The MCP server and agents only read (/api/cloudflare GET).
// Answers carry only the fields below: never a token, env var, analytics token, snippet or account id.
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deploysDir, ORDER } from '../sites/index';
import { accountId, errorText, makeCall, setupState, type Call, type CfAnswer, type Secret } from './api';

export { ACCOUNT_ITEM, TOKEN_ITEM } from './api';

/** Zones whose DNS and analytics are shown (OZO_CF_ZONES, comma separated, to change). */
export const zones = (env = process.env) => (env.OZO_CF_ZONES || 'viviv.io').split(',').map((s) => s.trim()).filter(Boolean);
/** The Pages projects the deploy pipeline previews and records (project name = site id). */
export const PIPELINE = ORDER;

/** The exact scopes the token needs (README.md and the Not set up state say the same). */
export const SCOPES = [
  { scope: 'Account › Cloudflare Pages › Edit', why: 'list projects, deployments and domains; roll back, delete a preview deployment, attach a domain' },
  { scope: 'Account › Workers R2 Storage › Read', why: 'list R2 buckets and their lifecycle rules' },
  { scope: 'Account › Account Settings › Read', why: 'list Web Analytics sites and whether auto-install is on' },
  { scope: 'Zone › Zone › Read (viviv.io only)', why: 'find the viviv.io zone' },
  { scope: 'Zone › DNS › Read (viviv.io only)', why: 'list its DNS records (read only)' },
  { scope: 'Account › Account Analytics › Read', why: 'Analytics: visits, pages, referrers, countries, devices and Core Web Vitals per site (Web Analytics)' },
  { scope: 'Zone › Analytics › Read (viviv.io only)', why: 'Analytics: requests, bandwidth, cache, status codes, top paths and threats for viviv.io' },
] as const;
/** Only for the Web Analytics off switch; without it that one action says Cloudflare refused, and the rest works. */
export const OPTIONAL_SCOPES = [{ scope: 'Account › Account Settings › Edit (instead of Read)', why: 'turn Web Analytics auto-install off from starfield' }] as const;
export const SETUP_STEPS = [
  'Cloudflare dashboard → My Profile → API Tokens → Create Token → Custom token.',
  'Permissions: the scopes listed here. Account Resources: Include → your account. Zone Resources: Include → Specific zone → viviv.io.',
  'Optional: Client IP Address Filtering to your own addresses, and a TTL.',
  'Create it, then store it (you type the token; it never goes in a file or a chat):',
  'security add-generic-password -a "$USER" -s ozo-cloudflare-api -w',
  'Store the account id (dashboard → the account → Overview, right column):',
  'security add-generic-password -a "$USER" -s ozo-cloudflare-account -w',
  'Reload this page.',
];

/* Shapes (only these fields ever leave the server) ---------------------------------------------------------------- */

export interface Deployment {
  id: string; shortId: string; environment: 'production' | 'preview' | string; url: string | null; created: string | null;
  branch: string | null; commit: string | null; message: string | null; aliases: string[]; stage: string | null; status: string | null;
  trigger: string | null; live: boolean;
}
export interface Domain { name: string; status: string; validation: string | null; verification: string | null; error: string | null; created: string | null }
export interface Project {
  name: string; subdomain: string | null; productionBranch: string | null; created: string | null; pipeline: boolean;
  live: Deployment | null; deployments: Deployment[]; domains: Domain[]; errors: string[];
}
export interface DnsRecord { type: string; name: string; content: string; proxied: boolean | null; ttl: number | null; comment: string | null }
export interface ZoneInfo { name: string; status: string | null; dns: DnsRecord[]; error: string | null }
export interface AnalyticsSite { siteTag: string; host: string | null; zone: string | null; autoInstall: boolean; enabled: boolean | null; created: string | null }
export interface LifecycleRule { id: string; enabled: boolean; prefix: string; deleteAfter: string | null; abortUploadsAfter: string | null; storageClass: string[] }
export interface Bucket { name: string; created: string | null; location: string | null; storageClass: string | null; rules: LifecycleRule[]; error: string | null }
export type Data = 'live' | 'partial' | 'missing';
export interface Overview {
  data: Data; setup: { token: boolean; account: boolean; ready: boolean; scopes: typeof SCOPES; optional: typeof OPTIONAL_SCOPES; steps: string[] };
  why: string | null; at: string; projects: Project[]; zones: ZoneInfo[]; analytics: AnalyticsSite[]; analyticsError: string | null;
  buckets: Bucket[]; bucketsError: string | null; errors: string[];
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arr = (v: unknown) => (Array.isArray(v) ? v : []);

export function deploymentOf(v: unknown, liveId: string | null = null): Deployment | null {
  const d = obj(v); const id = str(d.id); if (!id) return null;
  const meta = obj(obj(d.deployment_trigger).metadata), stage = obj(d.latest_stage);
  const hash = str(meta.commit_hash);
  return {
    id, shortId: str(d.short_id) ?? id.slice(0, 8), environment: str(d.environment) ?? 'unknown', url: str(d.url), created: str(d.created_on),
    branch: str(meta.branch), commit: hash ? hash.slice(0, 12) : null, message: str(meta.commit_message)?.split('\n')[0]!.slice(0, 120) ?? null,
    aliases: arr(d.aliases).filter((a): a is string => typeof a === 'string'), stage: str(stage.name), status: str(stage.status),
    trigger: str(obj(d.deployment_trigger).type), live: liveId === id,
  };
}
export function domainOf(v: unknown): Domain | null {
  const d = obj(v); const name = str(d.name); if (!name) return null;
  const val = obj(d.validation_data), ver = obj(d.verification_data);
  return { name, status: str(d.status) ?? 'unknown', validation: str(val.status), verification: str(ver.status), error: str(val.error_message) ?? str(ver.error_message), created: str(d.created_on) };
}
export function dnsOf(v: unknown): DnsRecord | null {
  const d = obj(v); const type = str(d.type), name = str(d.name); if (!type || !name) return null;
  return { type, name, content: str(d.content) ?? '', proxied: typeof d.proxied === 'boolean' ? d.proxied : null, ttl: typeof d.ttl === 'number' ? d.ttl : null, comment: str(d.comment) };
}
export function analyticsOf(v: unknown): AnalyticsSite | null {
  const d = obj(v); const tag = str(d.site_tag); if (!tag) return null;
  const rs = obj(d.ruleset);
  const host = str(d.host) ?? str(obj(arr(d.rules)[0]).host);
  return { siteTag: tag, host, zone: str(rs.zone_name), autoInstall: d.auto_install === true, enabled: typeof rs.enabled === 'boolean' ? rs.enabled : null, created: str(d.created) };
}
const age = (c: unknown) => { const o = obj(c); return typeof o.maxAge === 'number' ? `${Math.round(o.maxAge / 86400)} days` : str(o.date) ? `on ${String(o.date).slice(0, 10)}` : null; };
export function ruleOf(v: unknown): LifecycleRule | null {
  const r = obj(v); const id = str(r.id); if (!id) return null;
  return {
    id, enabled: r.enabled === true, prefix: str(obj(r.conditions).prefix) ?? '',
    deleteAfter: age(obj(r.deleteObjectsTransition).condition), abortUploadsAfter: age(obj(r.abortMultipartUploadsTransition).condition),
    storageClass: arr(r.storageClassTransitions).map((t) => `${str(obj(t).storageClass) ?? '?'} after ${age(obj(t).condition) ?? '?'}`),
  };
}

export { liveLinks, type LiveLink } from './links';

/* Reading ---------------------------------------------------------------------------------------------------------- */

export interface Deps { secret?: Secret; call?: Call; env?: NodeJS.ProcessEnv; now?: () => Date; dir?: string; /** false: neither read nor fill the 30 s cache (demo data). */ cache?: boolean }
const callOf = (d: Deps) => d.call ?? makeCall(d.secret);
const pathSeg = (s: string) => encodeURIComponent(s);
export const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,57}$/;
export const DEPLOYMENT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const TAG_RE = /^[0-9a-f]{32}$/;

function notReady(setup: { token: boolean; account: boolean }, why: string, now: Date): Overview {
  return {
    data: 'missing', setup: { ...setup, ready: false, scopes: SCOPES, optional: OPTIONAL_SCOPES, steps: SETUP_STEPS }, why, at: now.toISOString(),
    projects: [], zones: [], analytics: [], analyticsError: null, buckets: [], bucketsError: null, errors: [],
  };
}

/** What the R2 tab says when R2 isn't turned on for the account (Cloudflare's 10042). */
export const R2_OFF = 'R2 isn\'t turned on for this account. Nothing to show; turning it on happens in Cloudflare\'s dashboard.';

let cache: { t: number; v: Overview } | null = null;
export const CACHE_MS = 30_000;
export const clearCache = () => { cache = null; };

export async function overview(d: Deps = {}, fresh = false): Promise<Overview> {
  const now = (d.now ?? (() => new Date()))();
  const useCache = d.cache !== false;
  if (useCache && !fresh && cache && now.getTime() - cache.t < CACHE_MS) return cache.v;
  const setup = setupState(d.secret);
  if (!setup.token || !setup.account) return notReady(setup, `${!setup.token ? 'no API token' : 'no account id'} in the Keychain yet`, now);
  const acc = accountId(d.secret);
  if (!acc) return notReady(setup, 'the account id in the Keychain is not 32 hex characters', now);
  const call = callOf(d), errors: string[] = [];
  const A = `/accounts/${acc}`;

  const projectsAns = await call<unknown[]>('GET', `${A}/pages/projects`);
  if (!projectsAns.ok) errors.push(`Pages projects: ${errorText(projectsAns)}`);
  const projects = await Promise.all(arr(projectsAns.result).map(async (p): Promise<Project> => {
    const o = obj(p); const name = str(o.name) ?? '?';
    const liveId = str(obj(o.canonical_deployment).id);
    const perr: string[] = [];
    const [deps, doms] = await Promise.all([
      call<unknown[]>('GET', `${A}/pages/projects/${pathSeg(name)}/deployments?per_page=15&page=1`),
      call<unknown[]>('GET', `${A}/pages/projects/${pathSeg(name)}/domains`),
    ]);
    if (!deps.ok) perr.push(`deployments: ${errorText(deps)}`);
    if (!doms.ok) perr.push(`domains: ${errorText(doms)}`);
    const deployments = arr(deps.result).map((x) => deploymentOf(x, liveId)).filter((x): x is Deployment => !!x);
    const live = deployments.find((x) => x.live) ?? deploymentOf(o.canonical_deployment, liveId);
    return {
      name, subdomain: str(o.subdomain), productionBranch: str(o.production_branch), created: str(o.created_on), pipeline: PIPELINE.includes(name),
      live, deployments, domains: arr(doms.result).map(domainOf).filter((x): x is Domain => !!x), errors: perr,
    };
  }));
  projects.sort((a, b) => Number(b.pipeline) - Number(a.pipeline) || (PIPELINE.indexOf(a.name) - PIPELINE.indexOf(b.name)) || a.name.localeCompare(b.name));
  for (const p of projects) for (const e of p.errors) errors.push(`${p.name} ${e}`);

  const zoneList = await Promise.all(zones(d.env).map(async (zn): Promise<ZoneInfo> => {
    const z = await call<unknown[]>('GET', `/zones?name=${encodeURIComponent(zn)}`);
    const zo = obj(arr(z.result)[0]); const id = str(zo.id);
    if (!z.ok || !id) return { name: zn, status: null, dns: [], error: z.ok ? 'not on this account, or the token has no Zone Read for it' : errorText(z) };
    const r = await call<unknown[]>('GET', `/zones/${pathSeg(id)}/dns_records?per_page=100`);
    return { name: zn, status: str(zo.status), dns: arr(r.result).map(dnsOf).filter((x): x is DnsRecord => !!x).sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type)), error: r.ok ? null : errorText(r) };
  }));
  for (const z of zoneList) if (z.error) errors.push(`${z.name}: ${z.error}`);

  const rum = await call<unknown[]>('GET', `${A}/rum/site_info/list`);
  const analytics = arr(rum.result).map(analyticsOf).filter((x): x is AnalyticsSite => !!x);
  const analyticsError = rum.ok ? null : errorText(rum);
  if (analyticsError) errors.push(`Web Analytics: ${analyticsError}`);

  const r2 = await call<{ buckets?: unknown[] }>('GET', `${A}/r2/buckets`);
  // R2 not turned on for the account (10042) is a state, not a failure: said calmly on the R2 tab only.
  const r2Off = !r2.ok && r2.errors.some((e) => e.code === 10042);
  const bucketsError = r2.ok ? null : r2Off ? R2_OFF : errorText(r2);
  if (bucketsError && !r2Off) errors.push(`R2: ${bucketsError}`);
  const buckets = await Promise.all(arr(obj(r2.result).buckets).map(async (b): Promise<Bucket> => {
    const o = obj(b); const name = str(o.name) ?? '?';
    const l = await call<{ rules?: unknown[] }>('GET', `${A}/r2/buckets/${pathSeg(name)}/lifecycle`);
    return { name, created: str(o.creation_date), location: str(o.location), storageClass: str(o.storage_class), rules: arr(obj(l.result).rules).map(ruleOf).filter((x): x is LifecycleRule => !!x), error: l.ok ? null : errorText(l) };
  }));

  const v: Overview = {
    data: !projectsAns.ok && errors.length ? 'missing' : errors.length ? 'partial' : 'live',
    setup: { ...setup, ready: true, scopes: SCOPES, optional: OPTIONAL_SCOPES, steps: SETUP_STEPS }, why: errors.length ? errors.join(' · ') : null,
    at: now.toISOString(), projects, zones: zoneList, analytics, analyticsError, buckets, bucketsError, errors,
  };
  if (useCache) cache = { t: now.getTime(), v };
  return v;
}

/* The deploy record: rollbacks and the other changes go in deploys.jsonl, and a rollback updates status.json ---- */

const SECRETISH = /pbkdf2|\$\d{5,6}\$|-----BEGIN|^[A-Za-z0-9_-]{40,}$/;
export function assertClean(v: unknown, key = ''): void {
  if (typeof v === 'string') { if (SECRETISH.test(v)) throw new Error(`cloudflare record: "${key}" looks like a secret; refusing`); }
  else if (Array.isArray(v)) v.forEach((x) => assertClean(x, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
    if (/pin$|^pin|secret|token|password|cookie|apikey/i.test(k)) throw new Error(`cloudflare record: field "${k}" is not allowed`);
    assertClean(x, k);
  }
}
export function record(e: Record<string, unknown> & { event: string; site: string }, dir = deploysDir(), now = new Date()) {
  const line = { v: 1, at: now.toISOString(), ...e, by: 'owner (starfield Cloudflare page)' };
  assertClean(line);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'deploys.jsonl'), JSON.stringify(line) + '\n');
  return line;
}
/** After a rollback: status.json's live entry is the deployment now serving, and the pipeline's site says it was
 *  rolled back (deploy status prints it), so neither still names the build that was replaced. */
export function recordRollbackStatus(site: string, r: { from: string | null; to: string; commit: string | null; url: string | null; at: string }, dir = deploysDir()) {
  const f = join(dir, 'status.json');
  let s: Record<string, unknown> = {};
  try { s = JSON.parse(readFileSync(f, 'utf8')); } catch { /* start one */ }
  if (!s.v) Object.assign(s, { v: 1, running: null, live: {} });
  const live = obj(s.live);
  live[site] = { commit: r.commit, deploymentId: r.to, url: r.url, at: r.at, smoke: null, via: 'rollback' };
  s.live = live;
  const p = obj(s.pipeline), sites = obj(p.sites);
  if (Object.keys(p).length) {
    const st = obj(sites[site]);
    sites[site] = { ...st, ...(st.state ? {} : { state: 'production', failures: 0, awaiting: [] }), rollback: { from: r.from, to: r.to, commit: r.commit, at: r.at, by: 'owner (starfield)' } };
    p.sites = sites; s.pipeline = p;
  }
  s.updatedAt = r.at;
  assertClean(s);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.status.cf.${process.pid}.json`);
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  renameSync(tmp, f);
}

/* Changes (the page's confirmed actions only) ---------------------------------------------------------------------- */

export interface Done { done: boolean; message: string }
const no = (message: string): Done => ({ done: false, message });
async function ready(d: Deps): Promise<{ call: Call; A: string } | Done> {
  const acc = accountId(d.secret);
  if (!acc || !setupState(d.secret).token) return no('Cloudflare is not set up on this Mac (Keychain items missing)');
  return { call: callOf(d), A: `/accounts/${acc}` };
}
const isDone = (x: unknown): x is Done => !!x && typeof x === 'object' && 'done' in x;

async function projectNow(call: Call, A: string, project: string) {
  const p = await call<Record<string, unknown>>('GET', `${A}/pages/projects/${pathSeg(project)}`);
  return p;
}
async function deploymentNow(call: Call, A: string, project: string, id: string) {
  return call<Record<string, unknown>>('GET', `${A}/pages/projects/${pathSeg(project)}/deployments/${pathSeg(id)}`);
}

/** Roll a Pages project back to one of its earlier production deployments. Refuses when the live deployment is not
 *  the one the page showed (someone deployed in between), or the target is a preview, failed, or already live. */
export async function rollback(d: Deps, a: { project?: unknown; to?: unknown; expectLive?: unknown }): Promise<Done> {
  const project = String(a.project ?? ''), to = String(a.to ?? ''), expect = String(a.expectLive ?? '');
  if (!PROJECT_RE.test(project) || !DEPLOYMENT_RE.test(to) || !DEPLOYMENT_RE.test(expect)) return no('say a project, the deployment to roll back to, and the live one you saw');
  const r = await ready(d); if (isDone(r)) return r;
  const p = await projectNow(r.call, r.A, project);
  if (!p.ok) return no(`could not read ${project}: ${errorText(p)}`);
  const liveId = str(obj(obj(p.result).canonical_deployment).id);
  if (liveId !== expect) return no(`${project}'s live deployment changed since the page loaded (now ${liveId?.slice(0, 8) ?? 'none'}); reload and look again`);
  if (to === liveId) return no('that deployment is already live');
  const t = await deploymentNow(r.call, r.A, project, to);
  if (!t.ok) return no(`could not read that deployment: ${errorText(t)}`);
  const dep = deploymentOf(t.result, liveId)!;
  if (dep.environment !== 'production') return no('only a production deployment can be rolled back to');
  if (dep.status && dep.status !== 'success') return no(`that deployment did not finish (${dep.stage} ${dep.status})`);
  const res = await r.call('POST', `${r.A}/pages/projects/${pathSeg(project)}/deployments/${pathSeg(to)}/rollback`);
  if (!res.ok) return no(`Cloudflare refused the rollback: ${errorText(res)}`);
  clearCache();
  const at = (d.now ?? (() => new Date()))().toISOString();
  const from = deploymentOf(obj(p.result).canonical_deployment);
  let note = '';
  try {
    record({ event: 'rollback', site: project, target: 'production', fromDeploymentId: liveId, fromCommit: from?.commit ?? null, deploymentId: to, commit: dep.commit, url: dep.url, note: 'Pages rollback from starfield' }, d.dir, new Date(at));
    if (PIPELINE.includes(project)) recordRollbackStatus(project, { from: liveId, to, commit: dep.commit, url: dep.url, at }, d.dir);
  } catch (e) { note = ` (but the deploy record could not be written: ${(e as Error).message})`; }
  return { done: true, message: `${project} is now serving ${dep.shortId}${dep.commit ? ` (${dep.commit.slice(0, 7)})` : ''}; it was ${liveId?.slice(0, 8)}${note}` };
}

/** Attach a custom domain to a Pages project. DNS is not touched: until a CNAME to <project>.pages.dev exists in the
 *  zone, the domain stays pending (Cloudflare's dashboard adds it for you; starfield doesn't). */
export async function attachDomain(d: Deps, a: { project?: unknown; name?: unknown }): Promise<Done> {
  const project = String(a.project ?? ''), name = String(a.name ?? '').trim().toLowerCase();
  if (!PROJECT_RE.test(project)) return no('say a project');
  if (!HOST_RE.test(name)) return no('that is not a host name (like fm.viviv.io)');
  const r = await ready(d); if (isDone(r)) return r;
  const cur = await r.call<unknown[]>('GET', `${r.A}/pages/projects/${pathSeg(project)}/domains`);
  if (!cur.ok) return no(`could not read ${project}'s domains: ${errorText(cur)}`);
  if (arr(cur.result).some((x) => str(obj(x).name) === name)) return no(`${name} is already on ${project}`);
  const res = await r.call<unknown>('POST', `${r.A}/pages/projects/${pathSeg(project)}/domains`, { name });
  if (!res.ok) return no(`Cloudflare refused: ${errorText(res)}`);
  clearCache();
  const dom = domainOf(res.result);
  try { record({ event: 'domain', site: project, domain: name, action: 'attach', status: dom?.status ?? null }, d.dir); } catch { /* the change stands */ }
  return { done: true, message: `${name} added to ${project} (${dom?.status ?? 'pending'}). It goes active once DNS points at ${project}.pages.dev.` };
}

/** Delete one preview deployment, permanently. Refuses production deployments, the live one, and one that still
 *  carries a branch alias (Cloudflare keeps the newest deployment per alias). */
export async function deleteDeployment(d: Deps, a: { project?: unknown; id?: unknown }): Promise<Done> {
  const project = String(a.project ?? ''), id = String(a.id ?? '');
  if (!PROJECT_RE.test(project) || !DEPLOYMENT_RE.test(id)) return no('say a project and a deployment');
  const r = await ready(d); if (isDone(r)) return r;
  const p = await projectNow(r.call, r.A, project);
  if (!p.ok) return no(`could not read ${project}: ${errorText(p)}`);
  const liveId = str(obj(obj(p.result).canonical_deployment).id);
  if (id === liveId) return no('that is the live deployment');
  const t = await deploymentNow(r.call, r.A, project, id);
  if (!t.ok) return no(`could not read that deployment: ${errorText(t)}`);
  const dep = deploymentOf(t.result, liveId)!;
  if (dep.environment === 'production') return no('production deployments are kept (they are what a rollback goes back to)');
  if (dep.aliases.length) return no(`it is the newest on ${dep.aliases.join(', ')}; Cloudflare keeps that one`);
  const res = await r.call('DELETE', `${r.A}/pages/projects/${pathSeg(project)}/deployments/${pathSeg(id)}`);
  if (!res.ok) return no(`Cloudflare refused: ${errorText(res)}`);
  clearCache();
  try { record({ event: 'cloudflare', site: project, action: 'delete-deployment', deploymentId: id, commit: dep.commit, environment: dep.environment }, d.dir); } catch { /* the change stands */ }
  return { done: true, message: `deleted ${project} preview ${dep.shortId}${dep.commit ? ` (${dep.commit.slice(0, 7)})` : ''}` };
}

/** Turn Web Analytics auto-install (the injected beacon) off for one site. */
export async function analyticsOff(d: Deps, a: { siteTag?: unknown }): Promise<Done> {
  const tag = String(a.siteTag ?? '');
  if (!TAG_RE.test(tag)) return no('say a Web Analytics site');
  const r = await ready(d); if (isDone(r)) return r;
  const list = await r.call<unknown[]>('GET', `${r.A}/rum/site_info/list`);
  if (!list.ok) return no(`could not read Web Analytics: ${errorText(list)}`);
  const raw = obj(arr(list.result).find((x) => str(obj(x).site_tag) === tag));
  const site = analyticsOf(raw);
  if (!site) return no('no such Web Analytics site');
  if (!site.autoInstall) return no('auto-install is already off');
  const zoneTag = str(obj(raw.ruleset).zone_tag);
  const res = await r.call('PUT', `${r.A}/rum/site_info/${pathSeg(tag)}`, { auto_install: false, ...(zoneTag ? { zone_tag: zoneTag } : {}), ...(site.host ? { host: site.host } : {}) });
  if (!res.ok) return no(`Cloudflare refused${res.status === 403 ? ' (the token needs Account Settings: Edit for this one)' : ''}: ${errorText(res)}`);
  clearCache();
  try { record({ event: 'cloudflare', site: site.zone ?? site.host ?? 'web-analytics', action: 'analytics-auto-install-off', host: site.host, zone: site.zone }, d.dir); } catch { /* the change stands */ }
  return { done: true, message: `Web Analytics auto-install is off for ${site.host ?? site.zone ?? 'that site'}` };
}

export type { CfAnswer };
