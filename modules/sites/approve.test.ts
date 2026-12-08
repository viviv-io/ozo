// The Approve And Go Live press: what the server runs, and every refusal. No test deploys anything: the deploy tool is a fake.
import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approveArgs, checkApprove, clearNonces, mintNonce, NONCE_TTL, takeNonce } from './approve';
import { parseStatus } from './index';
import { makeRoutes } from './routes';

const row = (o: Record<string, unknown>) => ({ commit: 'd982acf', url: 'https://5b7e3a65.ozo-site.pages.dev', smoke: 'pass', distSha256: 'aa83caa64810' + '0'.repeat(52), at: '2026-12-07T09:00:00Z', summary: 'ozo-site d982acf · 203 KB gz (+8 KB) · built in 25 s', ...o });
const statusWith = (awaiting: unknown[]) => JSON.stringify({ live: {}, pipeline: { sites: { 'ozo-site': { state: 'awaiting', awaiting } } } });
const setup = (awaiting: unknown[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'sites-approve-'));
  writeFileSync(join(dir, 'status.json'), statusWith(awaiting));
  const calls: string[][] = [];
  const routes = makeRoutes({ dir, owner: () => true, dryRun: true, run: async (a) => { calls.push(a); return { code: 0, out: 'dry run: would deploy' }; } });
  return { routes, calls };
};
const ctx = (path: string, init: RequestInit & { site?: boolean } = {}) => {
  const url = new URL(`http://127.0.0.1:4800${path}`);
  const headers = new Headers(init.headers);
  if (init.site !== false) { headers.set('origin', url.origin); headers.set('sec-fetch-site', 'same-origin'); }
  const req = new Request(url, { ...init, headers });
  return { req, url, p: url.pathname, q: url.searchParams, m: req.method };
};
const post = (nonce: unknown, b: Record<string, unknown> = {}, site = true) =>
  ctx('/api/sites/approve', { method: 'POST', site, body: JSON.stringify({ site: 'ozo-site', commit: 'd982acf', dist: 'aa83caa64810', nonce, ...b }) });
const nonceOf = async (routes: ReturnType<typeof setup>['routes']) => ((await (await routes(ctx('/api/sites/nonce')))!.json()) as { nonce: string }).nonce;

beforeEach(() => clearNonces());

describe('what runs', () => {
  test('exactly deploy approve <site> <commit> --dist <hash12> --by, nothing else', async () => {
    const { routes, calls } = setup([row({})]);
    const r = (await routes(post(await nonceOf(routes))))!;
    expect(r.status).toBe(200);
    expect(calls).toEqual([['approve', 'ozo-site', 'd982acf', '--dist', 'aa83caa64810', '--by', 'the owner (Sites page)', '--dry-run']]);
    expect(approveArgs('ozo-site', 'd982acf', 'aa83caa64810', false).includes('--dry-run')).toBe(false);
  });
});

