import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Ctx } from '../../server/http';
import { approver, clearHealth, dateOnly, gateOf, health, healthState, history, isWaiting, liveOf, overview, parseDeploys, parseStatus, repoOf, siteIds, type Git } from './index';
import { makeRoutes } from './routes';
import { deploySource } from '../station/attention';

const L = (o: Record<string, unknown>) => JSON.stringify({ v: 1, ...o });
const JSONL = [
  L({ at: '2026-12-06T16:46:00.000Z', event: 'deploy', site: 'ozo-fm', repo: 'project-repo', commit: '086bb7e', target: 'production', deploymentId: '75e1ed94', alias: 'https://ozo-fm.pages.dev', distSha256: 'a'.repeat(64), maiaUi: 'x', checks: { tests: 'pass', umbra: 'pass', privateGrep: 'pass' }, approvedBy: 'owner', backfill: true, atApprox: true }),
  L({ at: '2026-12-06T16:47:00.000Z', event: 'smoke', site: 'ozo-fm', deploymentId: '75e1ed94', result: 'fail', note: 'blank', backfill: true, atApprox: true }),
  'not json at all',
  L({ at: '2026-12-06T16:48:00.000Z', event: 'mystery', site: 'ozo-fm' }),
  L({ at: '2026-12-06T16:49:00.000Z', event: 'deploy' }),
  L({ at: '2026-12-06T17:05:00.000Z', event: 'deploy', site: 'ozo-fm', repo: 'project-repo', commit: '086bb7e', target: 'preview', deploymentId: '62747f7f', approvedBy: null }),
  L({ at: '2026-12-06T17:06:00.000Z', event: 'deploy', site: 'ozo-fm', repo: 'project-repo', commit: '0198f27', target: 'production', deploymentId: 'ff60c0dd', alias: 'https://ozo-fm.pages.dev', approvedBy: 'owner' }),
  L({ at: '2026-12-06T17:07:00.000Z', event: 'smoke', site: 'ozo-fm', deploymentId: 'ff60c0dd', result: 'pass', gate: { noCookie: 401 } }),
  L({ at: '2026-12-06T18:01:00.000Z', event: 'smoke', site: 'ozo-fm', deploymentId: 'ff60c0dd', result: 'pass', note: 'carbon measurement', carbon: { gramsFirst: 0.03, gramsReturn: 0, green: true } }),
  L({ at: '2026-12-06T18:02:00.000Z', event: 'fail', site: 'ozo-fm', target: 'production', commit: 'aaaaaaa', step: 'upload', note: 'wrangler exit 1' }),
  L({ at: '2026-12-06T18:03:00.000Z', event: 'deploy', site: 'ozo-studio', repo: 'nowhere', commit: 'bbbbbbb', target: 'production', deploymentId: 'cc00cc00', alias: 'https://ozo-studio.pages.dev' }),
].join('\n');

beforeEach(clearHealth);

test('parsing: bad lines, unknown events and lines with no site are skipped', () => {
  const e = parseDeploys(JSONL);
  expect(e.length).toBe(8);
  expect(e.map((x) => x.event)).not.toContain('mystery');
  expect(parseDeploys('')).toEqual([]);
});

test('the join: smokes attach on deploymentId, newest first, carbon kept, the verdict is not the carbon line', () => {
  const h = history(parseDeploys(JSONL));
  const fm = h['ozo-fm']!;
  expect(fm.map((r) => r.kind)).toEqual(['fail', 'deploy', 'deploy', 'deploy']);
  const live = liveOf(fm)!;
  expect(live.deploymentId).toBe('ff60c0dd');
  expect(live.smokes).toBe(2);
  expect(live.smoke!.result).toBe('pass');
  expect(live.smoke!.gate).toEqual({ noCookie: 401 });
  expect(live.carbon!.gramsFirst).toBe(0.03);
  expect(live.approvedBy).toBe('the owner');
  const first = fm.at(-1)!;
  expect(first.approx).toBe(true);
  expect(first.backfill).toBe(true);
  expect(first.smoke!.result).toBe('fail');
  expect(first.checks).toEqual({ tests: 'pass', umbra: 'pass', privateGrep: 'pass' });
  expect(fm[2]!.approvedBy).toBeNull();
  expect(fm[0]!.step).toBe('upload');
  expect(approver('owner')).toBe('the owner');
});

