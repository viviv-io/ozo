// Analytics for the viviv sites (#/command/cloudflare, the Analytics tab, and the Command center's Site visits card).
// Read only, through Cloudflare's GraphQL Analytics API with the same narrow token (read from the Keychain per call):
//  - per site, Web Analytics (RUM, account scope, rumPageloadEventsAdaptiveGroups and rumWebVitalsEventsAdaptiveGroups
//    filtered by siteTag): visits, page views, a series, top pages, referrers, countries, devices, browsers, and Core
//    Web Vitals (LCP, INP, CLS at p75 with the share that is good);
//  - per zone (viviv.io, zone scope): requests, bandwidth, cached share, status codes, countries and threats
//    (httpRequests1hGroups for 24 h, httpRequests1dGroups for 7 and 30 days), top hosts and paths
//    (httpRequestsAdaptiveGroups, within the plan's window), and firewall actions (firewallEventsAdaptiveGroups).
// Field and dataset names were checked against the live schema by introspection on 7 Dec 2026.
// Aggregates only: never an IP, a user agent string, a visitor or a ray id. Answers never carry the token, the account
// id, a zone id or a site tag. When the token lacks a permission, Cloudflare answers `authz` per query; the answer then
// names the exact permission to add (NEEDS) and the page offers demo data.
import { accountId, errorText, makeCall, makeGql, setupState, type Call, type Gql, type GqlError, type Secret } from './api';
import { analyticsOf, zones, PIPELINE, type Data } from './index';

export type Range = '24h' | '7d' | '30d';
export const RANGES: readonly Range[] = ['24h', '7d', '30d'];
export const isRange = (s: unknown): s is Range => typeof s === 'string' && (RANGES as readonly string[]).includes(s);
const DAY = 86_400_000;
const RANGE_DAYS: Record<Range, number> = { '24h': 1, '7d': 7, '30d': 30 };

/** The two permissions analytics needs, worded as Cloudflare's token editor shows them. */
export const NEEDS = {
  account: { scope: 'Account › Account Analytics › Read', unlocks: 'visits, page views, top pages, referrers, countries, devices, browsers and Core Web Vitals per site (Web Analytics)' },
  zone: { scope: 'Zone › Analytics › Read (viviv.io)', unlocks: 'requests, bandwidth, cached share, status codes, top hosts and paths, and threats for the viviv.io zone' },
} as const;
export type NeedKey = keyof typeof NEEDS;
export interface Need { key: NeedKey; scope: string; unlocks: string }

/* Shapes (only these fields leave the server) ------------------------------------------------------------------ */

export interface Point { t: string; value: number }
export interface Top { name: string; value: number }
export interface Vital { p75: number | null; good: number | null; samples: number; rating: 'good' | 'needs improvement' | 'poor' | null }
export interface SiteStats {
  host: string; project: string | null; hosts: string[]; webAnalytics: boolean;
  visits: number | null; pageViews: number | null; today: number | null; series: Point[];
  pages: Top[]; referrers: Top[]; countries: Top[]; devices: Top[]; browsers: Top[];
  vitals: { lcp: Vital; inp: Vital; cls: Vital } | null;
  /** Edge numbers for this site's hosts from the zone (requests and visits as Cloudflare's edge counts them). */
  edge: { requests: number; visits: number } | null;
  error: string | null;
}
export interface ZonePoint { t: string; requests: number; bytes: number; cachedRequests: number; threats: number }
export interface ZoneStats {
  name: string; requests: number; bytes: number; cachedRequests: number; cachedBytes: number; cachedShare: number | null;
  threats: number; pageViews: number; series: ZonePoint[]; status: Top[]; countries: Top[];
  hosts: Array<{ name: string; requests: number; visits: number }>; paths: Top[]; blocked: Top[];
  /** Set when the plan's window for top hosts, paths and blocked is shorter than the range ("last 24 h"). */
  topWindow: string | null; topError: string | null; blockedError: string | null; error: string | null;
}
export interface Analytics {
  data: Data; range: Range; at: string; ready: boolean; needs: Need[]; why: string | null;
  sites: SiteStats[]; otherSites: number; zones: ZoneStats[]; errors: string[];
}

