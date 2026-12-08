import { beforeEach, describe, expect, test } from 'bun:test';
import { argsFor, BUNDLES, checkSource, REPOS, isLive, overview, parseStatus, quote, reset, start, tilde, view, type Run, type Source } from './index';
import { makeRoutes, ownerDeviceWrite } from './routes';
import { setTailnetSelf } from 'maia-ui/tailnet';

// home folders built in parts, so no account path sits in the source
const ROOT = ['', 'Users'].join('/'), H = `${ROOT}/x`;
const SRC: Source = { host: 'station', dir: '~/code/ozo', origin: 'git@example.com:owner', project: '~/music' };
const LIVE_STREAMS = JSON.stringify({ rows: [{ spec: { id: 'a', dest: 'twitch' }, status: { mode: 'live', state: 'recording' } }, { spec: { id: 'b', dest: 'file' }, status: null }], build: 'abc1234567' });
const statusText = (o: Partial<Record<string, string>> = {}) => Object.entries({
  running_dir: `${H}/old/ozo`, running_hash: '1111111111', loaded: '1', target_dir: `${H}/code/ozo`, target_hash: '2222222222', target_main: '2222222222',
  ready: `${H}/code/ozo 2222222222`, previous: '', streams: LIVE_STREAMS, ...o,
}).map(([k, v]) => `${k}=${v}`).join('\n');

describe('station source: the pure pieces', () => {
  test('settings are checked: an ssh host, folder paths, a git base; nothing that reads as an option', () => {
    expect(checkSource({ ...SRC }).source).toEqual(SRC);
    expect(checkSource({ ...SRC, project: undefined }).source?.project).toBeNull();
    expect(checkSource({ ...SRC, host: '-oProxyCommand=x' }).source).toBeNull();
    expect(checkSource({ ...SRC, dir: '~/a/../../etc' }).source).toBeNull();
    expect(checkSource({ ...SRC, dir: '~/a;rm -rf' }).source).toBeNull();
    expect(checkSource({ ...SRC, origin: '-u' }).source).toBeNull();
  });
  test('bundle mode needs this Mac\'s clone of every repo, and prepares from the bundle folder', () => {
    expect(checkSource({ ...SRC, origin: 'bundle' }).why).toContain('repos.ozo');
    const repos = Object.fromEntries(REPOS.map((r) => [r, `~/src/${r}`]));
    const b = checkSource({ ...SRC, origin: 'bundle', repos }).source!;
    expect(b.repos).toEqual(repos);
    expect(argsFor('prepare', b)).toEqual(['prepare', '~/code/ozo', BUNDLES]);
    expect(checkSource({ ...SRC, origin: 'bundle', repos: { ...repos, theory: '~/a/../b' } }).source).toBeNull();
  });
  test('arguments are single-quoted for the remote shell', () => {
    expect(quote("it's")).toBe(`'it'\\''s'`);
    expect(argsFor('prepare', SRC)).toEqual(['prepare', '~/code/ozo', 'git@example.com:owner']);
    expect(argsFor('switch', SRC)).toEqual(['switch', '~/code/ozo', '~/music']);
    expect(argsFor('switch', { ...SRC, project: null })).toEqual(['switch', '~/code/ozo']);
    expect(argsFor('restart', SRC)).toEqual(['restart']);
  });
  test('status lines parse, and the view says live, prepared, on main', () => {
    const s = parseStatus(statusText());
    expect(s.streams.map((r) => r.id)).toEqual(['a', 'b']);
    expect(s.build).toBe('abc1234567');
    const v = view(s);
    expect(v).toMatchObject({ onTarget: false, prepared: true, upToDate: true, live: ['a'], canBack: false });
    expect(view(parseStatus(statusText({ target_hash: '3333333333' }))).prepared).toBe(false);
    expect(view(parseStatus(statusText({ running_dir: `${H}/code/ozo`, previous: `${H}/old/ozo` })))).toMatchObject({ onTarget: true, canBack: true });
    expect(parseStatus('streams=').streams).toEqual([]);
  });
  test('only a stream sending to a platform counts as live', () => {
    expect(isLive({ id: 'a', dest: 'twitch', mode: 'live', state: 'recording' })).toBe(true);
    expect(isLive({ id: 'a', dest: 'twitch', mode: 'live', state: 'stopped' })).toBe(false);
    expect(isLive({ id: 'a', dest: 'file', mode: 'test', state: 'recording' })).toBe(false);
  });
  test('home folders show as ~', () => expect(tilde(`${ROOT}/someone/code/ozo`)).toBe('~/code/ozo'));
});

