// Analytics for the viviv sites: made-up answers (fixtures/analytics.json) in Cloudflare's shapes, no live calls.
// Each query's dataset and filters, the missing-permission state per query, the demo state, the 60 s cache, the
// plan-window and plan-limit cases, and that no token, account id, zone id or site tag reaches an answer.
import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, makeCall, makeGql, type Fetcher, type Gql } from './api';
import * as an from './analytics';
import { DEMO_NOW, demoAnalyticsGql } from './demo';
import * as cf from './index';
import { makeRoutes } from './routes';

const FIX = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/analytics.json'), 'utf8')) as { rest: Record<string, unknown>; gql: Record<string, unknown> };
const ACC = '0123456789abcdef0123456789abcdef';
const ZONE = 'zone0000000000000000000000000001';
const TAGS = ['a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1', 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2', 'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3', 'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4'];
const TOKEN = 'test-token-not-real';
const TOKEN_ID = 'f00df00df00df00df00df00df00df00d';
const secret = (have = true) => (item: string) => (!have ? null : item === cf.TOKEN_ITEM ? TOKEN : item === cf.ACCOUNT_ITEM ? ACC : null);

const rest = (extra: Record<string, unknown> = {}) => {
  const f: Fetcher = async (url, init) => {
    const ans = extra[`${init.method} ${url.slice(BASE.length)}`] ?? FIX.rest[`${init.method} ${url.slice(BASE.length)}`];
    return ans ? { status: 200, json: async () => ans } : { status: 404, json: async () => ({ success: false, errors: [{ code: 7003, message: 'no fixture' }] }) };
  };
  return makeCall(secret(), f);
};
interface Sent { op: string; query: string; variables: Record<string, unknown> }
/** The demo GraphQL answers, recording each query, with some operations answered by `override` instead. */
function gqlRec(override: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const base = demoAnalyticsGql();
  const over = demoAnalyticsGql(override as Record<string, unknown>);
  const gql: Gql = async (query, variables) => {
    const op = /query\s+(\w+)/.exec(query)![1]!;
    sent.push({ op, query, variables });
    return Object.keys(override).some((k) => k === op || k.startsWith(`${op} `)) ? over(query, variables) : base(query, variables);
  };
  return { sent, gql };
}
const authzAccount = { data: null, errors: [{ message: 'not authorized for that account', path: ['viewer', 'accounts', '0', 'rumPageloadEventsAdaptiveGroups'], extensions: { code: 'authz' } }] };
const authzZone = { data: null, errors: [{ message: `Actor 'com.cloudflare.api.token.${TOKEN_ID}' does not have permission 'com.cloudflare.api.account.zone.analytics.read' for zone ${ZONE.replace('zone', 'abcd')}`, path: null, extensions: { code: 'authz' } }] };
const deps = (g: Gql, extra?: Record<string, unknown>) => ({ secret: secret(), call: rest(extra), gql: g, now: () => DEMO_NOW, cache: false as const });
const leaks = (o: unknown) => {
  const s = JSON.stringify(o);
  for (const bad of [ACC, ZONE, TOKEN, TOKEN_ID, ...TAGS, 'never-sent', 'site_token', 'snippet', 'env_vars', 'com.cloudflare.api.token']) expect(s).not.toContain(bad);
};

beforeEach(() => { an.clearAnalyticsCache(); cf.clearCache(); });

describe('queries (one fixture each)', () => {
  test('SiteStats: Web Analytics per site by siteTag, account scope, bots out; the right series dimension per range', async () => {
    for (const r of an.RANGES) {
      const { sent, gql } = gqlRec();
      await an.analytics(deps(gql), r);
      const site = sent.filter((s) => s.op === 'SiteStats');
      expect(site).toHaveLength(3);                                   // the three viviv sites with Web Analytics
      expect(site.map((s) => (s.variables.f as Record<string, unknown>).siteTag).sort()).toEqual(TAGS.slice(0, 3));
      for (const s of site) {
        expect(s.variables.a).toBe(ACC);
        expect(s.query).toContain('accounts(filter: { accountTag: $a })');
        expect(s.query).toContain('rumPageloadEventsAdaptiveGroups');
        expect(s.query).toContain('rumWebVitalsEventsAdaptiveGroups');
        expect(s.query).toContain(r === '24h' ? 'orderBy: [datetimeHour_ASC]' : 'orderBy: [date_ASC]');
        expect(s.variables.f).toMatchObject({ bot: 0, datetime_leq: DEMO_NOW.toISOString() });
        expect(s.query).not.toMatch(/clientIP|userAgent\b|rayName|ipAddress/);
      }
    }
  });
  test('ZoneLimits, ZoneTotals, ZoneTop, ZoneBlocked: zone scope, the hourly dataset for 24 h and the daily one beyond', async () => {
    for (const r of an.RANGES) {
      const { sent, gql } = gqlRec();
      await an.analytics(deps(gql), r);
      const ops = sent.filter((s) => s.op.startsWith('Zone'));
      expect(ops.map((s) => s.op).sort()).toEqual(['ZoneBlocked', 'ZoneLimits', 'ZoneTop', 'ZoneTotals']);
      for (const s of ops) expect(s.variables.z).toBe(ZONE);
      const tot = ops.find((s) => s.op === 'ZoneTotals')!;
      expect(tot.query).toContain(r === '24h' ? 'httpRequests1hGroups' : 'httpRequests1dGroups');
      expect(Object.keys(tot.variables.f as object).sort()).toEqual(r === '24h' ? ['datetime_geq', 'datetime_lt'] : ['date_geq', 'date_leq']);
      expect(ops.find((s) => s.op === 'ZoneTop')!.variables.f).toMatchObject({ requestSource: 'eyeball' });
      expect(ops.find((s) => s.op === 'ZoneBlocked')!.query).toContain('firewallEventsAdaptiveGroups');
    }
  });
});

describe('demo state', () => {
  test('7 days: the viviv sites in pipeline order, totals that match their series, vitals rated, edge numbers per host', async () => {
    const { gql } = gqlRec();
    const a = await an.analytics(deps(gql), '7d');
    expect(a.data).toBe('live');
    expect(a.needs).toEqual([]);
    expect(a.sites.map((s) => s.host)).toEqual(['ozo.viviv.io', 'fm.ozo.viviv.io', 'viviv.io', 'ozo-studio.pages.dev']);
    expect(a.otherSites).toBe(1);                                     // example.org: counted, never named
    const ozo = a.sites[0]!;
    expect(ozo.series).toHaveLength(7);
    expect(ozo.series.map((p) => p.t)[6]).toBe('2026-12-07');
    expect(ozo.series.reduce((x, p) => x + p.value, 0)).toBe(ozo.visits!);
    expect(ozo.today).toBe(ozo.series[6]!.value);
    expect(ozo.pages[0]!.name).toBe('/');
    expect(ozo.referrers[0]!.name).toBe('Direct or none');
    expect(ozo.devices.map((d) => d.name)).toContain('Desktop');
    expect(ozo.vitals!.lcp).toMatchObject({ p75: 1650, rating: 'good' });   // microseconds in, milliseconds out
    expect(ozo.vitals!.cls.rating).toBe('needs improvement');
    expect(a.sites[1]!.vitals!.lcp.rating).toBe('needs improvement');
    expect(a.sites[1]!.vitals!.inp).toMatchObject({ p75: 240, rating: 'needs improvement' });
    expect(ozo.vitals!.inp).toMatchObject({ p75: 96, rating: 'good' });
    expect(a.sites[2]!.edge).toEqual({ requests: 7610, visits: 860 }); // viviv.io and www.viviv.io
    expect(a.sites[3]).toMatchObject({ webAnalytics: false, visits: null, edge: null });
    const z = a.zones[0]!;
    expect(z.series).toHaveLength(7);
    expect(z.requests).toBe(z.series.reduce((x, p) => x + p.requests, 0));
    expect(z.cachedShare).toBeCloseTo(z.cachedRequests / z.requests);
    expect(z.status.map((s) => s.name)).toEqual(['2xx', '3xx', '4xx', '5xx']);
    expect(z.topWindow).toBe('last 3 days');
    expect(z.paths.map((p) => p.name)).toContain('/reset/:id');      // an id-like segment is never shown
    expect(z.blocked[0]).toEqual({ name: 'managed_challenge', value: 140 });
    leaks(a);
  });
  test('24 hours: 24 hourly buckets ending this hour, no "today"; the plan window covers the range', async () => {
    const a = await an.analytics(deps(gqlRec().gql), '24h');
    expect(a.sites[0]!.series).toHaveLength(24);
    expect(a.sites[0]!.series[23]!.t).toBe('2026-12-07T12:00:00Z');
    expect(a.sites[0]!.today).toBeNull();
    expect(a.zones[0]!.series).toHaveLength(24);
    expect(a.zones[0]!.topWindow).toBeNull();
  });
  test('GET /api/cloudflare/analytics?demo=1 serves it marked demo, with no Keychain; a bad range is refused', async () => {
    const routes = makeRoutes({ cf: { secret: secret(false) }, owner: () => true });
    const get = (path: string) => { const url = new URL(`http://127.0.0.1:47137${path}`); return routes({ req: new Request(url), url, p: url.pathname, q: url.searchParams, m: 'GET', ip: '127.0.0.1' }); };
    const r = await get('/api/cloudflare/analytics?demo=1&range=30d');
    expect(r!.status).toBe(200);
    const o = await r!.json();
    expect(o).toMatchObject({ demo: true, range: '30d', data: 'live' });
    expect(o.sites[0].series).toHaveLength(30);
    leaks(o);
    expect((await get('/api/cloudflare/analytics?range=1y'))!.status).toBe(400);
    const nr = await (await get('/api/cloudflare/analytics'))!.json();
    expect(nr).toMatchObject({ ready: false, data: 'missing' });
  });
  test('the tailnet owner check applies', async () => {
    const routes = makeRoutes({ cf: { secret: secret(false) }, owner: () => false });
    const url = new URL('http://127.0.0.1:47137/api/cloudflare/analytics?demo=1');
    expect((await routes({ req: new Request(url), url, p: url.pathname, q: url.searchParams, m: 'GET', ip: '100.64.0.9' }))!.status).toBe(403);
  });
});

describe('missing permission', () => {
  test('Web Analytics refused (authz): needs Account Analytics Read, said once; the zone still reads', async () => {
    const { gql } = gqlRec({ 'SiteStats 7d': authzAccount, ...Object.fromEntries(TAGS.map((t) => [`SiteStats 7d ${t}`, authzAccount])) });
    const a = await an.analytics(deps(gql), '7d');
    expect(a.needs.map((n) => n.scope)).toEqual(['Account › Account Analytics › Read']);
    expect(a.data).toBe('partial');
    expect(a.why).toBe('needs Account › Account Analytics › Read');
    expect(a.errors).toEqual([]);
    expect(a.sites[0]).toMatchObject({ webAnalytics: true, visits: null, error: 'needs Account › Account Analytics › Read' });
    expect(a.zones[0]!.error).toBeNull();
    leaks(a);
  });
  test('zone analytics refused: needs Zone Analytics Read; Cloudflare\'s message (token and zone ids) never sent on', async () => {
    const { sent, gql } = gqlRec({ ZoneLimits: authzZone });
    const a = await an.analytics(deps(gql), '7d');
    expect(a.needs.map((n) => n.key)).toEqual(['zone']);
    expect(a.zones[0]!.error).toBe('needs Zone › Analytics › Read (viviv.io)');
    expect(sent.some((s) => s.op === 'ZoneTotals')).toBe(false);     // nothing more asked once refused
    expect(a.sites[0]!.edge).toBeNull();
    leaks(a);
    expect(JSON.stringify(a)).not.toContain('abcd0000');
  });
  test('both refused, as the token is today: both permissions named, data missing', async () => {
    const { gql } = gqlRec({ ...Object.fromEntries(TAGS.map((t) => [`SiteStats 7d ${t}`, authzAccount])), ZoneLimits: authzZone });
    const a = await an.analytics(deps(gql), '7d');
    expect(a.needs.map((n) => n.scope)).toEqual(['Account › Account Analytics › Read', 'Zone › Analytics › Read (viviv.io)']);
    expect(a.data).toBe('missing');
    expect(an.summary(a).needs).toHaveLength(2);
  });
  test('no viviv site has Web Analytics: one probe tells whether the permission is there', async () => {
    const noRum = { [`GET /accounts/${ACC}/rum/site_info/list`]: { success: true, errors: [], result: [] } };
    const { sent, gql } = gqlRec({ RumProbe: authzAccount });
    const a = await an.analytics(deps(gql, noRum), '7d');
    expect(sent.filter((s) => s.op === 'RumProbe')).toHaveLength(1);
    expect(sent.some((s) => s.op === 'SiteStats')).toBe(false);
    expect(a.needs.map((n) => n.key)).toEqual(['account']);
    expect(a.sites.every((s) => !s.webAnalytics)).toBe(true);
  });
  test('a plan limit (firewall events not on Free) is calm: said on the card, not an error', async () => {
    const planLimit = { data: null, errors: [{ message: 'zone does not have access to the path', path: ['viewer', 'zones', '0', 'firewallEventsAdaptiveGroups'], extensions: { code: 'authz-plan' } }] };
    const a = await an.analytics(deps(gqlRec({ ZoneBlocked: planLimit }).gql), '7d');
    expect(a.zones[0]!.blockedError).toBe('not on this plan');
    expect(a.errors).toEqual([]);
    expect(a.data).toBe('live');
  });
  test('not set up: no call at all', async () => {
    const { sent, gql } = gqlRec();
    const a = await an.analytics({ secret: secret(false), gql, cache: false }, '7d');
    expect(a).toMatchObject({ ready: false, data: 'missing' });
    expect(sent).toHaveLength(0);
  });
});

describe('cache, privacy, helpers', () => {
  test('answers are kept 60 s per range; fresh skips it', async () => {
    const { sent, gql } = gqlRec();
    let t = DEMO_NOW.getTime();
    const d = { secret: secret(), call: rest(), gql, now: () => new Date(t) };
    await an.analytics(d, '7d');
    const n = sent.length;
    t += 30_000; await an.analytics(d, '7d');
    expect(sent.length).toBe(n);
    await an.analytics(d, '7d', true);
    expect(sent.length).toBe(2 * n);
    await an.analytics(d, '24h');
    expect(sent.length).toBeGreaterThan(2 * n);
    t += 61_000; const before = sent.length; await an.analytics(d, '7d');
    expect(sent.length).toBeGreaterThan(before);
  });
  test('the GraphQL client: token only in the header, Cloudflare\'s authz code kept, no token means no call', async () => {
    let auth = '', body = '';
    const f: Fetcher = async (url, init) => { auth = (init.headers as Record<string, string>).Authorization!; body = String(init.body); expect(url).toBe(`${BASE}/graphql`); return { status: 200, json: async () => authzAccount }; };
    const r = await makeGql(secret(), f)('query X { viewer { zones { x } } }', { a: 1 });
    expect(auth).toBe(`Bearer ${TOKEN}`);
    expect(body).not.toContain(TOKEN);
    expect(r).toMatchObject({ ok: false, errors: [{ code: 'authz' }] });
    const none = await makeGql(() => null, async () => { throw new Error('must not be called'); })('query X { a }', {});
    expect(none.errors[0]!.message).toBe('no token in the Keychain');
  });
  test('safeName, cleanText, rate', () => {
    expect(an.safeName('/a?email=x@y.z')).toBe('/a');
    expect(an.safeName('/u/someone@example.com/x')).toBe('/u/(hidden)/x');
    expect(an.safeName('/t/eyJhbGciOiJIUzI1NiJ9abcdefgh')).toBe('/t/:id');
    expect(an.safeName('/ab'.repeat(100))).toHaveLength(120);
    expect(an.safeName('x'.repeat(300))).toBe(':id');
    expect(an.cleanText(`Actor 'com.cloudflare.api.token.${TOKEN_ID}' for zone ${ACC}`)).toBe("Actor 'the token' for zone …");
    expect(an.rate('lcp', 2500)).toBe('good');
    expect(an.rate('inp', 300)).toBe('needs improvement');
    expect(an.rate('cls', 0.3)).toBe('poor');
    expect(an.toMs(1_650_000)).toBe(1650);
    expect(an.toMs(1650)).toBe(1650);
    expect(an.toMs(96_000, 'inp')).toBe(96);
    expect(an.toMs(240, 'inp')).toBe(240);
  });
  test('the token scopes list names both analytics permissions', () => {
    const s = cf.SCOPES.map((x) => x.scope);
    expect(s).toContain('Account › Account Analytics › Read');
    expect(s).toContain('Zone › Analytics › Read (viviv.io only)');
  });
});
