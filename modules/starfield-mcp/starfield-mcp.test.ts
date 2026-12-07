import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answer, attention, cloudflare, cloudflareVisits, designs, open, parseCsv, search, sites, status, TOOLS, waiting, type Deps } from './core';

const FX = join(import.meta.dir, 'fixtures');
const fx = (f: string) => JSON.parse(readFileSync(join(FX, f), 'utf8'));
const paths = { health: join(FX, 'health.json'), waiting: join(FX, 'waiting.csv'), designs: join(FX, 'designs-pending.json'), deploys: join(FX, 'deploys') };
const nowhere = { health: join(FX, 'nope.json'), waiting: join(FX, 'nope.csv'), designs: join(FX, 'nope.json'), deploys: join(FX, 'nope') };

/** A pretend Mac: `up` ports answer; /api/attention and /api/sites answer with the fixtures when 47137 is up. */
function deps(up: number[], o: Partial<Deps> = {}): Deps & { ran: string[][] } {
  const ran: string[][] = [];
  return {
    paths, ran, now: () => Date.parse('2026-12-06T19:30:00Z'),
    fetch: async (url) => {
      const u = new URL(url);
      if (!up.includes(Number(u.port))) throw new Error('refused');
      const body = u.pathname === '/api/attention' ? fx('attention.json') : u.pathname === '/api/sites' ? fx('sites.json') : {};
      return { status: 200, json: async () => body };
    },
    tcp: async (port) => up.includes(port),
    exec: async (argv) => { ran.push(argv); return { code: argv[0] === 'pgrep' ? 1 : 0, out: '' }; },
    ...o,
  };
}
const ALL = [47137, 5847, 4377];

test('csv: quotes, doubled quotes, commas', () => {
  expect(parseCsv('a,b\n1,"x, ""y"""\n')).toEqual([{ a: '1', b: 'x, "y"' }]);
});

test('status: asks every port in the health list, says which are down, live', async () => {
  const r = await status(deps([47137, 4377]));
  expect(r.data).toBe('live');
  if (!('services' in r)) throw new Error('no services');
  expect(r.services.map((s) => [s.port, s.up])).toEqual([[47137, true], [5847, false], [4377, true], [9000, false]]);
  expect(r.summary).toBe('2 of 4 up; down: ozo dev page (5847)'); // the optional tcp one is not called down
  expect(r.starfieldApp).toBe('not running');
});

test('status: missing health list is missing, not empty', async () => {
  const r = await status({ ...deps(ALL), paths: nowhere });
  expect(r.data).toBe('missing');
  expect('services' in r).toBe(false);
});

test('attention: live from the API, filtered and limited; missing when the server is down', async () => {
  const r = await attention(deps(ALL), { source: 'pass' });
  expect(r.data).toBe('live');
  if (!('items' in r)) throw new Error('no items');
  expect(r.items).toEqual([{ id: 'pass-lopol-look', source: 'pass', title: 'lopol', detail: 'lopol: the look', ageDays: 0.04, weight: 2, opens: 'design pass lopol-look' }]);
  expect((await attention(deps(ALL), { limit: 1 }) as { items: unknown[] }).items).toHaveLength(1);
  const down = await attention(deps([]));
  expect(down.data).toBe('missing');
  expect('items' in down).toBe(false);
  expect((down as { why: string }).why).toContain('47137');
});

test('waiting: open and waiting rows only, priority first, by group', async () => {
  const r = waiting(deps(ALL));
  expect(r.data).toBe('live');
  if (!('count' in r)) throw new Error('no count');
  expect(r.count).toBe(3);
  expect(r.items.map((i) => i.item)).toEqual(['Say yes to the studio build', 'Try the new lopol tapes, then say which', 'Listen to the fm demo']);
  expect(r.groups).toEqual({ Approve: 1, Try: 2 });
  expect((waiting(deps(ALL), { group: 'try', limit: 1 }) as { items: { item: string }[] }).items.map((i) => i.item)).toEqual(['Try the new lopol tapes, then say which']);
  expect(waiting({ ...deps(ALL), paths: nowhere }).data).toBe('missing');
});