/* Helpers -------------------------------------------------------------------------------------------------------- */

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : 0);

/** Cloudflare's messages can name the token's id and the account or zone id: only these words are ever sent on. */
export const cleanText = (s: string) => s.replace(/com\.cloudflare\.api\.token\.[\w-]+/gi, 'the token').replace(/\b[0-9a-f]{32}\b/gi, '…').replace(/\s+/g, ' ').slice(0, 200);
export const isAuthz = (e: GqlError) => e.code === 'authz' || /not authori[sz]ed|does not have permission/i.test(e.message);
const isPlan = (e: GqlError) => /does not have access to the path|not available|exceeds? .*(limit|duration)/i.test(e.message);
/** What failed, in plain words: the missing permission, a plan limit, or Cloudflare's message without ids. */
export function failure(errors: GqlError[], need: NeedKey): { need: boolean; text: string } {
  if (errors.some(isAuthz)) return { need: true, text: `needs ${NEEDS[need].scope}` };
  if (errors.some(isPlan)) return { need: false, text: 'not on this plan' };
  return { need: false, text: cleanText(errors.map((e) => e.message).filter(Boolean).join('; ') || 'no answer') };
}

/** A path or name safe to show: no query, no email address, no long id-like segment, at most 120 characters. */
export function safeName(v: unknown): string {
  let s = typeof v === 'string' ? v : '';
  s = s.split('?')[0]!.split('#')[0]!;
  s = s.replace(/[^\s/@]+@[^\s/@]+\.[^\s/@]+/g, '(hidden)').replace(/[A-Za-z0-9_-]{24,}/g, ':id');
  return s.slice(0, 120);
}

