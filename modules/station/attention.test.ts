import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attention, listSource, parseCsv, passSource, stagingSource, waitingSource } from './attention';
import { makeRoutes } from './routes';
import type { Ctx } from '../../server/http';

const dir = mkdtempSync(join(tmpdir(), 'attn-'));
const now = Date.parse('2026-12-06T12:00:00Z');

test('csv: quotes, doubled quotes and commas inside', () => {
  expect(parseCsv('a,b\n1,"x, ""y"""\n')).toEqual([{ a: '1', b: 'x, "y"' }]);
});

test('waiting: only waiting or open rows, priority 1 weighs most', () => {
  const f = join(dir, 'w.csv');
  writeFileSync(f, 'priority,group,item,why,from,status\n1,Decide,Pick a logo,why,x,waiting\n3,Try,Try it,why,x,open\n2,Try,Old,why,x,answered 6 Dec\n');
  const it = waitingSource(f)(now);
  expect(it.map((i) => [i.title, i.weight])).toEqual([['Pick a logo', 4], ['Try it', 2]]);
  expect(it[0]!.open).toEqual({ kind: 'page', port: 1112, path: '/docs/parcels/waiting-on-you' });
});

test('passes: read from the shared designs-pending list, blocking weighs more', () => {
  const f = join(dir, 'pending.json');
  writeFileSync(f, JSON.stringify({ version: 1, count: 2, items: [{ pass: 'a', title: 'Pass a: more', ageDays: 2, blocking: 'the site' }, { pass: 'b', title: 'Pass b', since: '2026-12-05T12:00:00Z', blocking: null }] }));
  expect(passSource(f)(now).map((i) => [i.title, i.weight, Math.round(i.ageDays), i.open])).toEqual([['Pass a', 3, 2, { kind: 'pass', pass: 'a' }], ['Pass b', 2, 1, { kind: 'pass', pass: 'b' }]]);
  expect(passSource(join(dir, 'none.json'))(now)).toEqual([]);
});

test('staging: one item for all waiting sounds', () => {
  const f = join(dir, 'c.csv');
  writeFileSync(f, 'id,status,added\nstg-1,waiting,2026-12-01\nstg-2,waiting,2026-12-05\nstg-3,approved,2026-11-01\n');
  const [i] = stagingSource(f)(now);
  expect(i!.title).toBe('2 sounds waiting for your yes or no');
  expect(i!.ageDays).toBeCloseTo(5.5, 1);
});

test('extra lists: unseen experimental items, JSONL or JSON', () => {
  const f = join(dir, 'x.jsonl');
  writeFileSync(f, '{"id":"s1","name":"Prism shader","where":"#/playground","added_at":"2026-12-06T10:00:00Z","seen":false}\n{"id":"s2","name":"Old","where":"/","seen":true}\n');
  expect(listSource(f)(now).map((i) => [i.title, i.open])).toEqual([['New: Prism shader', { kind: 'page', port: 5847, path: '/#/playground' }]]);
  expect(listSource(join(dir, 'missing.json'))(now)).toEqual([]);
});

test('attention: ranked, counted, a failing source is skipped', () => {
  const a = attention([() => [{ id: 'x', source: 's', title: 'low', ageDays: 0, weight: 1, open: { kind: 'pass', pass: 'x' } }, { id: 'y', source: 's', title: 'high', ageDays: 30, weight: 3, open: { kind: 'pass', pass: 'y' } }], () => { throw new Error('no'); }], now);
  expect(a.count).toBe(2); expect(a.items[0]!.title).toBe('high'); expect(a.bySource).toEqual({ s: 2 });
});

test('route: GET /api/attention, owner only', async () => {
  const c = (m = 'GET'): Ctx => { const url = new URL('http://127.0.0.1:47137/api/attention'); return { req: new Request(url, { method: m }), url, p: '/api/attention', q: url.searchParams, m, ip: '127.0.0.1' }; };
  const r = makeRoutes(() => ({ host: null, links: [] }), () => true, () => ({ count: 0, items: [] }));
  expect(await (await r(c()))!.json()).toEqual({ count: 0, items: [] });
  expect((await r(c('POST')))!.status).toBe(405);
  expect((await makeRoutes(() => ({ host: null, links: [] }), () => false)(c()))!.status).toBe(403);
});
