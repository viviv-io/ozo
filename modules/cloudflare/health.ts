// Cloudflare place, Health tab (#/command/cloudflare/health): one read-only picture per site, put together from three
// reads that already exist and add no new Cloudflare call or permission:
//   - the Pages overview (modules/cloudflare/index.ts): live deployment, recent deployments, domains and their status,
//   - the analytics read (analytics.ts): zone traffic, edge visits per site, Web Analytics on or off,
//   - the Sites overview (modules/sites): commits the repo has past the live commit, the smoke verdict, previews waiting.
// Nothing is filled in: a number that could not be read is null and says why. Aggregates only; no token, no ids.
import type { Analytics, SiteStats, ZoneStats } from './analytics';
import type { Deployment, Overview, Project } from './index';
import type { Overview as SitesOverview, Site } from '../sites/index';

export type Level = 'bad' | 'warn' | 'info';
export interface Attention { site: string | null; level: Level; title: string; detail: string }
export interface DeployBrief { shortId: string; at: string | null; commit: string | null; message: string | null; status: string | null; environment: string; branch: string | null }
export interface DomainBrief { name: string; status: string; ssl: string | null; error: string | null }
export interface Counted { value: number | null; why: string | null }
export interface SiteHealth {
  site: string; address: string | null;
  live: { shortId: string; at: string | null; ageHours: number | null; commit: string | null; build: string | null } | null;
  /** The newest build of any kind: where the latest push ended up. */
  latest: DeployBrief | null;
  failed: DeployBrief[];
  notDeployed: Counted;
  smoke: { result: string | null; at: string | null; note: string | null } | null;
  /** Newest successful preview next to the live production deployment. */
  preview: { brief: DeployBrief; sameCommit: boolean; newerThanLive: boolean } | null;
  waiting: number;
  domains: DomainBrief[];
  webAnalytics: { state: 'on' | 'off' | 'unknown'; note: string };
  edge: { requests: number; visits: number } | null;
  timeline: DeployBrief[];
}
export interface ZoneBrief {
  name: string; requests: number; cachedShare: number | null; threats: number; bytes: number; pageViews: number;
  series: Array<{ t: string; requests: number; cachedRequests: number; threats: number }>;
  paths: Array<{ name: string; value: number }>; countries: Array<{ name: string; value: number }>; status: Array<{ name: string; value: number }>;
  note: string | null; error: string | null;
}
export interface Health {
  at: string; sites: SiteHealth[]; zones: ZoneBrief[]; attention: Attention[];
  needs: Array<{ scope: string; unlocks: string }>;
  /** What could not be read, in plain words, so a missing number is never mistaken for zero. */
  gaps: string[];
}

const brief = (d: Deployment): DeployBrief => ({ shortId: d.shortId, at: d.created, commit: d.commit, message: d.message, status: d.status, environment: d.environment, branch: d.branch });
const time = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);
const FAILED = new Set(['failure', 'failed', 'canceled']);

/** Newest first, as Cloudflare lists them, but not trusted to be. */
const newest = (a: Deployment, b: Deployment) => time(b.created) - time(a.created);

function siteHealth(p: Project, an: SiteStats | undefined, ss: Site | undefined, now: number, anReady: boolean, sitesRead: boolean): SiteHealth {
  const deps = [...p.deployments].sort(newest);
  const live = p.live;
  const latest = deps[0] ?? null;
  // Failed builds that still matter: newer than what is live (older failures are history, shown on the timeline).
  const failed = deps.filter((d) => d.status !== null && FAILED.has(d.status) && time(d.created) >= time(live?.created ?? null)).map(brief);
  const prev = deps.find((d) => d.environment === 'preview' && d.status === 'success') ?? null;
  const smoke = ss?.live?.smoke ?? null;
  let notDeployed: Counted;
  if (!ss) notDeployed = { value: null, why: sitesRead ? 'this project is not tracked in the Sites record' : 'the Sites record was not read' };
  else if (ss.repo.behind === null) notDeployed = { value: null, why: ss.repo.why || 'not counted' };
  else notDeployed = { value: ss.repo.behind, why: null };
  const wa = an?.webAnalytics;
  return {
    site: p.name, address: ss?.address ?? null,
    live: live ? { shortId: live.shortId, at: live.created, ageHours: live.created ? Math.max(0, Math.round((now - time(live.created)) / 3_600_000)) : null, commit: live.commit, build: live.status } : null,
    latest: latest ? brief(latest) : null,
    failed,
    notDeployed,
    smoke: smoke ? { result: smoke.result, at: smoke.at, note: smoke.note || null } : null,
    preview: prev ? { brief: brief(prev), sameCommit: !!prev.commit && prev.commit === live?.commit, newerThanLive: time(prev.created) > time(live?.created ?? null) } : null,
    waiting: ss?.pipeline?.awaiting.length ?? 0,
    domains: p.domains.map((d) => ({ name: d.name, status: d.status, ssl: d.validation, error: d.error })),
    webAnalytics: wa === true ? { state: 'on', note: 'visits, pages and vitals are read from Web Analytics' }
      : wa === false ? { state: 'off', note: 'Off. The owner turns it on in Cloudflare; no visit numbers are filled in meanwhile.' }
        : { state: 'unknown', note: anReady ? 'No analytics row for this project.' : 'Analytics could not be read.' },
    edge: an?.edge ?? null,
    timeline: deps.slice(0, 10).map(brief),
  };
}