describe('station source: jobs', () => {
  beforeEach(reset);
  const fake = (out: string, calls: string[][]): Run => async (_h, args, onLine) => { calls.push(args); if (args[0] !== 'status') { onLine('step=build station'); return { code: 0, out: 'prepared=2222222222' }; } return { code: 0, out }; };

  test('switch refuses while a stream is live, unless the request says it saw that', async () => {
    const calls: string[][] = [];
    const d = { run: fake(statusText(), calls), source: () => ({ source: SRC, why: null }) };
    expect((await start('switch', {}, d)).why).toContain('live now: a');
    const r = await start('switch', { stopLive: true }, d);
    expect(r.why).toBeNull();
    expect(calls.at(-1)).toEqual(['switch', '~/code/ozo', '~/music']);
  });
  test('switch prepares an unprepared checkout first, in the same job', async () => {
    const calls: string[][] = [];
    const d = { run: fake(statusText({ ready: '' }), calls), source: () => ({ source: SRC, why: null }) };
    const sw = await start('switch', { stopLive: true }, d);
    expect(sw.why).toBeNull();
    await Bun.sleep(5);
    expect(calls.slice(1).map((c) => c[0])).toEqual(['prepare', 'switch']);
    expect(sw.job?.ok).toBe(true);
  });
  test('a failed prepare never switches', async () => {
    const calls: string[][] = [];
    const run: Run = async (_h, args) => { calls.push(args); return args[0] === 'status' ? { code: 0, out: statusText({ ready: '' }) } : { code: 1, out: 'error=dist/station did not build' }; };
    const sw = await start('switch', { stopLive: true }, { run, source: () => ({ source: SRC, why: null }) });
    await Bun.sleep(5);
    expect(calls.slice(1).map((c) => c[0])).toEqual(['prepare']);
    expect(sw.job).toMatchObject({ ok: false, error: 'dist/station did not build' });
  });
  test('bundle mode sends the bundles before prepare, and stops when sending fails', async () => {
    const repos = Object.fromEntries(REPOS.map((r) => [r, `~/src/${r}`]));
    const b = checkSource({ ...SRC, origin: 'bundle', repos }).source!;
    const order: string[] = [];
    const run: Run = async (_h, args) => { order.push(args[0]!); return args[0] === 'status' ? { code: 0, out: statusText({ ready: '' }) } : { code: 0, out: 'prepared=2' }; };
    const ok = await start('prepare', {}, { run, send: async () => { order.push('send'); return null; }, source: () => ({ source: b, why: null }) });
    await Bun.sleep(5);
    expect(order).toEqual(['send', 'prepare']);
    expect(ok.job?.ok).toBe(true);
    reset(); order.length = 0;
    const bad = await start('switch', { stopLive: true }, { run, send: async () => 'theory: no origin/main', source: () => ({ source: b, why: null }) });
    await Bun.sleep(5);
    expect(order).toEqual(['status']);
    expect(bad.job).toMatchObject({ ok: false, error: 'theory: no origin/main' });
  });
  test('prepare runs while the stream is live', async () => {
    const calls: string[][] = [];
    const d = { run: fake(statusText({ ready: '' }), calls), source: () => ({ source: SRC, why: null }) };
    const r = await start('prepare', {}, d);
    expect(r.why).toBeNull();
    await Bun.sleep(5);
    expect(r.job).toMatchObject({ ok: true, step: 'done', result: 'prepared=2222222222' });
  });
  test('one job at a time', async () => {
    let release = () => {};
    const run: Run = async (_h, args) => { if (args[0] === 'status') return { code: 0, out: statusText() }; await new Promise<void>((r) => { release = r; }); return { code: 0, out: 'restarted=1' }; };
    const d = { run, source: () => ({ source: SRC, why: null }) };
    expect((await start('prepare', {}, d)).why).toBeNull();
    expect((await start('restart', { stopLive: true }, d)).why).toBe('prepare is still running');
    release();
  });
  test('the overview says missing with why, and never shows the account name', async () => {
    expect((await overview({ source: () => ({ source: null, why: 'no file' }) })).why).toBe('no file');
    const o = await overview({ run: async () => ({ code: 0, out: statusText() }), source: () => ({ source: SRC, why: null }) }, true);
    expect(o.status?.runningDir).toBe('~/old/ozo');
    expect(JSON.stringify(o)).not.toContain(`${ROOT}/`);
    const down = await overview({ run: async () => ({ code: 255, out: '\nerror=connect timed out' }), source: () => ({ source: SRC, why: null }) }, true);
    expect(down).toMatchObject({ data: 'missing', why: 'station: connect timed out' });
  });
});

