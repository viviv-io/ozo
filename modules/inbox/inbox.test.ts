import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { append, checkAsk, devAhead, promoteDev, promoteItems, PROMOTE_REPOS, deployItems, inbox, mergePr, NOREPLY, UMBRA, PR_REPOS, prInfo, readRecords, resetCache, stationItems, type Ask, type Sh } from './index';
import { makeRoutes } from './routes';
import { clearNonces, mintNonce } from '../sites/approve';
import type { Status } from '../sites/index';

const aw = (o: Record<string, unknown>) => ({ commit: 'aaaaaaa', url: 'https://x', smoke: 'pass', summary: 's', approve: '', dist: 'd'.repeat(12), at: '2026-12-07T10:00:00Z', superseded: false, subject: 'Subject', onMain: true, ...o });
const st = (awaiting: unknown[], live: unknown = {}) => ({ live, pipeline: { 'viviv-site': { state: 'idle', error: null, awaiting, gzip: null, build: null, lastSummary: null } } }) as unknown as Status;
let dir: string, file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'inbox-')); file = join(dir, 'in.jsonl'); resetCache(); clearNonces(); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('deploys', () => {
  test('one row per site: the newest passing build, older ones folded', () => {
    const items = deployItems(st([aw({ commit: '1111111', at: '2026-12-07T08:00:00Z' }), aw({ commit: '2222222', at: '2026-12-07T09:00:00Z' }), aw({ commit: '3333333', at: '2026-12-07T11:00:00Z', smoke: 'fail' })]));
    expect(items).toHaveLength(1);
    expect(items[0]!.hash).toBe('2222222');
    expect(items[0]!.older).toBe(2);
  });
  test('a site with no passing build has no row', () => { expect(deployItems(st([aw({ smoke: 'fail' }), aw({ onMain: false })]))).toEqual([]); });
});

describe('done rows leave', () => {
  test('a build that is live, or older than what is live, has no row', () => {
    expect(deployItems(st([aw({ commit: '48b3f80', at: '2026-12-07T23:00:00Z' })], { 'viviv-site': { commit: '74b48d2abc', at: '2026-12-08T01:00:00Z' } }))).toEqual([]);
    expect(deployItems(st([aw({ commit: '74b48d2', at: '2026-12-08T02:00:00Z' })], { 'viviv-site': { commit: '74b48d2abc', at: '2026-12-08T01:00:00Z' } }))).toEqual([]);
    expect(deployItems(st([aw({ commit: '9999999', at: '2026-12-08T02:00:00Z' })], { 'viviv-site': { commit: '74b48d2abc', at: '2026-12-08T01:00:00Z' } }))).toHaveLength(1);
  });
  test('a merged or closed pull request has no row', async () => {
    append(checkAsk({ id: 'pr-ozo-37', kind: 'pr', repo: 'viviv-io/ozo', number: 37, title: 't' }).ask as never, file);
    const out = (state: string): Sh => async () => ({ code: 0, out: JSON.stringify({ state, headRefOid: 'abcdef1', title: 't', statusCheckRollup: [] }) });
    expect((await inbox({ dir, file, station: async () => null, run: out('MERGED') })).items).toEqual([]);
    resetCache();
    expect((await inbox({ dir, file, station: async () => null, run: out('CLOSED') })).items).toEqual([]);
    resetCache();
    expect((await inbox({ dir, file, station: async () => null, run: out('OPEN') })).items).toHaveLength(1);
  });
  test('the station has no row for a hash it already runs', () => {
    const o = { data: 'live', status: { runningDir: '~/o', runningHash: '84e0750', loaded: true, targetDir: '~/o', targetHash: '84e0750', targetMain: '', ready: '~/o 84e0750', previous: '', streams: [], build: null }, view: { onTarget: true, prepared: true, upToDate: false, live: [], running: [], canBack: false }, job: null } as never;
    expect(stationItems(o, '84e075020')).toEqual([]);
    expect(stationItems(o, '1111111aa')).toHaveLength(1);
  });
});

