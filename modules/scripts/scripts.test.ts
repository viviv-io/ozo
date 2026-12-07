// Scripts: the allow-list (only registry commands, never arguments), loopback-only and dev-only routes, the real
// registry being complete and safe, and no key or Keychain value in anything the page gets.
// Key-like strings are built from pieces so this file itself scans clean.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanEnv, load, pick, redact, resolve, unsafe, view, type Registry } from './index';
import { routesFor, type Spawn } from './routes';
import type { RunEvent } from './types';

const j = (...p: string[]) => p.join('');
const RAND = j('Q7f9xK2m', 'Lp4ZrT8v', 'Wb3NsY6d', 'Hc1GjE5u');
const STREAM_KEY = j('live', '_998877_', RAND);
const API_KEY = j('sk', '-ant-api03-', RAND);

const dir = mkdtempSync(join(tmpdir(), 'ozo-scripts-'));
writeFileSync(join(dir, 'tool.py'), '# a tool\n');
const reg: Registry = {
  python: '/usr/bin/python3',
  repos: { here: { root: dir, title: 'here' } },
  groups: [{ id: 'staging', title: 'Staging', line: 'x' }],
  scripts: [
    { id: 'tool', name: 'Tool', group: 'staging', what: 'Lists things.', usage: [{ cmd: 'python3 tool.py list', note: 'list', access: 'read' }, { cmd: 'python3 tool.py approve x', note: 'yours', access: 'owner' }],
      args: [], outputs: '', access: 'owner', needs_you: ['Keychain: ozo-twitch-stream-key'], repo: 'here', path: 'tool.py', runs_on: 'script', tools: [],
      run: [
        { id: 'list', label: 'List', argv: ['{python}', '{path}', 'list'], access: 'read', effects: 'none' },
        { id: 'approve', label: 'Approve', argv: ['{python}', '{path}', 'approve'], access: 'read', effects: 'none' },
        { id: 'make', label: 'Make', argv: ['{python}', '{path}', 'list'], access: 'make', effects: 'files' },
        { id: 'shell', label: 'Shell', argv: ['/bin/sh', '-c', 'rm -rf x'], access: 'read', effects: 'none' },
        { id: 'blank', label: 'Blank', argv: ['{python}', '{path}', '{file}'], access: 'read', effects: 'none' },
        { id: 'env', label: 'Env', argv: ['/usr/bin/env', 'printenv'], access: 'read', effects: 'none' },
      ] },
  ],
};
const regFile = join(dir, 'scripts.json');
writeFileSync(regFile, JSON.stringify(reg));

test('the allow-list: only read commands with no side effects, an allowed interpreter, no blanks, no changing words', () => {
  const r = Object.fromEntries(reg.scripts[0].run.map((x) => [x.id, unsafe(x)]));
  expect(r.list).toBeNull();
  expect(r.approve).toMatch(/changes things/);
  expect(r.make).toMatch(/read-only/);
  expect(r.shell).toMatch(/changes things|shell|interpreter/); // -c is refused
  expect(r.blank).toMatch(/blank/);
  expect(r.env).toMatch(/interpreter/);
});

test('pick refuses anything not in the registry, and refuses arguments', () => {
  expect(pick(reg, { script: 'tool', run: 'list' })).toMatchObject({ s: { id: 'tool' }, r: { id: 'list' } });
  expect(pick(reg, { script: 'tool', run: 'nope' })).toMatchObject({ status: 404 });
  expect(pick(reg, { script: 'rm', run: 'list' })).toMatchObject({ status: 404 });
  expect(pick(reg, { script: 'tool', run: 'approve' })).toMatchObject({ status: 403 });
  for (const extra of [{ args: ['x'] }, { argv: ['/bin/sh'] }, { cmd: 'ls' }, { cwd: '/' }, { env: { A: '1' } }])
    expect(pick(reg, { script: 'tool', run: 'list', ...extra })).toMatchObject({ status: 400, error: expect.stringMatching(/no arguments/) });
  expect(pick(reg, { script: ['tool'], run: 'list' })).toMatchObject({ status: 400 });
  expect(pick(reg, null)).toMatchObject({ status: 400 });
  expect(pick(reg, 'tool list')).toMatchObject({ status: 400 });
});

