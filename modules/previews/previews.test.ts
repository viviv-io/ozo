import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _forget, list, parse, start, stop } from './index';

const file = (body: unknown) => { const p = join(mkdtempSync(join(tmpdir(), 'prev-')), 'previews.json'); writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body)); return p; };
const ENTRY = { id: 'demo-site', dir: tmpdir(), cmd: ['bun', 'run', 'dev'], port: 4321 };
const lk = (port: number) => ({ local: `http://127.0.0.1:${port}/`, tailnet: `http://box.example.ts.net:${port}/` });
afterEach(_forget);

describe('parse', () => {
  test('keeps well formed entries and drops a shell string, a bad id or a low port', () => {
    const e = parse(JSON.stringify({ previews: [ENTRY, { ...ENTRY, id: 'a b' }, { ...ENTRY, id: 'x', cmd: 'bun run dev' }, { ...ENTRY, id: 'y', port: 80 }, { ...ENTRY, id: 'z', cmd: [] }] }));
    expect(e.map((x) => x.id)).toEqual(['demo-site']);
    expect(e[0]!.title).toBe('demo-site');
  });
  test('nothing for bad JSON or a missing list', () => { expect(parse('nope')).toEqual([]); expect(parse('{}')).toEqual([]); });
});

describe('list', () => {
  test('addresses, running state and not-set-up sites; the probe is the fake', async () => {
    const path = file({ previews: [ENTRY] });
    const items = await list({ path, probe: async () => true, links: lk, sites: ['demo-site', 'other-site'] });
    expect(items[0]).toMatchObject({ id: 'demo-site', running: true, configured: true, local: 'http://127.0.0.1:4321/', tailnet: 'http://box.example.ts.net:4321/' });
    expect(items[1]).toMatchObject({ id: 'other-site', configured: false, running: false, port: null, local: null });
  });
});

describe('start and stop', () => {
  test('start runs only the configured argv in its folder, and stop kills only what it started', async () => {
    const path = file({ previews: [ENTRY] });
    const calls: { cmd: string[]; cwd: string }[] = []; let killed = 0;
    const spawn = (cmd: string[], cwd: string) => { calls.push({ cmd, cwd }); return { kill() { killed++; } }; };
    expect((await start('demo-site', { path, probe: async () => false, spawn })).done).toBe(true);
    expect(calls).toEqual([{ cmd: ['bun', 'run', 'dev'], cwd: tmpdir() }]);
    expect(stop('demo-site').done).toBe(true); expect(killed).toBe(1);
    expect(stop('demo-site').done).toBe(false);
  });
  test('an unknown site and an already running one start nothing', async () => {
    const path = file({ previews: [ENTRY] });
    let n = 0; const spawn = () => { n++; return { kill() {} }; };
    expect((await start('nope', { path, spawn })).done).toBe(false);
    expect((await start('demo-site', { path, probe: async () => true, spawn })).message).toContain('already answering');
    expect(n).toBe(0);
  });
});

describe('tcpProbe', () => {
  test('true for a port something listens on, false once it stops', async () => {
    const { tcpProbe } = await import('./index');
    const srv = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {}, open() {} } });
    expect(await tcpProbe(srv.port)).toBe(true);
    const p = srv.port; srv.stop(true);
    expect(await tcpProbe(p)).toBe(false);
  });
});
