import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vq from './index';
import { makeRoutes } from './routes';

const HEAD = 'when,session,idea,words,status,where\n';

describe('counting the queue', () => {
  test('counts heard and triage rows, quoted commas and newlines included', () => {
    const csv = HEAD
      + '2026-12-07,c,"Idea, with a comma",words,triage,\n'
      + '2026-12-07,c,"Two\nlines",w,heard,\n'
      + '2026-12-07,c,Plain,w,done,abc123\n'
      + '2026-12-07,c,Queued,"says ""hi""",queued,baton #1\n'
      + '2026-12-07,c,Spaced, w , Triage ,\n';
    expect(vq.countRows(csv)).toEqual({ data: 'ok', total: 5, heard: 1, triage: 2, left: 3 });
  });
  test('finds the status column by name, and says missing without one', () => {
    expect(vq.countRows('status,idea\nheard,a\ndone,b\n').left).toBe(1);
    expect(vq.countRows('a,b\n1,2\n').data).toBe('missing');
    expect(vq.countRows('').data).toBe('missing');
    expect(vq.countRows(HEAD)).toEqual({ data: 'ok', total: 0, heard: 0, triage: 0, left: 0 });
  });
  test('reads a file, or says missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vq-'));
    const f = join(dir, 'queue.csv');
    writeFileSync(f, HEAD + 'd,s,i,w,heard,\n');
    expect(vq.readCounts(f).left).toBe(1);
    expect(vq.readCounts(join(dir, 'nope.csv')).data).toBe('missing');
  });
  test('the line', () => {
    expect(vq.leftLine(0)).toBe('Nothing left for triage');
    expect(vq.leftLine(4)).toBe('4 left for triage');
  });
});

describe('launching (fake runner: nothing real opens)', () => {
  const folder = mkdtempSync(join(tmpdir(), 'vq-proj-'));
  mkdirSync(join(folder, 'Tools'));
  writeFileSync(join(folder, 'Tools', 'voice-queue.command'), '#!/bin/zsh\n');
  const runner = (codes: number[]) => {
    const calls: string[][] = [];
    return { calls, run: async (argv: readonly string[]) => { calls.push([...argv]); return codes.shift() ?? 1; } };
  };
  test('the desktop link names the folder and the prompt', () => {
    const u = new URL(vq.desktopLink('/a b/proj'));
    expect(u.protocol).toBe('claude:');
    expect(u.host + u.pathname).toBe('code/new');
    expect(u.searchParams.get('folder')).toBe('/a b/proj');
    expect(u.searchParams.get('q')).toBe('/voice-queue');
    expect(vq.desktopLink('/a b')).not.toContain('+');
  });
  test('the Claude app first', async () => {
    const { calls, run } = runner([0]);
    const r = await vq.launch({ run, folder });
    expect(r).toMatchObject({ started: true, via: 'desktop' });
    expect(calls).toEqual([['/usr/bin/open', vq.desktopLink(folder)]]);
  });
  test('Terminal when the app does not open the link', async () => {
    const { calls, run } = runner([1, 0]);
    const r = await vq.launch({ run, folder });
    expect(r).toMatchObject({ started: true, via: 'terminal' });
    expect(calls[1]).toEqual(['/usr/bin/open', '-a', 'Terminal', join(folder, 'Tools', 'voice-queue.command')]);
  });
  test('Terminal when asked, without trying the app', async () => {
    const { calls, run } = runner([0]);
    expect((await vq.launch({ run, folder, via: 'terminal' })).via).toBe('terminal');
    expect(calls.length).toBe(1);
  });
  test('says so when neither opens, or the script is missing', async () => {
    expect((await vq.launch({ run: runner([1, 1]).run, folder })).started).toBe(false);
    const empty = mkdtempSync(join(tmpdir(), 'vq-empty-'));
    const { calls, run } = runner([1]);
    expect((await vq.launch({ run, folder: empty })).started).toBe(false);
    expect(calls.length).toBe(1);
  });
  test('the project folder is the one ozo sits in, or the override', () => {
    expect(vq.projectFolder({}).endsWith(join('Tools', 'ozo'))).toBe(false);
    expect(vq.projectFolder({ OZO_VOICE_QUEUE_FOLDER: '/x' })).toBe('/x');
  });
});

