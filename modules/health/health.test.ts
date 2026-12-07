// Health: loopback and GET only, timeouts that report down instead of hanging, and no secret values anywhere.
import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { health, loginItem, ping, repo, waiting, backup, type Runner } from './index';
import { routes } from './routes';
import type { records } from '../records/index';

const ctx = (m: string, host: string, p = '/api/health/all') => ({ req: new Request(`http://${host}${p}`), url: new URL(`http://${host}${p}`), p, q: new URLSearchParams(), m });

test('the route is GET only and loopback only', async () => {
  expect((await routes(ctx('POST', '127.0.0.1:5847')))!.status).toBe(405);
  expect((await routes(ctx('GET', '192.0.2.1:5847')))!.status).toBe(403);
  expect((await routes(ctx('GET', 'evil.example:47137')))!.status).toBe(403);
  expect(await routes(ctx('GET', '127.0.0.1:5847', '/api/other'))).toBeNull();
});

test('a service that never answers is down within the timeout', async () => {
  const hang = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Promise<Response>(() => {}) });
  try {
    const t0 = performance.now();
    const s = await ping({ id: 'x', name: 'x', port: hang.port!, path: '/' }, fetch, 200);
    expect(s.up).toBe(false);
    expect(s.note).toContain('no answer');
    expect(performance.now() - t0).toBeLessThan(1500);
  } finally { hang.stop(true); }
});

test('any HTTP answer is up, with a latency', async () => {
  const srv = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('no', { status: 404 }) });
  try {
    const s = await ping({ id: 'y', name: 'y', port: srv.port!, path: '/' });
    expect(s).toMatchObject({ up: true, status: 404, how: 'http' });
    expect(typeof s.ms).toBe('number');
  } finally { srv.stop(true); }
});

test('only state, pid and last exit come out of launchctl', async () => {
  const runner: Runner = async () => ({ code: 0, out: 'gui/501/local.x = {\n\tstate = running\n\tprogram = /secret/path\n\tpid = 42\n\tlast exit code = (never exited)\n\tenvironment = {\n\t\tTOKEN => abc\n\t}\n}\n' });
  const l = await loginItem('local.x', 'x', runner, 501);
  expect(l).toEqual({ label: 'local.x', name: 'x', loaded: true, state: 'running', pid: 42, lastExit: '(never exited)' });
  expect(JSON.stringify(l)).not.toContain('abc');
  expect((await loginItem('bad label; rm', 'x', runner)).state).toBe('bad label');
});

test('a repo reports counts, never file names', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'health-repo-'));
  await Bun.spawn(['mkdir', '-p', join(dir, '.git')]).exited;
  const runner: Runner = async (argv) => {
    if (argv.includes('rev-parse')) return { code: 0, out: 'main\n' };
    if (argv.includes('status')) return { code: 0, out: ' M secret-file.txt\n?? other.txt\n' };
    if (argv.includes('rev-list')) return { code: 0, out: '1\t3\n' };
    return { code: 0, out: 'abc123\t1796560000\tA subject\n' };
  };
  const r = await repo('t', dir, 'personal', runner);
  expect(r).toMatchObject({ ok: true, branch: 'main', dirty: 2, behind: 1, ahead: 3 });
  expect(JSON.stringify(r)).not.toContain('secret-file');
});

test('waiting and backup read counts and ages only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'health-misc-'));
  writeFileSync(join(dir, 'w.csv'), 'priority,item,status\n1,a,waiting\n2,b,done\n3,c,"waiting, maybe"\n');
  expect(waiting({ file: join(dir, 'w.csv') })).toMatchObject({ ok: true, count: 2 });
  writeFileSync(join(dir, 'b.enc'), 'x');
  const b = backup({ dir, warnDays: 7 })!;
  expect(b.ok).toBe(true);
  expect(backup({ dir, warnDays: 7 }, Date.now() + 9 * 864e5)!.ok).toBe(false);
});

test('the whole answer carries no secret values, and Keychain shows presence only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'health-all-'));
  const cfg = join(dir, 'health.json');
  writeFileSync(cfg, JSON.stringify({ services: [{ id: 'a', name: 'a', port: 1, path: '/' }], loginItems: [{ label: 'local.x', name: 'x' }] }));
  const fakeRecords = (() => ({ dir: '~', problems: [], keychain: true, records: [{ id: 'r', title: 'r', kind: '', updated: '', status: '', facts: [], notes: '', warnings: [], file: 'r.json', secrets: [{ what: 'Stream key', service: 'viviv.stream', present: true }, { what: 'Gone', service: 'viviv.gone', present: false }] }] })) as unknown as typeof records;
  const runner: Runner = async () => ({ code: 0, out: '\tstate = running\n\tpid = 7\n\tPASSWORD = hunter2\n' });
  const down = (async () => { throw new Error('refused'); }) as unknown as typeof fetch;
  const h = await health(cfg, { fetcher: down, runner, records: fakeRecords, pingMs: 100 });
  expect(h.keychain).toEqual([{ what: 'Stream key', service: 'viviv.stream', present: true }, { what: 'Gone', service: 'viviv.gone', present: false }]);
  expect(h.problems).toContain('a is down (port 1)');
  expect(h.problems).toContain('Keychain item viviv.gone is missing');
  expect(JSON.stringify(h)).not.toContain('hunter2');
  expect(h.ok).toBe(false);
});
