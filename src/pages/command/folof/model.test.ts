import { describe, expect, test } from 'bun:test';
import { PRESETS } from '../../../../modules/folof/presets';
import { asLines, classifyRecent, formatLine, lastPreset, lineProblem, mergeLog, parseEvent, presetCards, probe, QUICK, sendLine, serverBase, type ControlLine } from './model';

const L = (id: number, line: string, from = 'chat'): ControlLine => ({ id, at: Date.UTC(2026, 11, 7, 12, 0, id), line, from });

/** A fake fetch that records what it was asked and answers with one canned response. */
function fake(status: number, body: unknown, contentType = 'application/json') {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': contentType } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('folof dashboard: presets', () => {
  test('every folof preset is a card, voxel family first, each id once', () => {
    const cards = presetCards();
    const ids = cards.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PRESETS) expect(ids).toContain(p.id);
    expect(ids.slice(0, 4)).toEqual(['voxel-chrome', 'voxel-shell', 'voxel-ecto-bloom', 'voxel-overlay']);
    expect(cards.find((c) => c.id === 'voxel-shell')!.shell).toBe(true);
  });
  test('families in order, a preset with a director is a shell look', () => {
    const cards = presetCards([{ id: 'retro-x', name: 'R', line: '' }, { id: 'prism-breathe', name: 'Prism', line: 'y', loved: true }, { id: 'voxel-shell', name: 'Hacker shell', line: 'x', director: 7 }, { id: 'voxel-shell', name: 'dup', line: '' }]);
    expect(cards.map((c) => c.family)).toEqual(['voxel', 'core', 'retro']);
    expect(cards[0]).toMatchObject({ id: 'voxel-shell', name: 'dup', shell: false });
    expect(cards[1]).toMatchObject({ family: 'core', loved: true });
  });
});

describe('folof dashboard: quick buttons', () => {
  test('send the lines folof understands', () => {
    const lines = QUICK.flatMap((g) => g.items.map((q) => q.line));
    for (const l of ['palette violet', 'palette ecto', 'palette rose', 'palette steel', 'morph --shape hex', 'finish holo', 'sudo rave', 'exit', 'shell open', 'shell close']) expect(lines).toContain(l);
    for (const l of lines) expect(lineProblem(l)).toBe(null);
  });
});

describe('folof dashboard: lines and the server', () => {
  test('a line is one line of up to 200 characters', () => {
    expect(lineProblem('  ')).not.toBe(null);
    expect(lineProblem('x'.repeat(201))).toContain('200');
    expect(lineProblem('palette rose\nexit')).not.toBe(null);
    expect(lineProblem('sudo rave 12')).toBe(null);
  });
  test('server= takes loopback origins only', () => {
    expect(serverBase('')).toBe('');
    expect(serverBase('server=http://127.0.0.1:47199/')).toBe('http://127.0.0.1:47199');
    expect(serverBase('server=http://localhost:5900')).toBe('http://localhost:5900');
    expect(serverBase('server=https://evil.example')).toBe('');
    expect(serverBase('server=http://127.0.0.1.evil.example:80')).toBe('');
  });
  test('the route is live, missing, or ozo is down', () => {
    expect(classifyRecent(200, 'application/json', { lines: [] })).toBe('live');
    expect(classifyRecent(404, 'application/json', { error: 'no route' })).toBe('missing');
    expect(classifyRecent(200, 'text/html', null)).toBe('missing'); // the page itself, not the route
    expect(classifyRecent(502, 'text/plain', null)).toBe('down');
    expect(classifyRecent(null, null, null)).toBe('down');
  });
  test('probe reads recent lines', async () => {
    const { f, calls } = fake(200, { lines: [L(1, 'palette rose'), { nope: 1 }] });
    const r = await probe('http://127.0.0.1:47199', f);
    expect(r.reach).toBe('live');
    expect(r.lines.map((l) => l.line)).toEqual(['palette rose']);
    expect(calls[0]!.url).toBe('http://127.0.0.1:47199/api/folof/recent');
    expect(calls[0]!.init?.method ?? 'GET').toBe('GET');
  });
  test('probe: not there yet', async () => {
    expect((await probe('', fake(404, { error: 'not found' }).f)).reach).toBe('missing');
    expect((await probe('', (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch)).reach).toBe('down');
  });
  test('send posts {line, from: starfield}', async () => {
    const { f, calls } = fake(200, { ok: true, listening: 2, sent: L(7, 'sudo rave 12', 'starfield') });
    const r = await sendLine('', '  sudo rave 12 ', f);
    expect(r).toMatchObject({ ok: true, listening: 2 });
    expect(r.sent?.id).toBe(7);
    expect(calls[0]!.url).toBe('/api/folof/command');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ line: 'sudo rave 12', from: 'starfield' });
  });
  test('send refuses a bad line without asking the server, and reports a refusal', async () => {
    const { f, calls } = fake(200, { ok: true });
    expect((await sendLine('', '', f)).ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await sendLine('', 'help', fake(400, { error: 'line: up to 200 characters of folof shell' }).f)).toMatchObject({ ok: false, error: 'line: up to 200 characters of folof shell' });
    expect((await sendLine('', 'help', fake(404, 'Not found', 'text/plain').f)).error).toContain('No folof route');
  });
});

describe('folof dashboard: the log', () => {
  test('SSE payloads', () => {
    expect(parseEvent(JSON.stringify(L(3, 'exit')))?.line).toBe('exit');
    expect(parseEvent(': beat')).toBe(null);
    expect(parseEvent('{"id":"x"}')).toBe(null);
    expect(asLines('nope')).toEqual([]);
  });
  test('merge keeps each id once, in order, and the last max', () => {
    const a = mergeLog([L(2, 'b')], [L(1, 'a'), L(2, 'b'), L(3, 'c')]);
    expect(a.map((l) => l.id)).toEqual([1, 2, 3]);
    expect(mergeLog(a, [L(4, 'd')], 2).map((l) => l.id)).toEqual([3, 4]);
  });
  test('the picked preset is the last preset line', () => {
    expect(lastPreset([L(1, 'preset voxel-chrome'), L(2, 'palette rose'), L(3, 'preset   voxel-shell'), L(4, 'exit')])).toBe('voxel-shell');
    expect(lastPreset([L(1, 'help')])).toBe(null);
  });
  test('a row has time, who and the line', () => {
    expect(formatLine(L(5, 'sudo rave', 'starfield'))).toMatch(/^\d\d:\d\d:\d\d  starfield  sudo rave$/);
  });
});