describe('station source: routes', () => {
  beforeEach(reset);
  const ctx = (p: string, m: string, headers: Record<string, string> = {}, ip = '127.0.0.1', host = '127.0.0.1:47137') => {
    const url = new URL(`http://${host}${p}`);
    return { p: url.pathname, m, req: new Request(url, { method: m, headers, body: m === 'POST' ? '{}' : undefined }), url, ip, q: url.searchParams } as never;
  };
  const r = makeRoutes({ owner: () => true, run: async () => ({ code: 0, out: statusText({ streams: '' }) }), source: () => ({ source: SRC, why: null }) });
  test('changes come only from the page on this Mac, with the confirm header', async () => {
    expect((await r(ctx('/api/station-source/restart', 'POST', { Origin: 'http://127.0.0.1:5847' })))!.status).toBe(403);
    expect((await r(ctx('/api/station-source/restart', 'POST', { 'X-Starfield-Confirm': '1' })))!.status).toBe(403);
    expect((await r(ctx('/api/station-source/restart', 'POST', { Origin: 'https://evil.example', 'X-Starfield-Confirm': '1' })))!.status).toBe(403);
    expect((await r(ctx('/api/station-source/restart', 'POST', { Origin: 'http://127.0.0.1:5847', 'X-Starfield-Confirm': '1' }, '100.64.1.2')))!.status).toBe(403);
    expect((await r(ctx('/api/station-source/nope', 'POST', { Origin: 'http://127.0.0.1:5847', 'X-Starfield-Confirm': '1' })))!.status).toBe(404);
    expect((await r(ctx('/api/station-source/restart', 'POST', { Origin: 'http://127.0.0.1:5847', 'X-Starfield-Confirm': '1' })))!.status).toBe(202);
  });
  test('the owner\'s own device on the tailnet, only when turned on, with this page and the header', async () => {
    const H = 'box.example-net.ts.net:5857';
    const dev = (h: Record<string, string>) => ctx('/api/station-source/restart', 'POST', { 'tailscale-user-login': 'owner@example.com', ...h }, '127.0.0.1', H);
    const ok = { Origin: `https://${H}`, 'X-Starfield-Confirm': '1' };
    const self = { host: 'box.example-net.ts.net', login: 'owner@example.com' };
    setTailnetSelf(self);
    try {
      const on = makeRoutes({ owner: () => true, device: (c) => ownerDeviceWrite(c, true), run: async () => ({ code: 0, out: statusText({ streams: '' }) }), source: () => ({ source: SRC, why: null }) });
      const off = makeRoutes({ owner: () => true, device: (c) => ownerDeviceWrite(c, false), run: async () => ({ code: 0, out: statusText({ streams: '' }) }), source: () => ({ source: SRC, why: null }) });
      expect((await off(dev(ok)))!.status).toBe(403);
      expect((await on(dev({ ...ok, 'tailscale-user-login': 'friend@example.com' })))!.status).toBe(403);
      expect((await on(dev({ Origin: 'https://evil.example', 'X-Starfield-Confirm': '1' })))!.status).toBe(403);
      expect((await on(dev({ Origin: `https://${H}` })))!.status).toBe(403);
      reset();
      expect((await on(dev(ok)))!.status).toBe(202);
    } finally { setTailnetSelf(undefined); }
  });
  test('reads are GET, owner only', async () => {
    expect((await makeRoutes({ owner: () => false })(ctx('/api/station-source', 'GET')))!.status).toBe(403);
    expect((await r(ctx('/api/station-source', 'GET')))!.status).toBe(200);
    expect(await r(ctx('/api/other', 'GET'))).toBeNull();
  });
});