describe('station', () => {
  const o = (view: Record<string, unknown>, job: unknown = null) => ({ data: 'live', why: null, source: { host: 'n', dir: '~/o', project: null }, status: { runningDir: '~/old', runningHash: '111', loaded: true, targetDir: '~/o', targetHash: '222', targetMain: '333', ready: '', previous: '', streams: [], build: null }, view: { onTarget: false, prepared: false, upToDate: false, live: [], running: [], canBack: false, ...view }, job }) as never;
  test('prepare and switch at the main hash; switch says it goes off air', () => {
    const i = stationItems(o({}));
    expect(i.map((x) => x.action.op)).toEqual(['prepare', 'switch']);
    expect(i[0]!.hash).toBe('333');
    expect(i[1]!.detail).toContain('off air for about 1 to 2 minutes');
  });
  test('nothing when the station already runs main; blocked while a job runs', () => {
    expect(stationItems(o({ onTarget: true, prepared: true, upToDate: true }))).toEqual([]);
    expect(stationItems(o({}, { action: 'prepare', endedAt: null, step: 'build' }))[0]!.blocked).toContain('running');
  });
  test('no answer, no rows', () => { expect(stationItems(null)).toEqual([]); });
});

describe('asks', () => {
  test('a decision needs two choices; ids and hash are checked', () => {
    expect(checkAsk({ id: 'baton-f617142', title: 'Re-author?', hash: 'f617142', choices: [{ id: 'reauthor', label: 'Re-author and force-push', effect: 'rewrites it' }, { id: 'leave', label: 'Leave it', effect: '' }] }).ask?.choices).toHaveLength(2);
    expect(checkAsk({ id: 'x', title: 't' }).ask).toBeNull();
    expect(checkAsk({ id: 'ok-id', title: 't', choices: [{ id: 'a', label: 'A' }] }).why).toContain('two choices');
    expect(checkAsk({ id: 'ok-id', title: 't', hash: 'zz', choices: [] }).why).toContain('hash');
    expect(checkAsk({ id: 'pr-1', kind: 'pr', title: 't', repo: 'evil/x', number: 1 }).why).toContain('repo');
  });
  test('answered asks leave the inbox', async () => {
    const a = checkAsk({ id: 'd-1', title: 'Pick', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }).ask!;
    append(a as never, file);
    const run: Sh = async () => ({ code: 1, out: '' });
    expect((await inbox({ dir, file, station: async () => null, run })).items.map((i) => i.id)).toContain('d-1');
    append({ answer: true, id: 'd-1', choice: 'a', at: 'now' }, file);
    expect(readRecords(file).answers['d-1']!.choice).toBe('a');
    expect((await inbox({ dir, file, station: async () => null, run })).items.map((i) => i.id)).not.toContain('d-1');
  });
});