test('designs: tailnet links, never the archive address; partial when the inbox is down', async () => {
  const r = await designs(deps(ALL));
  expect(r.data).toBe('live');
  expect(r.items.map((i) => [i.pass, i.tailnetUrl])).toEqual([['lopol-look', 'https://box.tail0.ts.net:4377/p/lopol-look/'], ['ozo-badge', 'https://box.tail0.ts.net:4377/p/ozo-badge/']]);
  expect(JSON.stringify(r)).not.toContain('archive');
  expect((await designs(deps(ALL), { project: 'ozo' })).items.map((i) => i.blocking)).toEqual(['site launch']);
  const down = await designs(deps([47137]));
  expect(down.data).toBe('partial');
  expect((down as { inboxUp: boolean }).inboxUp).toBe(false);
  expect((await designs({ ...deps(ALL), paths: nowhere })).data).toBe('missing');
});

test('sites: live from the API (no hashes); partial from status.json when the server is down; missing with neither', async () => {
  const r = await sites(deps(ALL));
  expect(r.data).toBe('live');
  if (!('sites' in r)) throw new Error('no sites');
  expect(r.sites[0]).toEqual({ id: 'ozo-fm', address: 'https://ozo-fm.pages.dev', live: { commit: '0198f27', at: '2026-12-06T18:46:05.687Z', url: 'https://8d3c667f.ozo-fm.pages.dev', approvedBy: 'the owner' }, smoke: { result: 'pass', at: '2026-12-06T18:47:00.000Z', note: 'plays' }, health: { state: 'up', code: 200, at: '2026-12-06T19:00:00.000Z' }, gate: { pin: 'on', owner: 'on', guestExpires: '2026-12-07' }, notDeployed: 2, deploys: 5 });
  expect(JSON.stringify(r)).not.toContain('distSha256');
  const p = await sites(deps([]));
  expect(p.data).toBe('partial');
  if (!('sites' in p)) throw new Error('no sites');
  expect(p.running).toEqual({ site: 'ozo-site', target: 'production', commit: 'abc1234', startedAt: '2026-12-06T18:40:00.000Z', step: 'approve', waitingForOwner: "waiting for the owner's yes" });
  expect(p.sites[0]!.health).toBeNull();
  expect((await sites({ ...deps([]), paths: nowhere })).data).toBe('missing');
});

test('search: every word must match, across sources; says which sources were missing', async () => {
  const r = await search(deps(ALL), { query: 'lopol' });
  expect(r.data).toBe('live');
  expect((r as { hits: { kind: string }[] }).hits.map((h) => h.kind)).toEqual(['attention/pass', 'waiting', 'design']);
  expect((await search(deps(ALL), { query: 'studio build' }) as { hits: { kind: string }[] }).hits.map((h) => h.kind)).toEqual(['attention/waiting', 'waiting']);
  const down = await search(deps([]), { query: 'ozo' });
  expect(down.data).toBe('partial');
  expect((down as { looked: Record<string, string> }).looked.attention).toStartWith('missing');
  expect((await search(deps(ALL), { query: ' ' })).data).toBe('missing');
});

test('open: only starfield:// with open -g, checked page names and pass ids', async () => {
  const d = deps(ALL);
  expect(await open(d, { page: 'sites' })).toMatchObject({ done: true, url: 'starfield://open?page=sites' });
  expect(await open(d, { pass: 'lopol-look' })).toMatchObject({ done: true, url: 'starfield://open?pass=lopol-look' });
  expect(d.ran).toEqual([['open', '-g', 'starfield://open?page=sites'], ['open', '-g', 'starfield://open?pass=lopol-look']]);
  expect((await open(d, { page: 'settings' })).done).toBe(false);
  expect((await open(d, { pass: '../x;rm' })).done).toBe(false);
  expect(d.ran).toHaveLength(2);
  const noApp = deps(ALL, { exec: async () => ({ code: 1, out: '' }) });
  expect(await open(noApp, { page: 'command' })).toMatchObject({ done: false });
});

test('mcp: initialize, tools/list, tools/call, notifications, unknown tool', async () => {
  const d = deps(ALL);
  const init = await answer(d, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) as { result: { serverInfo: { name: string }; protocolVersion: string } };
  expect(init.result.serverInfo.name).toBe('starfield');
  expect(init.result.protocolVersion).toBe('2025-06-18');
  expect(await answer(d, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  const list = await answer(d, { jsonrpc: '2.0', id: 2, method: 'tools/list' }) as { result: { tools: { name: string }[] } };
  expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
  const call = await answer(d, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'starfield_waiting', arguments: { limit: 1 } } }) as { result: { content: { text: string }[]; isError?: boolean } };
  expect(JSON.parse(call.result.content[0]!.text).data).toBe('live');
  expect(call.result.isError).toBeUndefined();
  const bad = await answer(d, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'starfield_deploy' } }) as { error: { code: number } };
  expect(bad.error.code).toBe(-32602);
  // No tool can deploy, archive, pick, touch DNS or secrets.
  expect(TOOLS.map((t) => t.name).join(' ')).not.toMatch(/deploy|archive|pick|dns|secret|pin/);
});