const iso = (t: number) => new Date(t).toISOString();
const dayOf = (t: number) => iso(t).slice(0, 10);
const hourStart = (t: number) => Math.floor(t / 3_600_000) * 3_600_000;
const dayStart = (t: number) => Math.floor(t / DAY) * DAY;
/** The time buckets of a range, oldest first: hours (ISO, on the hour) for 24 h, dates (UTC) for 7 and 30 days. */
export function buckets(range: Range, now: Date): string[] {
  const t = now.getTime();
  if (range === '24h') { const h = hourStart(t); return Array.from({ length: 24 }, (_, i) => iso(h - (23 - i) * 3_600_000).replace('.000Z', 'Z')); }
  const n = RANGE_DAYS[range], d = dayStart(t);
  return Array.from({ length: n }, (_, i) => dayOf(d - (n - 1 - i) * DAY));
}
/** The window a range reads: since the first bucket's start until now. */
export function windowOf(range: Range, now: Date) {
  const t = now.getTime();
  const since = range === '24h' ? hourStart(t) - 23 * 3_600_000 : dayStart(t) - (RANGE_DAYS[range] - 1) * DAY;
  return { since: iso(since), until: iso(t), sinceDate: dayOf(since), untilDate: dayOf(t) };
}
const normT = (v: unknown) => { const s = str(v) ?? ''; return s.length > 10 ? s.replace(/\.\d+Z$/, 'Z').replace(/:\d\dZ$/, ':00Z').replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d)Z$/, '$1:00Z') : s; };
function fill<T extends { t: string }>(keys: string[], rows: T[], zero: (t: string) => T): T[] {
  const m = new Map(rows.map((r) => [r.t, r]));
  return keys.map((k) => m.get(k) ?? zero(k));
}
const tops = (rows: unknown[], dim: string, metric: (g: Record<string, unknown>) => number, name: (v: unknown) => string = safeName): Top[] => {
  const m = new Map<string, number>();
  for (const g of rows) { const o = obj(g); const n = name(obj(o.dimensions)[dim]); m.set(n, (m.get(n) ?? 0) + metric(o)); }
  return [...m].map(([n, value]) => ({ name: n, value })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
};
const visitsOf = (g: Record<string, unknown>) => num(obj(g.sum).visits);
const countOf = (g: Record<string, unknown>) => num(g.count);

/* Core Web Vitals ------------------------------------------------------------------------------------------------ */

/** Google's thresholds at p75: LCP 2.5 s / 4 s, INP 200 ms / 500 ms, CLS 0.1 / 0.25. */
export function rate(kind: 'lcp' | 'inp' | 'cls', p75: number | null): Vital['rating'] {
  if (p75 === null) return null;
  const [good, poor] = kind === 'lcp' ? [2500, 4000] : kind === 'inp' ? [200, 500] : [0.1, 0.25];
  return p75 <= good ? 'good' : p75 <= poor ? 'needs improvement' : 'poor';
}
/** Cloudflare reports LCP and INP in microseconds; a value that already looks like milliseconds is kept (an LCP over
 *  100 s or an INP over 10 s in milliseconds would not be real, so anything above is microseconds). */
export const toMs = (v: number, kind: 'lcp' | 'inp' = 'lcp') => (v > (kind === 'inp' ? 10_000 : 100_000) ? v / 1000 : v);
function vitalsOf(v: unknown): SiteStats['vitals'] {
  const g = obj(arr(v)[0]); const q = obj(g.quantiles), s = obj(g.sum);
  if (!Object.keys(g).length || !num(g.count)) return null;
  const one = (kind: 'lcp' | 'inp' | 'cls', p: unknown, good: unknown, total: unknown): Vital => {
    const raw = typeof p === 'number' || typeof p === 'string' ? num(p) : null;
    const p75 = raw === null || num(total) === 0 ? null : kind === 'cls' ? Math.round(raw * 1000) / 1000 : Math.round(toMs(raw, kind));
    return { p75, good: num(total) ? num(good) / num(total) : null, samples: num(total), rating: rate(kind, p75) };
  };
  return {
    lcp: one('lcp', q.largestContentfulPaintP75, s.lcpGood, s.lcpTotal),
    inp: one('inp', q.interactionToNextPaintP75, s.inpGood, s.inpTotal),
    cls: one('cls', q.cumulativeLayoutShiftP75, s.clsGood, s.clsTotal),
  };
}

/* Queries (names and fields as in the live schema) ---------------------------------------------------------------- */

const PL = 'rumPageloadEventsAdaptiveGroups';
export function siteQuery(range: Range): string {
  const dim = range === '24h' ? 'datetimeHour' : 'date';
  const top = (alias: string, d: string, order: string) => `${alias}: ${PL}(limit: 10, filter: $f, orderBy: [${order}]) { count sum { visits } dimensions { ${d} } }`;
  return `query SiteStats($a: String!, $f: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!, $v: AccountRumWebVitalsEventsAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $a }) {
    total: ${PL}(limit: 1, filter: $f) { count sum { visits } }
    series: ${PL}(limit: 1000, filter: $f, orderBy: [${dim}_ASC]) { count sum { visits } dimensions { ${dim} } }
    ${top('pages', 'requestPath', 'count_DESC')}
    ${top('referrers', 'refererHost', 'sum_visits_DESC')}
    ${top('countries', 'countryName', 'sum_visits_DESC')}
    ${top('devices', 'deviceType', 'sum_visits_DESC')}
    ${top('browsers', 'userAgentBrowser', 'sum_visits_DESC')}
    vitals: rumWebVitalsEventsAdaptiveGroups(limit: 1, filter: $v) { count quantiles { largestContentfulPaintP75 interactionToNextPaintP75 cumulativeLayoutShiftP75 } sum { lcpGood lcpTotal inpGood inpTotal clsGood clsTotal } }
  } }
}`;
}
/** Asks for nothing but whether the token may read Web Analytics (used when no viviv site has Web Analytics yet). */
export const PROBE_QUERY = `query RumProbe($a: String!, $f: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $a }) { p: ${PL}(limit: 1, filter: $f) { count } } }
}`;
export const LIMITS_QUERY = `query ZoneLimits($z: String!) {
  viewer { zones(filter: { zoneTag: $z }) { settings {
    httpRequestsAdaptiveGroups { enabled maxDuration notOlderThan }
    firewallEventsAdaptiveGroups { enabled maxDuration notOlderThan }
  } } }
}`;
export function totalsQuery(range: Range): string {
  const [ds, ft, dim] = range === '24h' ? ['httpRequests1hGroups', 'ZoneHttpRequests1hGroupsFilter_InputObject', 'datetime'] : ['httpRequests1dGroups', 'ZoneHttpRequests1dGroupsFilter_InputObject', 'date'];
  return `query ZoneTotals($z: String!, $f: ${ft}!) {
  viewer { zones(filter: { zoneTag: $z }) {
    g: ${ds}(limit: 100, filter: $f, orderBy: [${dim}_ASC]) { dimensions { ${dim} } sum { requests bytes cachedRequests cachedBytes threats pageViews responseStatusMap { edgeResponseStatus requests } countryMap { clientCountryName requests threats } } }
  } }
}`;
}
export const TOP_QUERY = `query ZoneTop($z: String!, $f: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!) {
  viewer { zones(filter: { zoneTag: $z }) {
    hosts: httpRequestsAdaptiveGroups(limit: 25, filter: $f, orderBy: [count_DESC]) { count sum { visits } dimensions { clientRequestHTTPHost } }
    paths: httpRequestsAdaptiveGroups(limit: 15, filter: $f, orderBy: [count_DESC]) { count dimensions { clientRequestPath } }
  } }
}`;
export const BLOCKED_QUERY = `query ZoneBlocked($z: String!, $f: ZoneFirewallEventsAdaptiveGroupsFilter_InputObject!) {
  viewer { zones(filter: { zoneTag: $z }) {
    actions: firewallEventsAdaptiveGroups(limit: 10, filter: $f, orderBy: [count_DESC]) { count dimensions { action } }
  } }
}`;

/* Reading -------------------------------------------------------------------------------------------------------- */

export interface Deps { secret?: Secret; call?: Call; gql?: Gql; env?: NodeJS.ProcessEnv; now?: () => Date; /** false: no 60 s cache (demo). */ cache?: boolean }
export const CACHE_MS = 60_000;
const cache = new Map<Range, { t: number; v: Analytics }>();
export const clearAnalyticsCache = () => cache.clear();

const onZone = (host: string, zs: string[]) => zs.some((z) => host === z || host.endsWith(`.${z}`));
interface SiteRow { host: string; project: string | null; hosts: string[]; tag: string | null }

/** The viviv sites: one per Pages project (its custom domain on a viviv zone first, else its pages.dev host), plus any
 *  Web Analytics site on a viviv host that no project claims. Sites elsewhere are only counted. Tags stay here. */
export function siteRows(projects: unknown[], rum: unknown[], zs: string[]): { rows: SiteRow[]; other: number } {
  const rows: SiteRow[] = projects.map((p) => {
    const o = obj(p); const name = str(o.name) ?? '?';
    const doms = arr(o.domains).filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase());
    const sub = str(o.subdomain);
    const hosts = [...new Set([...doms, ...(sub ? [sub] : [])])];
    const host = hosts.find((h) => onZone(h, zs)) ?? sub ?? hosts[0] ?? name;
    return { host, project: name, hosts, tag: null };
  });
  rows.sort((a, b) => (PIPELINE.indexOf(a.project!) < 0 ? 99 : PIPELINE.indexOf(a.project!)) - (PIPELINE.indexOf(b.project!) < 0 ? 99 : PIPELINE.indexOf(b.project!)) || a.host.localeCompare(b.host));
  let other = 0;
  for (const r of rum) {
    const s = analyticsOf(r); if (!s) continue;
    const host = (s.host ?? s.zone ?? '').toLowerCase();
    const row = rows.find((x) => x.hosts.includes(host));
    if (row) { if (!row.tag) row.tag = s.siteTag; continue; }
    if (host && (onZone(host, zs) || host.endsWith('.pages.dev') && rows.some((x) => host.endsWith(`.${x.host}`)))) rows.push({ host, project: null, hosts: [host], tag: s.siteTag });
    else other++;
  }
  return { rows, other };
}