describe('refused before the deploy tool is asked', () => {
  test('not a same-origin browser request (no Sec-Fetch-Site, or a foreign Origin)', async () => {
    const { routes, calls } = setup([row({})]);
    const n = await nonceOf(routes);
    expect((await routes(post(n, {}, false)))!.status).toBe(403);
    const foreign = ctx('/api/sites/approve', { method: 'POST', body: JSON.stringify({ nonce: n }), headers: { origin: 'https://elsewhere.example', 'sec-fetch-site': 'same-origin' }, site: false });
    expect((await routes(foreign))!.status).toBe(403);
    expect((await routes(ctx('/api/sites/nonce', { site: false })))!.status).toBe(403);
    expect(calls).toEqual([]);
  });
  test('a missing, wrong, reused or expired nonce', async () => {
    const { routes, calls } = setup([row({})]);
    expect((await routes(post(undefined)))!.status).toBe(403);
    expect((await routes(post('nope')))!.status).toBe(403);
    const n = await nonceOf(routes);
    expect((await routes(post(n)))!.status).toBe(200);
    expect((await routes(post(n)))!.status).toBe(403); // single use
    const old = mintNonce(Date.now() - NONCE_TTL - 1);
    expect(takeNonce(old)).toBe(false);
    expect(calls.length).toBe(1);
  });
  test('a GET cannot approve', async () => {
    const { routes, calls } = setup([row({})]);
    expect((await routes(ctx('/api/sites/approve')))!.status).toBe(405);
    expect(calls).toEqual([]);
  });
  test('a build that is not waiting, with another commit or another dist', async () => {
    const { routes, calls } = setup([row({})]);
    for (const b of [{ commit: 'abc1234' }, { dist: 'bbbbbbbbbbbb' }, { site: 'ozo-fm' }, { dist: 'aa83' }, { commit: 'zzzzzzz' }, { site: '../x' }]) {
      const r = (await routes(post(await nonceOf(routes), b)))!;
      expect([400, 409]).toContain(r.status);
    }
    expect(calls).toEqual([]);
  });
  test('a superseded build: only the newest preview of a site can go live', async () => {
    const { routes, calls } = setup([row({ at: '2026-12-07T08:00:00Z' }), row({ distSha256: 'cc11cc11cc11' + '0'.repeat(52), at: '2026-12-07T09:00:00Z' })]);
    const old = (await routes(post(await nonceOf(routes))))!;
    expect(old.status).toBe(409);
    expect(((await old.json()) as { error: string }).error).toContain('superseded');
    expect((await routes(post(await nonceOf(routes), { dist: 'cc11cc11cc11' })))!.status).toBe(200);
    expect(calls.length).toBe(1);
  });
  test('a build whose smoke test failed or did not run', async () => {
    for (const smoke of ['fail', '', 'running']) {
      const { routes, calls } = setup([row({ smoke })]);
      const r = (await routes(post(await nonceOf(routes))))!;
      expect(r.status).toBe(409);
      expect(((await r.json()) as { error: string }).error).toContain('smoke');
      expect(calls).toEqual([]);
    }
  });
});

describe('checkApprove', () => {
  test('finds the waiting row, and marks only the newest approvable', () => {
    const st = parseStatus(statusWith([row({ at: '2026-12-07T08:00:00Z' }), row({ distSha256: 'cc11cc11cc11' + '0'.repeat(52) })]));
    expect(st.pipeline['ozo-site']!.awaiting.map((a) => a.superseded)).toEqual([true, false]);
    expect(checkApprove(st, 'ozo-site', 'd982acf', 'cc11cc11cc11').ok).toBe(true);
    expect(checkApprove(st, 'ozo-site', 'd982acf', 'aa83caa64810').ok).toBe(false);
  });
});

import { explainRefusal } from './approve';
describe('explainRefusal', () => {
  test('plain words and what to do', () => {
    expect(explainRefusal('a96da1d is not on main; refusing')).toBe("This build's commit is no longer on main. Use the latest row.");
    expect(explainRefusal('smoke did not pass')).toContain('smoke test did not pass');
    expect(explainRefusal('')).toContain('without saying why');
    expect(explainRefusal('boom\nsomething odd happened')).toBe('The deploy tool refused: something odd happened');
  });
});

describe('a refusal from the deploy tool', () => {
  test('comes back as plain words in `error` (the page shows it), with the tool text in `message`, never a bare status', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sites-approve-'));
    writeFileSync(join(dir, 'status.json'), statusWith([row({})]));
    const routes = makeRoutes({ dir, owner: () => true, dryRun: false, run: async () => ({ code: 1, out: 'd982acf is not on main; refusing' }) });
    const r = (await routes(post(await nonceOf(routes))))!;
    expect(r.status).toBe(502);
    const j = (await r.json()) as { ok: boolean; error: string; message: string };
    expect(j.ok).toBe(false);
    expect(j.error).toBe("This build's commit is no longer on main. Use the latest row.");
    expect(j.message).toContain('not on main');
  });
});