test('a smoke with no deploy line is still a row (nothing is hidden)', () => {
  const h = history(parseDeploys(L({ at: '2026-12-06T10:00:00Z', event: 'smoke', site: 'x', deploymentId: 'dead', result: 'pass' })));
  expect(h.x!.length).toBe(1);
  expect(h.x![0]!.kind).toBe('smoke');
});

test('sites: the known three, plus any with a production deploy (ozo-studio), in order', () => {
  const h = history(parseDeploys(JSONL));
  expect(siteIds(h, parseStatus(null))).toEqual(['ozo-site', 'ozo-fm', 'viviv-site', 'ozo-studio']);
});

test('behind-count: rev-list from the live commit, scoped to the site folder; missing repos say why', () => {
  const calls: string[][] = [];
  const g: Git = (args) => { calls.push(args); return args[0] === 'rev-parse' ? { code: 0, out: 'abc1234' } : { code: 0, out: '2' }; };
  const dir = mkdtempSync(join(tmpdir(), 'sites-repo-'));
  mkdirSync(join(dir, '.git'));
  const r = repoOf('ozo-fm', 'project-repo', '0198f27', g, { 'project-repo': dir });
  expect(r).toMatchObject({ head: 'abc1234', behind: 2, path: 'Tools/ozo', found: true });
  expect(calls[1]).toEqual(['rev-list', '--count', '0198f27..HEAD', '--', 'Tools/ozo']);
  expect(repoOf('ozo-site', 'ozo-site', 'abc; rm -rf', g, { 'ozo-site': dir }).behind).toBeNull();
  expect(repoOf('x', 'nowhere', 'abc1234', g, {}).found).toBe(false);
  const bad: Git = (args) => (args[0] === 'rev-parse' ? { code: 0, out: 'abc1234' } : { code: 128, out: '' });
  expect(repoOf('ozo-site', 'ozo-site', 'abc1234', bad, { 'ozo-site': dir }).why).toMatch(/not in this checkout/);
});

test('gate: PIN and owner sign-in from the newest production push; guest expiry as a date only', () => {
  const s = { guestExpires: '2026-12-07T16:38:10.426Z', pushes: [
    { project: 'ozo-fm', env: 'production', ok: true, at: '2026-12-06T16:00:00Z' },
    { project: 'ozo-fm', env: 'production', ok: true, at: '2026-12-06T16:01:00Z', secret: 'OWNER_TOKEN_KEY' },
    { project: 'ozo-fm', env: 'production', ok: true, at: '2026-12-06T16:02:00Z', secret: 'GUEST_EXPIRES' },
    { project: 'viviv-site', env: 'production', ok: false, at: '2026-12-06T16:00:00Z' },
  ] };
  const g = gateOf('ozo-fm', s, Date.parse('2026-12-06T20:00:00Z'));
  expect(g).toMatchObject({ pin: 'on', owner: 'on', guestExpired: false });
  expect(g.guestExpires).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(JSON.stringify(g)).not.toContain('T16:38');
  expect(gateOf('viviv-site', s)).toMatchObject({ pin: 'failed', owner: 'unknown', guestExpires: null });
  expect(gateOf('ozo-studio', {})).toMatchObject({ pin: 'unknown', guestExpires: null });
  expect(dateOnly('nope')).toBeNull();
});

test('health: 401 is up behind the gate, cached for 60 s, https only', async () => {
  expect(healthState(401)).toBe('gated');
  expect(healthState(200)).toBe('up');
  expect(healthState(503)).toBe('down');
  let n = 0;
  const p = async () => { n++; return { status: 401 }; };
  expect((await health('https://a.pages.dev', p, 1000)).state).toBe('gated');
  await health('https://a.pages.dev', p, 30_000);
  expect(n).toBe(1);
  await health('https://a.pages.dev', p, 62_000);
  expect(n).toBe(2);
  expect((await health('https://b.pages.dev', async () => { throw new Error('timeout'); }, 0)).state).toBe('down');
  expect((await health('http://insecure', p, 0)).state).toBe('unknown');
});