const emptySite = (r: SiteRow, error: string | null = null): SiteStats => ({
  host: r.host, project: r.project, hosts: r.hosts, webAnalytics: !!r.tag, visits: null, pageViews: null, today: null, series: [],
  pages: [], referrers: [], countries: [], devices: [], browsers: [], vitals: null, edge: null, error,
});

async function readSite(gql: Gql, acc: string, r: SiteRow, range: Range, now: Date): Promise<{ s: SiteStats; need: boolean }> {
  if (!r.tag) return { s: emptySite(r), need: false };
  const w = windowOf(range, now);
  const f = { siteTag: r.tag, datetime_geq: w.since, datetime_leq: w.until, bot: 0 };
  const a = await gql<Record<string, unknown>>(siteQuery(range), { a: acc, f, v: f });
  if (!a.ok) { const x = failure(a.errors, 'account'); return { s: emptySite(r, x.text), need: x.need }; }
  const g = obj(arr(obj(obj(a.data).viewer).accounts)[0]);
  const total = obj(arr(g.total)[0]);
  const dim = range === '24h' ? 'datetimeHour' : 'date';
  const keys = buckets(range, now);
  const series = fill(keys, arr(g.series).map((x) => ({ t: normT(obj(obj(x).dimensions)[dim]), value: visitsOf(obj(x)) })), (t) => ({ t, value: 0 }));
  const today = range === '24h' ? null : series[series.length - 1]?.value ?? 0;
  return {
    need: false,
    s: {
      ...emptySite(r), visits: visitsOf(total), pageViews: countOf(total), today, series,
      pages: tops(arr(g.pages), 'requestPath', countOf),
      referrers: tops(arr(g.referrers), 'refererHost', visitsOf, (v) => safeName(v) || 'Direct or none'),
      countries: tops(arr(g.countries), 'countryName', visitsOf, (v) => safeName(v) || 'Unknown'),
      devices: tops(arr(g.devices), 'deviceType', visitsOf, (v) => { const s = safeName(v); return s ? s[0]!.toUpperCase() + s.slice(1) : 'Unknown'; }),
      browsers: tops(arr(g.browsers), 'userAgentBrowser', visitsOf, (v) => safeName(v) || 'Unknown'),
      vitals: vitalsOf(g.vitals),
    },
  };
}