describe('routes', () => {
  const ctx = (method: string, path: string, headers: Record<string, string> = {}, ip = '127.0.0.1', host = '127.0.0.1:47137', body?: unknown) => {
    const url = new URL(`http://${host}${path}`);
    const req = new Request(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { req, url, p: url.pathname, q: url.searchParams, m: method, ip };
  };
  const ok = { Origin: 'http://127.0.0.1:5847', 'X-Starfield-Confirm': '1', 'Content-Type': 'application/json' };
  const fake = () => {
    const calls: unknown[] = [];
    const launch = async (o?: unknown) => { calls.push(o); return { started: true, via: 'desktop' as const, message: 'ok' }; };
    return { calls, launch: launch as typeof vq.launch };
  };
  const dir = mkdtempSync(join(tmpdir(), 'vq-r-'));
  const path = join(dir, 'queue.csv');
  writeFileSync(path, HEAD + 'd,s,a,w,heard,\nd,s,b,w,triage,\nd,s,c,w,done,\n');

  test('other paths are not ours; GET counts for the owner only', async () => {
    const routes = makeRoutes({ owner: () => true, path });
    expect(await routes(ctx('GET', '/api/baton'))).toBeNull();
    const r = await routes(ctx('GET', '/api/voice-queue'));
    const j = await r!.json() as vq.Counts & { parcel: string };
    expect(j).toMatchObject({ data: 'ok', left: 2, heard: 1, triage: 1, total: 3 });
    expect(j.parcel).toBe(vq.PARCEL_URL);
    expect(JSON.stringify(j)).not.toContain('"a"');
    expect((await makeRoutes({ owner: () => false, path })(ctx('GET', '/api/voice-queue')))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/voice-queue', ok)))!.status).toBe(405);
  });
  test('start: the page on this Mac only, with the confirm header', async () => {
    const f = fake();
    const routes = makeRoutes({ owner: () => true, path, launch: f.launch });
    expect((await routes(ctx('POST', '/api/voice-queue/start', { ...ok, 'X-Starfield-Confirm': '' })))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/voice-queue/start', { 'X-Starfield-Confirm': '1' })))!.status).toBe(403);   // no Origin
    expect((await routes(ctx('POST', '/api/voice-queue/start', { ...ok, Origin: 'https://evil.example' })))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/voice-queue/start', { ...ok, 'Sec-Fetch-Site': 'cross-site' })))!.status).toBe(403);
    expect((await routes(ctx('POST', '/api/voice-queue/start', ok, '100.64.0.2')))!.status).toBe(403);           // tailnet peer
    expect((await routes(ctx('POST', '/api/voice-queue/start', ok, '127.0.0.1', 'mac.tail.ts.net')))!.status).toBe(403); // other Host
    expect((await routes(ctx('POST', '/api/voice-queue/start', ok, '')))!.status).toBe(403);
    expect((await routes(ctx('GET', '/api/voice-queue/start', ok)))!.status).toBe(405);
    expect((await routes(ctx('POST', '/api/voice-queue/nope', ok)))!.status).toBe(404);
    expect(f.calls.length).toBe(0);
    const r = await routes(ctx('POST', '/api/voice-queue/start', ok, '127.0.0.1', undefined, { via: 'terminal' }));
    expect(r!.status).toBe(200);
    expect(f.calls).toEqual([{ via: 'terminal' }]);
    await routes(ctx('POST', '/api/voice-queue/start', ok, '::1', '[::1]:47137', { via: 'rm -rf' }));
    expect(f.calls[1]).toEqual({ via: 'auto' });
  });
});