const RUNNING = { v: 1, updatedAt: '2026-12-06T18:10:00Z', running: { site: 'ozo-site', target: 'production', commit: 'cd99094', startedAt: '2026-12-06T18:09:00Z', step: 'approve', steps: [
  { name: 'build', state: 'pass', at: '2026-12-06T18:09:10Z', note: 'maia-ui b0c1610' },
  { name: 'approve', state: 'waiting', at: '2026-12-06T18:09:30Z', note: 'the owner says yes to this build' },
] }, live: {} };

test('status: steps and the waiting step, leniently', () => {
  const s = parseStatus(JSON.stringify(RUNNING));
  expect(s.running!.steps.map((x) => x.state)).toEqual(['pass', 'waiting']);
  expect(s.running!.waiting!.name).toBe('approve');
  expect(isWaiting('approve', 'running')).toBe(true);
  expect(isWaiting('build', 'running')).toBe(false);
  expect(parseStatus('{broken').running).toBeNull();
  expect(parseStatus(JSON.stringify({ running: { steps: [null, 4, { name: 'x', state: 'fail' }] } })).running!.steps.length).toBe(1);
});

test('attention: a deploy waiting for a yes is one item, weight 4, opening the Sites page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sites-att-'));
  writeFileSync(join(dir, 'status.json'), JSON.stringify(RUNNING));
  const items = deploySource(dir)(Date.parse('2026-12-06T18:10:00Z'));
  expect(items.length).toBe(1);
  expect(items[0]).toMatchObject({ source: 'deploy', weight: 4, open: { kind: 'page', port: 5847, path: '/#/command/sites' } });
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ ...RUNNING, running: null }));
  expect(deploySource(dir)(0)).toEqual([]);
  expect(deploySource(join(dir, 'missing'))(0)).toEqual([]);
});

const ctx = (path: string, o: { m?: string; host?: string } = {}): Ctx => {
  const url = new URL(`http://${o.host ?? '127.0.0.1:47137'}${path}`);
  return { req: new Request(url, { method: o.m ?? 'GET' }), url, p: url.pathname, q: url.searchParams, m: o.m ?? 'GET', ip: '127.0.0.1' };
};

test('routes: owner only, GET only, overview and status', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sites-routes-'));
  writeFileSync(join(dir, 'deploys.jsonl'), JSONL);
  writeFileSync(join(dir, 'status.json'), JSON.stringify(RUNNING));
  const deps = { dir, pinState: join(dir, 'no-pin.json'), repos: {}, probe: async () => ({ status: 401 }) };
  const r = makeRoutes(deps);
  expect(await r(ctx('/api/other'))).toBeNull();
  expect((await r(ctx('/api/sites', { m: 'POST' })))!.status).toBe(405);
  expect((await makeRoutes({ ...deps, owner: () => false })(ctx('/api/sites')))!.status).toBe(403);
  expect((await makeRoutes(deps)(ctx('/api/sites', { host: 'evil.example' })))!.status).toBe(403);
  const o = await (await r(ctx('/api/sites')))!.json();
  expect(o.sites.map((s: { id: string }) => s.id)).toEqual(['ozo-site', 'ozo-fm', 'viviv-site', 'ozo-studio']);
  const fm = o.sites.find((s: { id: string }) => s.id === 'ozo-fm');
  expect(fm.address).toBe('https://ozo-fm.pages.dev');
  expect(fm.health.state).toBe('gated');
  expect(fm.repo.found).toBe(false);
  expect(fm.gate.guestExpires).toBeNull();
  const st = await (await r(ctx('/api/sites/status')))!.json();
  expect(st.running.waiting.name).toBe('approve');
  expect((await r(ctx('/api/sites/nope')))!.status).toBe(404);
  const ov = await overview(deps);
  expect(ov.history['ozo-fm']!.length).toBe(4);
});

