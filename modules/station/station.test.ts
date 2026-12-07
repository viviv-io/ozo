import { expect, test } from 'bun:test';
import { parseServe, stationLinks } from './index';
import { makeRoutes } from './routes';
import type { Ctx } from '../../server/http';

const SERVE = { TCP: { '1112': { HTTPS: true }, '3004': { HTTPS: true }, '5847': { HTTPS: true } }, Web: { 'box.tail0000.ts.net:3004': { Handlers: { '/': { Proxy: 'http://127.0.0.1:41337' } } }, 'box.tail0000.ts.net:1112': { Handlers: { '/': { Proxy: 'http://127.0.0.1:1112' } } } } };

test('serve status: tailnet port to local port', () => {
  expect(parseServe(SERVE)).toEqual([{ port: 1112, target: 1112 }, { port: 3004, target: 41337 }, { port: 5847, target: null }]);
  expect(parseServe(null)).toEqual([]);
});

test('links: named services first with both addresses, then unnamed served ports; tcp-only left out', () => {
  const l = stationLinks([{ id: 'docs', name: 'viviv-docs', group: 'docs', port: 1112 }, { id: 'ozo-dev', name: 'ozo dev page', port: 5847 }, { id: 'bus', name: 'Tool bus', port: 47140, tcp: true }, { id: 'ollama', name: 'Ollama', port: 11434 }], parseServe(SERVE), 'box.tail0000.ts.net');
  expect(l.map((x) => [x.name, x.local, x.tailnet])).toEqual([
    ['viviv-docs', 'http://127.0.0.1:1112/', 'https://box.tail0000.ts.net:1112/'],
    ['ozo dev page', 'http://127.0.0.1:5847/', 'https://box.tail0000.ts.net:5847/'],
    ['Ollama', 'http://127.0.0.1:11434/', null],
    ['Port 41337', 'http://127.0.0.1:41337/', 'https://box.tail0000.ts.net:3004/'],
  ]);
  expect(stationLinks([{ id: 'a', name: 'A', port: 1 }], [], null)[0]!.tailnet).toBeNull();
});

test('route: GET only, owner only', async () => {
  const c = (m = 'GET', p = '/api/station'): Ctx => { const url = new URL(`http://127.0.0.1:47137${p}`); return { req: new Request(url, { method: m }), url, p, q: url.searchParams, m, ip: '127.0.0.1' }; };
  const r = makeRoutes(() => ({ host: null, links: [] }), () => true);
  const res = await r(c());
  expect(res!.status).toBe(200); expect(await res!.json()).toEqual({ host: null, links: [], here: true });
  expect((await r(c('POST')))!.status).toBe(405);
  expect((await makeRoutes(() => ({ host: null, links: [] }), () => false)(c()))!.status).toBe(403);
  expect(await r(c('GET', '/api/other'))).toBeNull();
});
