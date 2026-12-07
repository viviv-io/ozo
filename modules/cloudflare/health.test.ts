// Health tab: built from recorded and made-up answers only. Nothing is filled in; failures and gaps are named.
import { describe, expect, test } from 'bun:test';
import { analytics } from './analytics';
import { demoAnalyticsDeps, demoDeps } from './demo';
import { buildHealth } from './health';
import * as cf from './index';
import { makeRoutes } from './routes';

const NOW = new Date('2026-12-07T12:00:00Z');
async function demo() { return [await cf.overview({ ...demoDeps() }, true), await analytics({ ...demoAnalyticsDeps() }, '7d')] as const; }

describe('buildHealth', () => {
  test('one entry per Pages project, with ages and timelines', async () => {
    const [o, a] = await demo();
    const h = buildHealth(o, a, null, NOW);
    expect(h.sites.map((s) => s.site).sort()).toEqual(o.projects.map((p) => p.name).sort());
    for (const s of h.sites) { expect(s.timeline.length).toBeLessThanOrEqual(10); if (s.live) expect(s.live.ageHours).not.toBeNull(); }
  });
  test('without the Sites record, commits not deployed is null and says why (never zero)', async () => {
    const [o, a] = await demo();
    const h = buildHealth(o, a, null, NOW);
    for (const s of h.sites) expect(s.notDeployed).toEqual({ value: null, why: 'the Sites record was not read' });
    expect(h.gaps.join(' ')).toContain('Sites record');
  });
  test('a failed build newer than live is a bad item; an older one is only history', async () => {
    const [o, a] = await demo();
    const p = structuredClone(o.projects[0]!);
    const live = p.live!;
    const mk = (id: string, created: string, status: string) => ({ ...live, id, shortId: id, created, status, live: false, environment: 'production' });
    p.deployments = [mk('bfb8692b', '2026-12-07T10:00:00Z', 'failure'), { ...live, live: true }, mk('old11111', '2026-01-01T00:00:00Z', 'failure')];
    p.live = { ...live, created: '2026-12-06T10:00:00Z' }; p.deployments[1]!.created = '2026-12-06T10:00:00Z';
    const h = buildHealth({ ...o, projects: [p] }, a, null, NOW);
    expect(h.sites[0]!.failed.map((f) => f.shortId)).toEqual(['bfb8692b']);
    expect(h.attention.some((x) => x.level === 'bad' && x.title.includes('a build failed'))).toBe(true);
  });
  test('Web Analytics off is its own explicit row, not numbers', async () => {
    const [o, a] = await demo();
    const off = { ...a, sites: a.sites.map((s) => ({ ...s, webAnalytics: false, visits: null })) };
    const h = buildHealth(o, off, null, NOW);
    for (const s of h.sites.filter((x) => off.sites.some((y) => y.project === x.site))) expect(s.webAnalytics.state).toBe('off');
    expect(h.attention.some((x) => x.title.endsWith('Web Analytics is off'))).toBe(true);
  });
  test('a failing smoke test and commits behind come from the Sites record', async () => {
    const [o, a] = await demo();
    const name = o.projects[0]!.name;
    const sites = { sites: [{ id: name, address: `https://${name}.example`, live: { smoke: { result: 'fail', at: '2026-12-07T09:00:00Z', note: 'blank' } }, repo: { behind: 34, why: '' }, pipeline: { awaiting: [{}] } }] } as never;
    const h = buildHealth(o, a, sites, NOW);
    const s = h.sites.find((x) => x.site === name)!;
    expect(s.notDeployed.value).toBe(34); expect(s.waiting).toBe(1);
    expect(h.attention.some((x) => x.title.includes('smoke test says fail'))).toBe(true);
    expect(h.attention[0]!.level).toBe('bad');
  });
  test('a missing analytics permission is listed, and never leaks ids or a token', async () => {
    const [o] = await demo();
    const a = await analytics({ ...demoAnalyticsDeps(), gql: async () => ({ ok: false, status: 200, data: null, errors: [{ message: 'not authorized', code: 'authz', path: [] }] }) }, '7d');
    const h = buildHealth(o, a, null, NOW);
    expect(h.needs.length).toBeGreaterThan(0);
    expect(JSON.stringify(h)).not.toMatch(/[0-9a-f]{32}|Bearer|test-token/);
  });
});

describe('GET /api/cloudflare/health', () => {
  const route = makeRoutes({ owner: () => true });
  const ctx = (q = '') => { const url = new URL(`http://127.0.0.1/api/cloudflare/health${q}`); return { p: url.pathname, m: 'GET', req: new Request(url), url, ip: '127.0.0.1', q: url.searchParams } as never; };
  test('demo answers with attention and zones, no token', async () => {
    const r = await route(ctx('?demo=1')); const j = await r!.json() as { ready: boolean; demo: boolean; sites: unknown[]; zones: unknown[] };
    expect(j.ready).toBe(true); expect(j.demo).toBe(true); expect(j.sites.length).toBeGreaterThan(0); expect(j.zones.length).toBeGreaterThan(0);
  });
  test('refuses a non-GET and a non-owner', async () => {
    expect((await makeRoutes({ owner: () => false })(ctx()))!.status).toBe(403);
    const c = ctx() as unknown as { m: string }; c.m = 'POST';
    expect((await route(c as never))!.status).toBe(405);
  });
});