test('cloudflare: read only, missing when ozo is down or Cloudflare is not set up, live from /api/cloudflare', async () => {
  const withBody = (body: unknown): Deps => deps([47137], { fetch: async () => ({ status: 200, json: async () => body }) });
  expect((await cloudflare(deps([]))).data).toBe('missing');
  const ns = await cloudflare(withBody({ setup: { ready: false }, why: 'no API token in the Keychain yet' }));
  expect(ns).toMatchObject({ data: 'missing' });
  expect((ns as { why: string }).why).toContain('not set up');
  const live = await cloudflare(withBody({ data: 'live', at: '2026-12-07T10:00:00Z', setup: { ready: true }, projects: [
    { name: 'ozo-fm', pipeline: true, live: { shortId: 'aaaaaaaa', environment: 'production', commit: 'd982acf', live: true, id: 'full-id-not-shown' },
      deployments: [{ shortId: 'aaaaaaaa', environment: 'production', live: true }, { shortId: 'cccccccc', environment: 'preview', live: false }], domains: [{ name: 'fm.viviv.io', status: 'active' }] },
    { name: 'other', pipeline: false, live: null, deployments: [], domains: [] }] }));
  expect(live.data).toBe('live');
  const p = (live as unknown as { projects: { name: string; live: { id: string }; deployments: unknown[]; domains: unknown[] }[] }).projects;
  expect(p.map((x) => x.name)).toEqual(['ozo-fm', 'other']);
  expect(p[0]!.live.id).toBe('aaaaaaaa');
  expect(p[0]!.deployments).toHaveLength(2);
  expect(JSON.stringify(live)).not.toContain('full-id-not-shown');
  const one = await cloudflare(withBody({ data: 'live', setup: { ready: true }, projects: [{ name: 'a' }, { name: 'b' }] }), { project: 'b' });
  expect((one as { projects: { name: string }[] }).projects.map((x) => x.name)).toEqual(['b']);
  const t = TOOLS.find((x) => x.name === 'starfield_cloudflare')!;
  expect(t.annotations).toMatchObject({ readOnlyHint: true });
});

test('cloudflare visits: aggregates per site, the missing permission named, nothing else passed on', async () => {
  const body = { data: 'partial', ready: true, at: '2026-12-07T12:00:00Z', why: 'needs Account › Account Analytics › Read',
    needs: [{ key: 'account', scope: 'Account › Account Analytics › Read', unlocks: '…' }],
    sites: [{ host: 'ozo.viviv.io', project: 'ozo-site', webAnalytics: true, visits: null, pageViews: null, today: null, edge: { requests: 900, visits: 120 }, pages: [{ name: '/secret-path', value: 3 }], series: [{ t: 'x', value: 1 }] }],
    zones: [{ name: 'viviv.io', requests: 5000, cachedShare: 0.6, threats: 2, error: null, paths: [{ name: '/p', value: 1 }], hosts: [] }] };
  const d = deps([47137], { fetch: async (url: string) => ({ status: 200, json: async () => (String(url).includes('/analytics') ? body : {}) }) });
  const v = await cloudflareVisits(d) as Record<string, unknown>;
  expect(v).toMatchObject({ data: 'partial', needs: 'the token needs Account › Account Analytics › Read (the owner adds it in Cloudflare)' });
  expect(v.sites).toEqual([{ host: 'ozo.viviv.io', project: 'ozo-site', webAnalytics: true, visits7d: null, pageViews7d: null, visitsToday: null, edgeVisits: 120, edgeRequests: 900 }]);
  expect(v.zones).toEqual([{ name: 'viviv.io', requests7d: 5000, cachedShare: 0.6, threats7d: 2, error: null }]);
  expect(JSON.stringify(v)).not.toContain('/secret-path');
  expect((await cloudflareVisits(deps([]))).data).toBe('missing');
});