const pr: Ask = { id: 'pr-ozo-24', kind: 'pr', title: 'ozo island', detail: '', at: '', from: '', choices: [], hash: null, repo: 'viviv-io/ozo', number: 24 };
const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
/** A fake shell: answers by the command's start. */
const fake = (over: Record<string, { code: number; out: string }> = {}, seen: string[] = []): Sh => async (cmd) => {
  const k = cmd.slice(0, 3).join(' '); seen.push(cmd.join(' '));
  const table: Record<string, { code: number; out: string }> = {
    'gh pr view': { code: 0, out: JSON.stringify({ state: 'OPEN', headRefOid: HEAD, title: 'island', statusCheckRollup: [{ conclusion: 'SUCCESS' }] }) },
    'git rev-parse --abbrev-ref': { code: 0, out: 'main' }, 'git fetch -q': { code: 0, out: '' }, 'git rev-parse FETCH_HEAD': { code: 0, out: HEAD },
    'git rev-parse main': { code: 0, out: 'm1' }, 'git rev-parse origin/main': { code: 0, out: 'm1' }, 'git merge-base --is-ancestor': { code: 0, out: '' },
    'git log --format=%ae|%ce|%aI|%cI': { code: 0, out: `${NOREPLY}|${NOREPLY}|2026-12-07T10:00:00+00:00|2026-12-07T10:00:00+00:00` },
    'git merge --ff-only': { code: 0, out: '' }, [`python3 ${UMBRA} git`]: { code: 0, out: '' }, ...over,
  };
  const hit = Object.keys(table).sort((a, b) => b.length - a.length).find((p) => cmd.join(' ').startsWith(p));
  void k; return hit ? table[hit]! : { code: 1, out: 'unexpected ' + cmd.join(' ') };
};
describe('merge', () => {
  test('green, fast-forward, viviv-io, UTC: merges and pushes through Umbra, never gh pr merge', async () => {
    const seen: string[] = [];
    const r = await mergePr(pr, HEAD.slice(0, 9), fake({}, seen));
    expect(r.ok).toBe(true);
    expect(seen.some((s) => s.startsWith('git merge --ff-only'))).toBe(true);
    expect(seen.some((s) => s.includes('umbra.py git push origin main'))).toBe(true);
    expect(seen.some((s) => s.includes('gh pr merge'))).toBe(false);
  });
  test('refuses a moved PR, a wrong author, a non-UTC time, a stale branch and red checks', async () => {
    expect((await mergePr(pr, '1234567', fake())).message).toContain('moved');
    expect((await mergePr(pr, HEAD, fake({ 'git log --format=%ae|%ce|%aI|%cI': { code: 0, out: 'a@b.c|a@b.c|2026-12-07T10:00:00+00:00|2026-12-07T10:00:00+00:00' } }))).message).toContain('viviv-io');
    expect((await mergePr(pr, HEAD, fake({ 'git log --format=%ae|%ce|%aI|%cI': { code: 0, out: `${NOREPLY}|${NOREPLY}|2026-12-07T10:00:00-05:00|2026-12-07T10:00:00-05:00` } }))).message).toContain('UTC');
    expect((await mergePr(pr, HEAD, fake({ 'git merge-base --is-ancestor': { code: 1, out: '' } }))).message).toContain('updating');
    resetCache();
    expect((await mergePr(pr, HEAD, fake({ 'gh pr view': { code: 0, out: JSON.stringify({ state: 'OPEN', headRefOid: HEAD, title: 't', statusCheckRollup: [{ conclusion: 'FAILURE' }] }) } }))).message).toContain('not green');
  });
  test('only allow-listed repos', () => { expect(Object.keys(PR_REPOS)).toContain('viviv-io/ozo'); });
  test('checks summary reads failing and running', async () => {
    const r = await prInfo(pr, async () => ({ code: 0, out: JSON.stringify({ state: 'OPEN', headRefOid: HEAD, title: 't', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS' }] }) }));
    expect(r?.checks).toBe('pending'); expect(r?.checksText).toBe('1 passing, 1 running');
  });
});

describe('routes', () => {
  const ctx = (path: string, method: string, o: { b?: unknown; ip?: string; host?: string; same?: boolean } = {}) => {
    const headers = new Headers({ host: o.host ?? 'localhost:8737', 'content-type': 'application/json', ...(o.same === false ? {} : { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:8737' }) });
    const req = new Request(`http://localhost:8737${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(o.b ?? {}) : undefined });
    return { req, url: new URL(req.url), p: path, m: method, q: new URL(req.url).searchParams, ip: o.ip ?? '127.0.0.1' } as never;
  };
  test('an agent can post an ask but never press it', async () => {
    const r = makeRoutes({ file, dir, owner: () => true, station: async () => null, run: fake() });
    const posted = await r(ctx('/api/inbox/ask', 'POST', { b: { id: 'baton-f617142', title: 'Re-author?', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, same: false }));
    expect(posted!.status).toBe(201);
    expect((await r(ctx('/api/inbox/ask', 'POST', { b: { id: 'baton-f617142', title: 'x', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] } })))!.status).toBe(409);
    expect((await r(ctx('/api/inbox/ask', 'POST', { b: { id: 'zz-1', title: 'x' }, ip: '100.64.0.9', host: 'mac.tailnet' })))!.status).toBe(403);
    const noBrowser = await r(ctx('/api/inbox/decide', 'POST', { b: { id: 'baton-f617142', choice: 'a', nonce: mintNonce() }, same: false }));
    expect(noBrowser!.status).toBe(403);
    expect((await r(ctx('/api/inbox/decide', 'POST', { b: { id: 'baton-f617142', choice: 'a', nonce: 'nope' } })))!.status).toBe(403);
    expect((await r(ctx('/api/inbox/decide', 'POST', { b: { id: 'baton-f617142', choice: 'zzz', nonce: mintNonce() } })))!.status).toBe(400);
    const ok = await r(ctx('/api/inbox/decide', 'POST', { b: { id: 'baton-f617142', choice: 'a', nonce: mintNonce() } }));
    expect(ok!.status).toBe(200);
    expect(readRecords(file).answers['baton-f617142']!.choice).toBe('a');
    expect((await r(ctx('/api/inbox/decide', 'POST', { b: { id: 'baton-f617142', choice: 'a', nonce: mintNonce() } })))!.status).toBe(409);
  });
  test('the list is for the owner only', async () => {
    const r = makeRoutes({ file, dir, owner: () => false, station: async () => null });
    expect((await r(ctx('/api/inbox', 'GET')))!.status).toBe(403);
  });
});

describe('promote dev', () => {
  const DEV = 'd'.repeat(40), MAIN = 'a'.repeat(40);
  const repo = 'viviv-io/starfield';
  const fakeGit = (o: { ff?: boolean; branch?: string; author?: string; push?: number; local?: string } = {}) => {
    const calls: string[][] = [];
    const run: Sh = async (cmd) => {
      calls.push(cmd); const c = cmd.join(' ');
      if (c.startsWith('git fetch')) return { code: 0, out: '' };
      if (c === 'git rev-parse origin/dev') return { code: 0, out: DEV };
      if (c === 'git rev-parse origin/main') return { code: 0, out: MAIN };
      if (c === 'git rev-parse main') return { code: 0, out: o.local ?? MAIN };
      if (c.startsWith('git rev-list --count')) return { code: 0, out: '2' };
      if (c.startsWith('git log --format=%H')) return { code: 0, out: `${'1'.repeat(40)}\tstarfield: the stamp\n${'2'.repeat(40)}\tozo: Dev variant` };
      if (c.startsWith('git log --format=%ae')) return { code: 0, out: `${o.author ?? NOREPLY}|${NOREPLY}|2026-12-08T05:00:00Z|2026-12-08T05:00:00Z` };
      if (c === 'git merge-base --is-ancestor origin/main origin/dev') return { code: o.ff === false ? 1 : 0, out: '' };
      if (c.startsWith('git merge-base --is-ancestor main')) return { code: 0, out: '' };
      if (c === 'git rev-parse --abbrev-ref HEAD') return { code: 0, out: o.branch ?? 'main' };
      if (c.startsWith('git merge --ff-only')) return { code: 0, out: '' };
      if (cmd[1] === UMBRA) return { code: o.push ?? 0, out: o.push ? 'umbra: blocked' : '' };
      if (c.startsWith('git reset')) return { code: 0, out: '' };
      return { code: 1, out: '' };
    };
    return { run, calls };
  };
  const has = () => require('node:fs').existsSync(require('node:path').join(PROMOTE_REPOS[repo]!, '.git'));

  test('a row per repo with dev ahead; none when level; blocked when main diverged', () => {
    const a = { repo, devTip: DEV, mainTip: MAIN, commits: [{ hash: '1', subject: 'one' }], total: 1, fastForward: true };
    expect(promoteItems([a, { ...a, repo: 'viviv-io/ozo', total: 0, commits: [] }, null]).map((i) => i.title)).toEqual(['Promote dev: starfield (1 commit)']);
    expect(promoteItems([{ ...a, fastForward: false }])[0]!.blocked).toContain('main has commits dev does not');
  });
  test('dry run checks everything and changes nothing', async () => {
    if (!has()) return;
    const { run, calls } = fakeGit();
    const r = await promoteDev(repo, DEV.slice(0, 9), run, true);
    expect(r).toMatchObject({ ok: true, dry: true });
    expect(r.message).toContain('aaaaaaaaa..ddddddddd (2 commits)');
    expect(calls.some((c) => c.includes('merge') && c.includes('--ff-only') || c[1] === UMBRA)).toBe(false);
  });
  test('the real press: ff-only merge then push through Umbra', async () => {
    if (!has()) return;
    const { run, calls } = fakeGit();
    expect((await promoteDev(repo, DEV, run)).ok).toBe(true);
    expect(calls.map((c) => c.join(' '))).toContain(`git merge --ff-only ${DEV}`);
    expect(calls.at(-1)).toEqual(['python3', UMBRA, 'git', 'push', 'origin', 'main']);
  });
  test('refusals: moved dev, diverged main, wrong branch, wrong author, push refused (main put back)', async () => {
    if (!has()) return;
    expect((await promoteDev(repo, 'eeeeeee', fakeGit().run)).message).toContain('dev moved');
    expect((await promoteDev(repo, DEV, fakeGit({ ff: false }).run)).message).toContain('cannot fast-forward');
    expect((await promoteDev(repo, DEV, fakeGit({ branch: 'dev' }).run)).message).toContain('not main');
    expect((await promoteDev(repo, DEV, fakeGit({ author: 'x@y' }).run)).message).toContain('viviv-io');
    const f = fakeGit({ push: 1 });
    expect((await promoteDev(repo, DEV, f.run)).message).toContain('main was put back');
    expect(f.calls.at(-1)).toEqual(['git', 'reset', '--keep', MAIN]);
    expect((await promoteDev('viviv-io/other', DEV, fakeGit().run)).ok).toBe(false);
  });
  test('devAhead lists dev commits after a fetch', async () => {
    if (!has()) return;
    const a = await devAhead(repo, fakeGit().run, Date.now(), true);
    expect(a).toMatchObject({ total: 2, fastForward: true, devTip: DEV });
    expect(a!.commits[1]!.subject).toBe('ozo: Dev variant');
  });
  test('the route: only from this Mac, with the confirm header and a nonce', async () => {
    const r = makeRoutes({ file, dir, owner: () => true, station: async () => null, run: fakeGit().run });
    const mk = (h: Record<string, string>, ip = '127.0.0.1', body: Record<string, unknown> = {}) => ({ req: new Request('http://127.0.0.1:5857/api/inbox/promote', { method: 'POST', headers: { Origin: 'http://127.0.0.1:5857', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ repo, hash: DEV, ...body }) }), url: new URL('http://127.0.0.1:5857/api/inbox/promote'), p: '/api/inbox/promote', q: new URLSearchParams(), m: 'POST', ip });
    expect((await r(mk({}, '100.64.0.2')))!.status).toBe(403);
    expect((await r(mk({})))!.status).toBe(403);
    expect((await r(mk({ 'X-Starfield-Confirm': '1' }, '127.0.0.1', { nonce: 'stale' })))!.status).toBe(403);
    if (!has()) return;
    const ok = await r(mk({ 'X-Starfield-Confirm': '1' }, '127.0.0.1', { nonce: mintNonce(), dry: true }));
    expect(ok!.status).toBe(200);
    expect(await ok!.json()).toMatchObject({ ok: true, dry: true });
  });
});
