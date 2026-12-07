// Cloudflare in starfield: recorded API answers (fixtures/responses.json), no live calls. The token only goes in the
// Authorization header, answers carry only the listed fields, every change checks what is live first, and a rollback
// keeps the deploy record truthful.
import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, makeCall, type Fetcher } from './api';
import * as cf from './index';
import { makeRoutes } from './routes';

const FIX = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/responses.json'), 'utf8')) as Record<string, unknown>;
const ACC = '0123456789abcdef0123456789abcdef';
const TOKEN = 'test-token-not-real';
const secret = (have = true) => (item: string) => (!have ? null : item === cf.TOKEN_ITEM ? TOKEN : item === cf.ACCOUNT_ITEM ? ACC : null);
const LIVE = 'aaaaaaaa-1111-4111-8111-111111111111', OLDER = 'bbbbbbbb-2222-4222-8222-222222222222';
const PREVIEW_ALIASED = 'cccccccc-3333-4333-8333-333333333333', PREVIEW = 'dddddddd-4444-4444-8444-444444444444';

interface Sent { method: string; path: string; auth: string | null; body: unknown }
function fake(extra: Record<string, unknown> = {}) {
  const sent: Sent[] = [];
  const f: Fetcher = async (url, init) => {
    const path = url.slice(BASE.length), method = String(init.method);
    sent.push({ method, path, auth: (init.headers as Record<string, string>).Authorization ?? null, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${path}`;
    let ans = extra[key] ?? FIX[key];
    if (!ans && method === 'GET') {
      // a single project or a single deployment, from the listings
      const proj = /^\/accounts\/\w+\/pages\/projects\/([\w-]+)$/.exec(path);
      if (proj) ans = { success: true, errors: [], result: (FIX[`GET /accounts/${ACC}/pages/projects`] as { result: { name: string }[] }).result.find((p) => p.name === proj[1]) };
      const dep = /^\/accounts\/\w+\/pages\/projects\/([\w-]+)\/deployments\/([\w-]+)$/.exec(path);
      if (dep) ans = { success: true, errors: [], result: (FIX[`GET /accounts/${ACC}/pages/projects/${dep[1]}/deployments?per_page=15&page=1`] as { result: { id: string }[] }).result.find((x) => x.id === dep[2]) };
    }
    if (!ans) return { status: 404, json: async () => ({ success: false, errors: [{ code: 7003, message: `no fixture for ${key}` }] }) };
    return { status: (ans as { success?: boolean }).success === false ? 400 : 200, json: async () => ans };
  };
  return { sent, call: makeCall(secret(), f) };
}

let dir = '';
beforeEach(() => { cf.clearCache(); dir = mkdtempSync(join(tmpdir(), 'cf-test-')); });

describe('setup', () => {
  test('no Keychain items: Not set up, with the scopes and the two commands, and no call made', async () => {
    const { sent, call } = fake();
    const o = await cf.overview({ secret: secret(false), call });
    expect(o.data).toBe('missing');
    expect(o.setup).toMatchObject({ token: false, account: false, ready: false });
    expect(o.setup.steps.join('\n')).toContain('security add-generic-password -a "$USER" -s ozo-cloudflare-api -w');
    expect(o.setup.steps.join('\n')).toContain('-s ozo-cloudflare-account -w');
    expect(o.setup.scopes.map((s) => s.scope)).toContain('Account › Cloudflare Pages › Edit');
    expect(sent).toHaveLength(0);
  });
  test('a token with no call to make still never leaves through a missing-token path', async () => {
    const f: Fetcher = async () => { throw new Error('must not be called'); };
    const r = await makeCall(() => null, f)('GET', '/zones');
    expect(r.ok).toBe(false);
    expect(r.errors[0]!.message).toBe('no token in the Keychain');
  });
  test('only API paths', async () => {
    const { call } = fake();
    await expect(call('GET', 'https://example.com/x')).rejects.toThrow('bad path');
    await expect(call('GET', '/accounts/../x')).rejects.toThrow('bad path');
  });
});

describe('overview from recorded answers', () => {
  test('projects, live deployment, domains, DNS, analytics, R2; pipeline projects first; partial when one read fails', async () => {
    const { sent, call } = fake();
    const o = await cf.overview({ secret: secret(), call });
    expect(sent.every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(sent.every((s) => s.method === 'GET')).toBe(true);
    expect(o.data).toBe('partial');   // other-thing's deployments answered an error
    expect(o.errors.join()).toContain('other-thing deployments');
    expect(o.projects.map((p) => p.name)).toEqual(['ozo-fm', 'other-thing']);
    const fm = o.projects[0]!;
    expect(fm.pipeline).toBe(true);
    expect(fm.live).toMatchObject({ id: LIVE, live: true, commit: 'd982acf01234', message: 'ozo fm: new pipip patterns', environment: 'production' });
    expect(fm.deployments.filter((d) => d.live)).toHaveLength(1);
    expect(fm.deployments[0]).toMatchObject({ id: PREVIEW_ALIASED, environment: 'preview', aliases: ['https://next.ozo-fm.pages.dev'] });
    expect(fm.domains).toEqual([{ name: 'fm.viviv.io', status: 'active', validation: 'active', verification: 'active', error: null, created: '2026-12-02T10:00:00Z' }]);
    expect(o.projects[1]!.live?.id).toBe('99999999-0000-4000-8000-000000000001');
    expect(o.zones[0]!.dns.map((r) => `${r.type} ${r.name}`)).toEqual(['CNAME fm.viviv.io', 'A viviv.io']);
    expect(o.analytics).toEqual([{ siteTag: '0123456789abcdef0123456789abcdee', host: 'viviv.io', zone: 'viviv.io', autoInstall: true, enabled: true, created: '2026-11-01T00:00:00Z' }]);
    expect(o.buckets[0]).toMatchObject({ name: 'ozo-radio', location: 'WEUR' });
    expect(o.buckets[0]!.rules[0]).toEqual({ id: 'old-takes', enabled: true, prefix: 'takes/', deleteAfter: '30 days', abortUploadsAfter: '7 days', storageClass: [] });
  });
  test('nothing secret leaves: no token, account id, env vars, analytics token or snippet', async () => {
    const { call } = fake();
    const text = JSON.stringify(await cf.overview({ secret: secret(), call }));
    for (const bad of [TOKEN, ACC, 'should-never-leave', 'never-sent', 'env_vars', 'zone0000000000000000000000000001']) expect(text).not.toContain(bad);
  });
  test('cached for 30 s unless fresh', async () => {
    const { sent, call } = fake();
    const now = () => new Date('2026-12-07T10:00:00Z');
    await cf.overview({ secret: secret(), call, now });
    const n = sent.length;
    await cf.overview({ secret: secret(), call, now });
    expect(sent.length).toBe(n);
    await cf.overview({ secret: secret(), call, now }, true);
    expect(sent.length).toBe(2 * n);
  });
});

describe('rollback', () => {
  const deps = (call: ReturnType<typeof fake>['call']) => ({ secret: secret(), call, dir, now: () => new Date('2026-12-07T10:00:00Z') });
  test('refuses when the live deployment changed since the page loaded, and sends nothing', async () => {
    const { sent, call } = fake();
    const r = await cf.rollback(deps(call), { project: 'ozo-fm', to: OLDER, expectLive: OLDER });
    expect(r.done).toBe(false);
    expect(r.message).toContain('changed since the page loaded');
    expect(sent.some((s) => s.method !== 'GET')).toBe(false);
  });
  test('refuses a preview and the live one', async () => {
    const { call } = fake();
    expect((await cf.rollback(deps(call), { project: 'ozo-fm', to: PREVIEW, expectLive: LIVE })).message).toContain('only a production deployment');
    expect((await cf.rollback(deps(call), { project: 'ozo-fm', to: LIVE, expectLive: LIVE })).message).toContain('already live');
  });
  test('rolls back, records a rollback event and moves live in status.json and the pipeline', async () => {
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ v: 1, live: { 'ozo-fm': { commit: 'd982acf', deploymentId: LIVE } }, pipeline: { sites: { 'ozo-fm': { state: 'production', failures: 0, awaiting: [], production: { commit: 'd982acf', deploymentId: LIVE } } } } }));
    const { sent, call } = fake({ [`POST /accounts/${ACC}/pages/projects/ozo-fm/deployments/${OLDER}/rollback`]: { success: true, errors: [], result: { id: 'new-id' } } });
    const r = await cf.rollback(deps(call), { project: 'ozo-fm', to: OLDER, expectLive: LIVE });
    expect(r).toMatchObject({ done: true });
    expect(r.message).toContain('bbbbbbbb');
    expect(sent.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual([`/accounts/${ACC}/pages/projects/ozo-fm/deployments/${OLDER}/rollback`]);
    const ev = JSON.parse(readFileSync(join(dir, 'deploys.jsonl'), 'utf8').trim());
    expect(ev).toMatchObject({ event: 'rollback', site: 'ozo-fm', target: 'production', fromDeploymentId: LIVE, deploymentId: OLDER, commit: '7a7a7a7a7a7a' });
    const st = JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'));
    expect(st.live['ozo-fm']).toMatchObject({ deploymentId: OLDER, via: 'rollback' });
    expect(st.pipeline.sites['ozo-fm'].rollback).toMatchObject({ from: LIVE, to: OLDER });
    expect(st.pipeline.sites['ozo-fm'].production.deploymentId).toBe(LIVE);   // the approved build stays on record
  });
});

describe('the other changes', () => {
  const deps = (call: ReturnType<typeof fake>['call']) => ({ secret: secret(), call, dir });
  test('delete refuses production, the live one and an aliased preview; deletes a plain preview', async () => {
    const { sent, call } = fake({ [`DELETE /accounts/${ACC}/pages/projects/ozo-fm/deployments/${PREVIEW}`]: { success: true, errors: [], result: null } });
    expect((await cf.deleteDeployment(deps(call), { project: 'ozo-fm', id: LIVE })).message).toContain('live deployment');
    expect((await cf.deleteDeployment(deps(call), { project: 'ozo-fm', id: OLDER })).message).toContain('production deployments are kept');
    expect((await cf.deleteDeployment(deps(call), { project: 'ozo-fm', id: PREVIEW_ALIASED })).message).toContain('next.ozo-fm.pages.dev');
    expect(sent.some((s) => s.method === 'DELETE')).toBe(false);
    const r = await cf.deleteDeployment(deps(call), { project: 'ozo-fm', id: PREVIEW });
    expect(r.done).toBe(true);
    expect(sent.filter((s) => s.method === 'DELETE')).toHaveLength(1);
    expect(sent.find((s) => s.method === 'DELETE')!.path).not.toContain('force');
    expect(readFileSync(join(dir, 'deploys.jsonl'), 'utf8')).toContain('"action":"delete-deployment"');
  });
  test('attach a domain: checks the name and that it is new, posts only the name', async () => {
    const { sent, call } = fake({ [`POST /accounts/${ACC}/pages/projects/ozo-fm/domains`]: { success: true, errors: [], result: { name: 'radio.viviv.io', status: 'initializing' } } });
    expect((await cf.attachDomain(deps(call), { project: 'ozo-fm', name: 'not a host' })).done).toBe(false);
    expect((await cf.attachDomain(deps(call), { project: 'ozo-fm', name: 'fm.viviv.io' })).message).toContain('already on');
    const r = await cf.attachDomain(deps(call), { project: 'ozo-fm', name: 'Radio.viviv.io' });
    expect(r.done).toBe(true);
    expect(r.message).toContain('ozo-fm.pages.dev');
    expect(sent.find((s) => s.method === 'POST')!.body).toEqual({ name: 'radio.viviv.io' });
  });
  test('analytics off: PUT auto_install false for that site only; says when it needs Account Settings Edit', async () => {
    const tag = '0123456789abcdef0123456789abcdee';
    const { sent, call } = fake({ [`PUT /accounts/${ACC}/rum/site_info/${tag}`]: { success: false, errors: [{ code: 10000, message: 'Authentication error' }] } });
    const r = await cf.analyticsOff(deps(call), { siteTag: tag });
    expect(r.done).toBe(false);
    expect(sent.find((s) => s.method === 'PUT')!.body).toEqual({ auto_install: false, zone_tag: 'zone0000000000000000000000000001', host: 'viviv.io' });
    const ok = fake({ [`PUT /accounts/${ACC}/rum/site_info/${tag}`]: { success: true, errors: [], result: {} } });
    expect((await cf.analyticsOff(deps(ok.call), { siteTag: tag })).done).toBe(true);
  });
  test('not set up: every change refuses without a call', async () => {
    const { sent, call } = fake();
    expect((await cf.rollback({ secret: secret(false), call }, { project: 'ozo-fm', to: OLDER, expectLive: LIVE })).message).toContain('not set up');
    expect(sent).toHaveLength(0);
  });
});

describe('routes', () => {
  const ctx = (method: string, path: string, headers: Record<string, string> = {}, ip = '127.0.0.1', host = '127.0.0.1:47137', b?: unknown) => {
    const url = new URL(`http://${host}${path}`);
    const req = new Request(url, { method, headers, ...(b ? { body: JSON.stringify(b) } : {}) });
    return { req, url, p: url.pathname, q: url.searchParams, m: method, ip };
  };
  const { call } = fake();
  const routes = makeRoutes({ cf: { secret: secret(false), call, dir }, owner: () => true });
  test('GET answers the overview; other paths are not ours', async () => {
    expect(await routes(ctx('GET', '/api/sites'))).toBeNull();
    const r = await routes(ctx('GET', '/api/cloudflare'));
    expect(r!.status).toBe(200);
    expect((await r!.json()).setup.ready).toBe(false);
  });
  test('changes need loopback, a loopback Origin and the confirm header', async () => {
    const good = { Origin: 'http://localhost:5847', 'X-Starfield-Confirm': '1', 'Content-Type': 'application/json' };
    expect((await routes(ctx('POST', '/api/cloudflare/rollback', { 'X-Starfield-Confirm': '1' })))!.status).toBe(403);           // no Origin (a script)
    expect((await routes(ctx('POST', '/api/cloudflare/rollback', { ...good, Origin: 'https://evil.example' })))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/cloudflare/rollback', { Origin: good.Origin })))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/cloudflare/rollback', good, '100.64.0.2')))!.status).toBe(403);                      // tailnet
    const r = await routes(ctx('POST', '/api/cloudflare/rollback', good, '127.0.0.1', '127.0.0.1:47137', { project: 'ozo-fm', to: OLDER, expectLive: LIVE }));
    expect(r!.status).toBe(409);   // refused: not set up
    expect((await r!.json()).message).toContain('not set up');
    expect((await routes(ctx('GET', '/api/cloudflare/rollback')))!.status).toBe(405);
  });
});

