import { describe, expect, test } from 'bun:test';
import { controlRoutes, listen, recentLines, sendLine } from './control';
import { parseCommand } from './commands';
import { Director } from './director';
import { parseGraph, type Graph } from './graph';
import { presetGraph } from './presets';

const ctx = (method: string, path: string, body?: unknown, origin?: string) => {
  const url = new URL(`http://127.0.0.1:47137${path}`);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (origin) headers.origin = origin;
  const req = new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { req, url, p: url.pathname, q: url.searchParams, m: method, ip: '127.0.0.1' } as unknown as Parameters<typeof controlRoutes>[0];
};

describe('folof control channel (server)', () => {
  test('a posted line reaches every listener and the recent list', async () => {
    const got: string[] = [];
    const off = listen((l) => got.push(l.line));
    const r = await controlRoutes(ctx('POST', '/api/folof/command', { line: 'palette rose', from: 'chat' }));
    off();
    expect(r?.status).toBe(200);
    expect(got).toEqual(['palette rose']);
    expect(recentLines().at(-1)?.from).toBe('chat');
  });
  test('refuses empty, long, control characters and non-loopback origins', async () => {
    expect((await controlRoutes(ctx('POST', '/api/folof/command', { line: '' })))?.status).toBe(400);
    expect((await controlRoutes(ctx('POST', '/api/folof/command', { line: 'x'.repeat(201) })))?.status).toBe(400);
    expect(sendLine('palette\nrose')).toBeNull();
    expect((await controlRoutes(ctx('POST', '/api/folof/command', { line: 'help' }, 'https://evil.example')))?.status).toBe(403);
    const ok = await controlRoutes(ctx('POST', '/api/folof/command', { line: 'help' }, 'http://127.0.0.1:5862'));
    expect(ok?.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5862');
  });
  test('the stream is server-sent events; other paths pass through', async () => {
    const r = await controlRoutes(ctx('GET', '/api/folof/stream'));
    expect(r?.headers.get('content-type')).toBe('text/event-stream');
    await r?.body?.cancel();
    expect(await controlRoutes(ctx('GET', '/api/other'))).toBeNull();
  });
});

describe('folof shell commands', () => {
  const params = new Set(Object.keys(presetGraph('voxel-shell')!.nodes.find((n) => n.kind === 'voxel')!.params));
  test('palette, shape, rave, preset, strength, fold, auto', () => {
    expect(parseCommand('palette rose', params).set.palette).toBe(2);
    expect(parseCommand('morph --shape spheres', params).set.shape).toBe(3);
    expect(parseCommand('sudo rave', params).rave).toBeGreaterThan(0);
    expect(parseCommand('preset voxel-chrome', params).preset).toBe('voxel-chrome');
    expect(parseCommand('strength 2', params).strength).toBe(1);
    expect(parseCommand('shell close', params).shell).toBe(false);
    expect(parseCommand('auto off', params).auto).toBe(false);
    expect(parseCommand('rm -rf /', params).ok).toBe(false);
  });
});

describe('director run()', () => {
  const g = (): Graph => parseGraph(JSON.stringify(presetGraph('voxel-shell')!))!;
  test('a typed line morphs the field, logs, and the window folds', () => {
    const d = new Director(7, 25), graph = g();
    const snaps: Record<string, number>[] = [];
    d.run('palette rose'); d.run('shell close');
    for (let t = 1; t < 3; t += 1 / 30) d.step(t, graph, (s) => snaps.push(s), false);
    expect(snaps.some((s) => Object.entries(s).some(([k, v]) => k.endsWith('.palette') && v === 2))).toBe(true);
    expect(d.lines.join('\n')).toContain('palette rose');
    expect(graph.nodes.find((n) => n.kind === 'window')!.params.open).toBeLessThan(0.05);
  });
  test('a rave ends itself; under Reduce Motion it is held', () => {
    const d = new Director(7, 25), graph = g();
    d.run('sudo rave 2');
    for (let t = 0; t < 4; t += 1 / 30) d.step(t, graph, () => {}, false);
    expect(d.lines.join('\n')).toContain('rave mode off');
    const r = new Director(7, 25); r.run('sudo rave');
    r.step(0, g(), () => {}, true);
    expect(r.lines.join('\n')).toContain('rave held');
  });
  test('preset and strength go to the host', () => {
    const d = new Director(); const asks: unknown[] = []; d.onAsk = (a) => asks.push(a);
    d.run('preset voxel-chrome'); d.step(0, g(), () => {}, false);
    expect(asks).toEqual([{ preset: 'voxel-chrome', strength: undefined }]);
  });
});

describe('runner morphs', () => {
  test('two commands in one frame both land, and list params snap', async () => {
    const { Director: D } = await import('./director');
    const d = new D(7, 25), graph = parseGraph(JSON.stringify(presetGraph('voxel-shell')!))!;
    // a stand-in for the runner's morph with the same rule: keep a running morph's targets
    let to = new Map<string, number>();
    const morphTo = (snap: Record<string, number>) => { const next = new Map(to); for (const [k, v] of Object.entries(snap)) next.set(k, v); to = next; };
    d.run('morph --shape hex'); d.run('palette rose');
    d.step(0, graph, morphTo, false);
    const field = graph.nodes.find((n) => n.kind === 'voxel')!.id;
    expect(to.get(`${field}.shape`)).toBe(1);
    expect(to.get(`${field}.palette`)).toBe(2);
  });
});