const statusClass = (code: number) => (code >= 100 && code < 600 ? `${Math.floor(code / 100)}xx` : 'other');
const hoursText = (sec: number) => (sec % 86_400 === 0 ? `${sec / 86_400} day${sec === 86_400 ? '' : 's'}` : `${Math.round(sec / 3600)} h`);

async function readZone(gql: Gql, call: Call, name: string, range: Range, now: Date): Promise<{ z: ZoneStats; need: boolean }> {
  const empty: ZoneStats = { name, requests: 0, bytes: 0, cachedRequests: 0, cachedBytes: 0, cachedShare: null, threats: 0, pageViews: 0, series: [], status: [], countries: [], hosts: [], paths: [], blocked: [], topWindow: null, topError: null, blockedError: null, error: null };
  const zr = await call<unknown[]>('GET', `/zones?name=${encodeURIComponent(name)}`);
  const id = str(obj(arr(zr.result)[0]).id);
  if (!zr.ok || !id) return { z: { ...empty, error: zr.ok ? 'not on this account, or the token has no Zone Read for it' : cleanText(errorText(zr)) }, need: false };
  const lim = await gql<Record<string, unknown>>(LIMITS_QUERY, { z: id });
  if (!lim.ok) { const x = failure(lim.errors, 'zone'); return { z: { ...empty, error: x.text }, need: x.need }; }
  const st = obj(obj(arr(obj(obj(lim.data).viewer).zones)[0]).settings);
  const w = windowOf(range, now);
  const span = (now.getTime() - Date.parse(w.since)) / 1000;
  const win = (s: Record<string, unknown>) => { const max = Math.min(num(s.maxDuration) || span, num(s.notOlderThan) || span, span); return { since: iso(now.getTime() - max * 1000), short: max < span - 60 ? `last ${hoursText(max)}` : null }; };
  const http = obj(st.httpRequestsAdaptiveGroups), fw = obj(st.firewallEventsAdaptiveGroups);
  const hw = win(http), fwin = win(fw);
  const totalsFilter = range === '24h' ? { datetime_geq: w.since, datetime_lt: w.until } : { date_geq: w.sinceDate, date_leq: w.untilDate };
  const [tot, top, blk] = await Promise.all([
    gql<Record<string, unknown>>(totalsQuery(range), { z: id, f: totalsFilter }),
    http.enabled === false ? null : gql<Record<string, unknown>>(TOP_QUERY, { z: id, f: { datetime_geq: hw.since, datetime_leq: w.until, requestSource: 'eyeball' } }),
    fw.enabled === false ? null : gql<Record<string, unknown>>(BLOCKED_QUERY, { z: id, f: { datetime_geq: fwin.since, datetime_leq: w.until } }),
  ]);
  const z = { ...empty };
  let need = false;
  if (!tot.ok) { const x = failure(tot.errors, 'zone'); need ||= x.need; z.error = x.text; }
  else {
    const rows = arr(obj(arr(obj(obj(tot.data).viewer).zones)[0]).g).map(obj);
    const dim = range === '24h' ? 'datetime' : 'date';
    const status = new Map<string, number>(), countries = new Map<string, number>();
    const pts: ZonePoint[] = rows.map((g) => {
      const s = obj(g.sum);
      for (const m of arr(s.responseStatusMap)) { const c = statusClass(num(obj(m).edgeResponseStatus)); status.set(c, (status.get(c) ?? 0) + num(obj(m).requests)); }
      for (const m of arr(s.countryMap)) { const c = safeName(obj(m).clientCountryName) || 'Unknown'; countries.set(c, (countries.get(c) ?? 0) + num(obj(m).requests)); }
      z.requests += num(s.requests); z.bytes += num(s.bytes); z.cachedRequests += num(s.cachedRequests); z.cachedBytes += num(s.cachedBytes); z.threats += num(s.threats); z.pageViews += num(s.pageViews);
      return { t: normT(obj(g.dimensions)[dim]), requests: num(s.requests), bytes: num(s.bytes), cachedRequests: num(s.cachedRequests), threats: num(s.threats) };
    });
    z.series = fill(buckets(range, now), pts, (t) => ({ t, requests: 0, bytes: 0, cachedRequests: 0, threats: 0 }));
    z.cachedShare = z.requests ? z.cachedRequests / z.requests : null;
    z.status = ['2xx', '3xx', '4xx', '5xx', '1xx', 'other'].map((n) => ({ name: n, value: status.get(n) ?? 0 })).filter((x) => x.value > 0 || ['2xx', '3xx', '4xx', '5xx'].includes(x.name));
    z.countries = [...countries].map(([n, value]) => ({ name: n, value })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 12);
  }
  if (http.enabled === false) z.topError = 'not on this plan';
  else if (top && !top.ok) { const x = failure(top.errors, 'zone'); need ||= x.need; z.topError = x.text; }
  else if (top) {
    const zz = obj(arr(obj(obj(top.data).viewer).zones)[0]);
    const hm = new Map<string, { requests: number; visits: number }>();
    for (const g of arr(zz.hosts).map(obj)) { const h = safeName(obj(g.dimensions).clientRequestHTTPHost).toLowerCase() || 'unknown'; const c = hm.get(h) ?? { requests: 0, visits: 0 }; c.requests += countOf(g); c.visits += visitsOf(g); hm.set(h, c); }
    z.hosts = [...hm].map(([n, c]) => ({ name: n, ...c })).sort((a, b) => b.requests - a.requests);
    z.paths = tops(arr(zz.paths), 'clientRequestPath', countOf);
    z.topWindow = hw.short;
  }
  if (fw.enabled === false) z.blockedError = 'not on this plan';
  else if (blk && !blk.ok) { const x = failure(blk.errors, 'zone'); need ||= x.need; z.blockedError = x.text; }
  else if (blk) z.blocked = tops(arr(obj(arr(obj(obj(blk.data).viewer).zones)[0]).actions), 'action', countOf, (v) => safeName(v) || 'unknown');
  return { z, need };
}