describe('the deploy pipeline in status.json', () => {
  test('previews waiting for a yes with the approve command, and bundle and build stats', () => {
    const st = parseStatus(JSON.stringify({ live: {}, pipeline: {
      sites: { 'ozo-site': { state: 'awaiting', awaiting: [{ commit: 'd982acf', url: 'https://5b7e3a65.ozo-site.pages.dev', smoke: 'pass', distSha256: 'aa83caa64810' + '0'.repeat(52), summary: 'ozo-site d982acf · 203 KB gz (first measured) · built in 25 s' }] } },
      stats: { 'ozo-site': { runs: [], gzip: { last: 207505, median: 207505, p90: 207505, trendPct: 0, n: 1 }, build: { last: 25000, median: 25000, p90: 25000, trendPct: 0, n: 1 } } },
    } }));
    const p = st.pipeline['ozo-site']!;
    expect(p.awaiting[0]!.approve).toBe('deploy approve ozo-site d982acf --dist aa83caa64810');
    expect(p.gzip!.last).toBe(207505);
    expect(p.lastSummary).toContain('203 KB gz');
    expect(parseStatus('{}').pipeline).toEqual({});
  });
});

describe('rollback events', () => {
  test('a rollback (starfield Cloudflare page) is the live build until the next production deploy', () => {
    const ev = parseDeploys([
      JSON.stringify({ event: 'deploy', site: 'ozo-fm', target: 'production', at: '2026-12-06T10:00:00Z', commit: 'aaa1111', deploymentId: 'd-a' }),
      JSON.stringify({ event: 'deploy', site: 'ozo-fm', target: 'production', at: '2026-12-06T12:00:00Z', commit: 'bbb2222', deploymentId: 'd-b' }),
      JSON.stringify({ event: 'rollback', site: 'ozo-fm', target: 'production', at: '2026-12-07T10:00:00Z', commit: 'aaa1111', deploymentId: 'd-a', fromDeploymentId: 'd-b' }),
    ].join('\n'));
    const rows = history(ev)['ozo-fm']!;
    expect(rows[0]!.kind).toBe('rollback');
    expect(liveOf(rows)).toMatchObject({ kind: 'rollback', commit: 'aaa1111', deploymentId: 'd-a' });
  });
});

import { withSubjects } from './index';
test('withSubjects: each waiting build gets its commit subject, one line; none without a checkout or for a bad hash', () => {
  const p = { state: 'awaiting', error: null, gzip: null, build: null, lastSummary: null, awaiting: [
    { commit: 'abc1234', url: '', smoke: 'pass', summary: '', approve: '', dist: '', at: '', superseded: false, subject: null, onMain: null },
    { commit: 'not a sha', url: '', smoke: 'pass', summary: '', approve: '', dist: '', at: '', superseded: false, subject: null, onMain: null }] };
  const run = (args: string[]) => (args[0] === 'merge-base' ? { code: args[2] === 'abc1234' ? 0 : 1, out: '' } : { code: 0, out: `${args[3]} subject line\nbody` });
  const r = withSubjects(p, '/repo', run)!;
  expect(r.awaiting[0]!.subject).toBe('abc1234 subject line');
  expect(r.awaiting[0]!.onMain).toBe(true);
  expect(r.awaiting[1]!.subject).toBeNull();
  expect(withSubjects(p, null, run)).toBe(p);
  expect(withSubjects(null, '/repo', run)).toBeNull();
});

test('withSubjects: a commit that is not on main (or not in the checkout) is marked off main', () => {
  const row = (commit: string) => ({ commit, url: '', smoke: 'pass', summary: '', approve: '', dist: '', at: '', superseded: false, subject: null, onMain: null });
  const p = { state: 'awaiting', error: null, gzip: null, build: null, lastSummary: null, awaiting: [row('a96da1d'), row('61a8a19')] };
  const run = (args: string[]) => (args[0] === 'merge-base' ? { code: args[2] === '61a8a19' ? 0 : 128, out: '' } : { code: 128, out: '' });
  expect(withSubjects(p, '/repo', run)!.awaiting.map((a) => a.onMain)).toEqual([false, true]);
});