describe('demo data', () => {
  test('?demo=1 serves the recorded answers, marked demo, without touching the cache or the Keychain', async () => {
    const routes = makeRoutes({ cf: { secret: secret(false) }, owner: () => true });
    const url = new URL('http://127.0.0.1:47137/api/cloudflare?demo=1');
    const r = await routes({ req: new Request(url), url, p: url.pathname, q: url.searchParams, m: 'GET', ip: '127.0.0.1' });
    const o = await r!.json();
    expect(o.demo).toBe(true);
    expect(o.projects[0].name).toBe('ozo-fm');
    expect(JSON.stringify(o)).not.toContain('0123456789abcdef0123456789abcdef');
    const real = await cf.overview({ secret: secret(false) });
    expect(real.setup.ready).toBe(false);
  });
});

describe('live addresses', () => {
  test('active custom domains first as links, pending ones with their status, then pages.dev, then the live deployment', () => {
    const live = { url: 'https://aaaaaaaa.ozo-fm.pages.dev' } as cf.Deployment;
    const links = cf.liveLinks({ subdomain: 'ozo-fm.pages.dev', live, domains: [
      { name: 'fm.ozo.viviv.io', status: 'active' } as cf.Domain, { name: 'radio.viviv.io', status: 'pending' } as cf.Domain] });
    expect(links).toEqual([
      { kind: 'domain', label: 'fm.ozo.viviv.io', url: 'https://fm.ozo.viviv.io', status: 'active' },
      { kind: 'domain', label: 'radio.viviv.io', url: null, status: 'pending' },
      { kind: 'pages', label: 'ozo-fm.pages.dev', url: 'https://ozo-fm.pages.dev', status: null },
      { kind: 'deployment', label: 'aaaaaaaa.ozo-fm.pages.dev', url: 'https://aaaaaaaa.ozo-fm.pages.dev', status: null },
    ]);
    expect(cf.liveLinks({ subdomain: null, live: { url: 'javascript:alert(1)' } as cf.Deployment, domains: [] })).toEqual([]);
  });
});

describe('R2 off', () => {
  test('R2 not turned on (10042) is said calmly on its tab, not counted as a failed read', async () => {
    const off = { success: false, errors: [{ code: 10042, message: 'Please enable R2 through the Cloudflare Dashboard.' }] };
    const { call } = fake({ [`GET /accounts/${ACC}/r2/buckets`]: off });
    const o = await cf.overview({ secret: secret(), call }, true);
    expect(o.bucketsError).toBe(cf.R2_OFF);
    expect(o.errors.join(' ')).not.toContain('R2');
  });
});