export async function analytics(d: Deps = {}, range: Range = '7d', fresh = false): Promise<Analytics> {
  const now = (d.now ?? (() => new Date()))();
  const useCache = d.cache !== false;
  const hit = cache.get(range);
  if (useCache && !fresh && hit && now.getTime() - hit.t < CACHE_MS) return hit.v;
  const base = { range, at: now.toISOString(), sites: [], otherSites: 0, zones: [], errors: [], needs: [] };
  const setup = setupState(d.secret);
  if (!setup.token || !setup.account) return { ...base, data: 'missing', ready: false, why: `${!setup.token ? 'no API token' : 'no account id'} in the Keychain yet` };
  const acc = accountId(d.secret);
  if (!acc) return { ...base, data: 'missing', ready: false, why: 'the account id in the Keychain is not 32 hex characters' };
  const call = d.call ?? makeCall(d.secret), gql = d.gql ?? makeGql(d.secret);
  const zs = zones(d.env);
  const errors: string[] = [], needs = new Set<NeedKey>();
  const A = `/accounts/${acc}`;

  const [pr, rum] = await Promise.all([call<unknown[]>('GET', `${A}/pages/projects`), call<unknown[]>('GET', `${A}/rum/site_info/list`)]);
  if (!pr.ok) errors.push(`Pages projects: ${cleanText(errorText(pr))}`);
  if (!rum.ok) errors.push(`Web Analytics sites: ${cleanText(errorText(rum))}`);
  const { rows, other } = siteRows(arr(pr.result), arr(rum.result), zs);

  const [siteAns, zoneAns] = await Promise.all([
    Promise.all(rows.map((r) => readSite(gql, acc, r, range, now))),
    Promise.all(zs.map((z) => readZone(gql, call, z, range, now))),
  ]);
  for (const a of siteAns) { if (a.need) needs.add('account'); else if (a.s.error) errors.push(`${a.s.host}: ${a.s.error}`); }
  if (!rows.some((r) => r.tag)) {
    // No viviv site has Web Analytics yet: ask Cloudflare once (for a tag that matches nothing) whether the token may read it.
    const w = windowOf(range, now);
    const p = await gql(PROBE_QUERY, { a: acc, f: { siteTag: '0'.repeat(32), datetime_geq: w.since, datetime_leq: w.until } });
    if (!p.ok && failure(p.errors, 'account').need) needs.add('account');
  }
  for (const a of zoneAns) {
    if (a.need) needs.add('zone');
    for (const [k, e] of [['', a.z.error], ['top hosts and paths', a.z.topError], ['blocked', a.z.blockedError]] as const) if (e && !e.startsWith('needs ') && e !== 'not on this plan') errors.push(`${a.z.name}${k ? ` ${k}` : ''}: ${e}`);
  }
  // Each site's edge numbers from the zone's host table (same window as the zone's top lists).
  const sites = siteAns.map(({ s }) => {
    let requests = 0, visits = 0, seen = false;
    for (const z of zoneAns) for (const h of z.z.hosts) if (s.hosts.includes(h.name)) { requests += h.requests; visits += h.visits; seen = true; }
    const zoneRead = zoneAns.some((z) => !z.z.topError && !z.z.error);
    return { ...s, edge: seen || (zoneRead && s.hosts.some((h) => onZone(h, zs))) ? { requests, visits } : null };
  });
  const needList: Need[] = [...needs].map((k) => ({ key: k, ...NEEDS[k] }));
  const anyData = sites.some((s) => s.visits !== null) || zoneAns.some((z) => !z.z.error);
  const data: Data = !anyData ? 'missing' : needList.length || errors.length ? 'partial' : 'live';
  const why = [...needList.map((n) => `needs ${n.scope}`), ...errors].join(' · ') || null;
  const v: Analytics = { data, range, at: now.toISOString(), ready: true, needs: needList, why, sites, otherSites: other, zones: zoneAns.map((a) => a.z), errors };
  if (useCache) cache.set(range, { t: now.getTime(), v });
  return v;
}

/** Visits per site for the MCP server and the Command center card: aggregate numbers only. */
export function summary(a: Analytics) {
  return {
    data: a.data, range: a.range, at: a.at, needs: a.needs.map((n) => n.scope),
    sites: a.sites.map((s) => ({ host: s.host, project: s.project, webAnalytics: s.webAnalytics, visits: s.visits, pageViews: s.pageViews, today: s.today, edgeVisits: s.edge?.visits ?? null, edgeRequests: s.edge?.requests ?? null })),
    zones: a.zones.map((z) => ({ name: z.name, requests: z.error ? null : z.requests, bytes: z.error ? null : z.bytes, cachedShare: z.cachedShare, threats: z.error ? null : z.threats, error: z.error })),
  };
}