test('a run is the registry argv with only its own tokens filled, in the repo folder, with a clean environment', () => {
  const s = reg.scripts[0];
  expect(resolve(reg, s, s.run[0], '/x/bun')).toEqual({ argv: ['/usr/bin/python3', join(dir, 'tool.py'), 'list'], cwd: dir });
  const env = cleanEnv();
  expect(Object.keys(env).sort()).toEqual(['HOME', 'LANG', 'NO_COLOR', 'PATH', 'PYTHONDONTWRITEBYTECODE', 'PYTHONUNBUFFERED', 'TERM']);
  process.env.SOME_TOKEN = STREAM_KEY;
  expect(JSON.stringify(cleanEnv())).not.toContain(STREAM_KEY);
  delete process.env.SOME_TOKEN;
});

test('redact withholds keys and shortens home paths', () => {
  const n = { n: 0 };
  expect(redact(`key=${STREAM_KEY} ok`, n)).not.toContain(RAND);
  expect(redact(`"token": "${API_KEY}",`, n)).toContain('[withheld]');
  expect(redact(`Authorization: Bearer ${RAND}`, n)).toMatch(/withheld/);
  expect(redact('https://user:hunter22pass@example.com/x', n)).toMatch(/withheld/);
  expect(n.n).toBe(4);
  expect(redact(`${homedir()}/Library/x.json`)).toBe('~/Library/x.json');
  expect(redact('✓ 51 styles; Tools/scripts_registry.py check')).toBe('✓ 51 styles; Tools/scripts_registry.py check');
});

test('the view: copy lines from the repo folder, only safe runs, nothing secret', () => {
  const v = view({ ...reg, scripts: [{ ...reg.scripts[0], what: `old key ${API_KEY}` }] }, regFile);
  const s = v.scripts[0];
  expect(s.run.map((r) => r.id)).toEqual(['list']);
  expect(s.usage[0].copy).toBe(`cd ${dir.replace(homedir(), '~')} && python3 tool.py list`);
  expect(s.exists).toBe(true);
  expect(JSON.stringify(v)).not.toContain(RAND);
  expect(v.problems.join(' ')).toMatch(/run approve left out/);
});

const fakeSpawn = (lines: string[], code = 0): { spawn: Spawn; calls: { argv: string[]; cwd: string; env: Record<string, string> }[] } => {
  const calls: { argv: string[]; cwd: string; env: Record<string, string> }[] = [];
  const out = (t: string) => new ReadableStream<Uint8Array>({ start(c) { if (t) c.enqueue(new TextEncoder().encode(t)); c.close(); } });
  return { calls, spawn: (argv, o) => { calls.push({ argv, ...o }); return { stdout: out(lines.join('\n')), stderr: out(''), exited: Promise.resolve(code), kill() {} }; } };
};
const ctx = (p: string, { host = '127.0.0.1', m = 'GET', body, origin, type = 'application/json' }: { host?: string; m?: string; body?: unknown; origin?: string; type?: string } = {}) => {
  const url = new URL(`http://${host}:47137${p}`);
  const headers: Record<string, string> = { 'content-type': type };
  if (origin) headers.origin = origin;
  return { req: new Request(url, { method: m, headers, body: body === undefined ? undefined : JSON.stringify(body) }), url, p: url.pathname, q: url.searchParams, m };
};
const events = async (r: Response) => (await r.text()).trim().split('\n').map((l) => JSON.parse(l) as RunEvent);