function zoneBrief(z: ZoneStats): ZoneBrief {
  return {
    name: z.name, requests: z.requests, cachedShare: z.cachedShare, threats: z.threats, bytes: z.bytes, pageViews: z.pageViews,
    series: z.series.map((p) => ({ t: p.t, requests: p.requests, cachedRequests: p.cachedRequests, threats: p.threats })),
    paths: z.paths.slice(0, 8), countries: z.countries.slice(0, 8), status: z.status,
    note: z.topWindow ? `Paths and hosts: ${z.topWindow}.` : null, error: z.error ?? z.topError,
  };
}

export function buildHealth(cf: Overview, an: Analytics | null, sites: SitesOverview | null, now: Date = new Date()): Health {
  const t = now.getTime();
  const anReady = !!an && an.ready;
  const byProject = new Map<string, SiteStats>();
  for (const s of an?.sites ?? []) if (s.project) byProject.set(s.project, s);
  const siteOf = (name: string) => sites?.sites.find((s) => s.id === name);
  const list = cf.projects.map((p) => siteHealth(p, byProject.get(p.name), siteOf(p.name), t, anReady, !!sites));

  const attention: Attention[] = [];
  for (const s of list) {
    for (const f of s.failed.slice(0, 2)) attention.push({ site: s.site, level: 'bad', title: `${s.site}: a build failed`, detail: `${f.shortId}${f.commit ? ` (${f.commit.slice(0, 7)})` : ''} ${f.status}, newer than what is live${f.message ? `: “${f.message}”` : ''}.` });
    if (s.smoke && s.smoke.result && !/^(pass|passed|ok)$/i.test(s.smoke.result)) attention.push({ site: s.site, level: 'bad', title: `${s.site}: the smoke test says ${s.smoke.result}`, detail: s.smoke.note ?? 'On the live deployment.' });
    for (const d of s.domains) if (d.status !== 'active') attention.push({ site: s.site, level: d.status === 'pending' || d.status === 'initializing' ? 'warn' : 'bad', title: `${s.site}: ${d.name} is ${d.status}`, detail: d.error ?? `SSL ${d.ssl ?? 'not reported'}.` });
    if (s.waiting) attention.push({ site: s.site, level: 'info', title: `${s.site}: ${s.waiting} preview${s.waiting === 1 ? '' : 's'} waiting for your yes`, detail: 'Approve in Sites; nothing deploys from here.' });
    if (s.webAnalytics.state === 'off') attention.push({ site: s.site, level: 'warn', title: `${s.site}: Web Analytics is off`, detail: s.webAnalytics.note });
    if (s.edge && s.edge.visits === 0) attention.push({ site: s.site, level: 'warn', title: `${s.site}: no edge visits`, detail: 'Cloudflare\'s edge counted none in this window.' });
    if (s.notDeployed.value && s.notDeployed.value > 0) attention.push({ site: s.site, level: 'info', title: `${s.site}: ${s.notDeployed.value} commit${s.notDeployed.value === 1 ? '' : 's'} not deployed`, detail: 'The repo is past the live commit.' });
  }
  const rank: Record<Level, number> = { bad: 0, warn: 1, info: 2 };
  attention.sort((a, b) => rank[a.level] - rank[b.level]);

  const gaps: string[] = [];
  if (!sites) gaps.push('Commits not deployed, smoke results and previews waiting come from the Sites record, which was not read.');
  if (!anReady) gaps.push('Analytics could not be read, so traffic and Web Analytics state are missing.');
  for (const e of an?.errors ?? []) gaps.push(e);
  return {
    at: now.toISOString(), sites: list, zones: (an?.zones ?? []).map(zoneBrief), attention,
    needs: (an?.needs ?? []).map((n) => ({ scope: n.scope, unlocks: n.unlocks })), gaps,
  };
}