test('routes: dev only, loopback only, same-machine origin, GET for the list, POST for runs', async () => {
  process.env.OZO_SCRIPTS_REGISTRY = regFile;
  try {
    const { spawn, calls } = fakeSpawn(['one', `secret ${STREAM_KEY}`], 0);
    const off = routesFor(false, spawn);
    expect(await off(ctx('/api/scripts'))).toBeNull();
    expect(await off(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'list' } }))).toBeNull();
    const on = routesFor(true, spawn);
    expect(await on(ctx('/api/other'))).toBeNull();
    expect((await on(ctx('/api/scripts', { host: '192.168.1.20' })))!.status).toBe(403);
    expect((await on(ctx('/api/scripts', { host: 'example.com' })))!.status).toBe(403);
    expect((await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'list' }, origin: 'https://evil.example' })))!.status).toBe(403);
    expect((await on(ctx('/api/scripts', { m: 'POST' })))!.status).toBe(405);
    expect((await on(ctx('/api/scripts/run')))!.status).toBe(405);
    expect((await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'list' }, type: 'text/plain' })))!.status).toBe(415);
    expect((await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'list', args: ['--all'] } })))!.status).toBe(400);
    expect((await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'approve' } })))!.status).toBe(403);
    expect((await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'nope', run: 'list' } })))!.status).toBe(404);
    expect(calls.length).toBe(0);
    const list = await on(ctx('/api/scripts'));
    expect(list!.status).toBe(200);
    const ok = await on(ctx('/api/scripts/run', { m: 'POST', body: { script: 'tool', run: 'list' }, origin: 'http://127.0.0.1:5847' }));
    expect(ok!.status).toBe(200);
    expect(ok!.headers.get('content-type')).toContain('ndjson');
    const ev = await events(ok!);
    expect(ev[0]).toEqual({ line: 'one' });
    expect(JSON.stringify(ev)).not.toContain(RAND);
    expect(ev.at(-1)).toMatchObject({ end: 0, withheld: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].argv).toEqual(['/usr/bin/python3', join(dir, 'tool.py'), 'list']);
    expect(calls[0].cwd).toBe(dir);
  } finally { delete process.env.OZO_SCRIPTS_REGISTRY; }
});

test('dev only: the server and the page load scripts only behind DEV / __OZO_DEV__', () => {
  const root = join(import.meta.dir, '..', '..');
  const server = readFileSync(join(root, 'server', 'index.ts'), 'utf8');
  expect(server).not.toMatch(/^import[^\n]*modules\/scripts/m);
  const lines = server.split('\n').filter((l) => l.includes('modules/scripts'));
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line).toMatch(/\bDEV \? await import\(/);
  const page = readFileSync(join(root, 'src', 'pages', 'command', 'Root.tsx'), 'utf8');
  expect(page).not.toMatch(/^import[^\n]*scripts/m);
  const pl = page.split('\n').filter((l) => /import\('\.\/scripts/.test(l));
  expect(pl.length).toBe(2);
  for (const line of pl) expect(line).toMatch(/__OZO_DEV__ \? lazy\(/);
});

// The project's real registry, when this checkout has one: every run command passes the allow-list, and nothing in what
// the page gets looks like a key or holds a home path.
const real = join(import.meta.dir, '..', '..', '..', 'scripts.json');
const R = load(real);
test.skipIf(!R)('the real registry: every run is safe, every path exists, and the view carries no secrets', () => {
  const r = R!;
  const ids = new Set<string>();
  for (const s of r.scripts) {
    expect(ids.has(s.id)).toBe(false); ids.add(s.id);
    for (const x of s.run) expect([s.id, x.id, unsafe(x)]).toEqual([s.id, x.id, null]);
  }
  const v = view(r, real);
  expect(v.problems).toEqual([]);
  const text = JSON.stringify(v);
  expect(text).not.toContain(homedir());
  expect(text).not.toContain('[withheld]');
  expect(text).not.toMatch(/find-generic-password[^"]*-w/);
  const runs = v.scripts.flatMap((s) => s.run.map((x) => `${s.id}/${x.id}`));
  expect(runs.length).toBeGreaterThan(20);
});
