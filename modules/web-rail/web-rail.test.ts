import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as r from './index';
import { makeRoutes } from './routes';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'web-rail-')), 'web-rail.json');

describe('web rail model', () => {
  test('docks into guessed groups, in the standard order', () => {
    let s = r.empty();
    s = r.dock(s, 'https://dash.cloudflare.com/x/pages', 'Pages');
    s = r.dock(s, 'http://127.0.0.1:1112/docs/parcels/starfield', 'starfield');
    s = r.dock(s, 'https://ozo.viviv.io/', 'ozo');
    s = r.dock(s, 'https://example.com/a');
    expect(r.grouped(s).map((g) => g.group)).toEqual(['Sites', 'Cloudflare', 'Docs', 'Other']);
    expect(r.itemFor(s, 'https://example.com/a')?.title).toBe('example.com');
  });
  test('docking the same page again updates it, never twice', () => {
    let s = r.dock(r.empty(), 'https://ozo.viviv.io/', 'ozo');
    s = r.dock(s, 'https://OZO.viviv.io', 'ozo home');
    expect(s.items).toHaveLength(1);
    expect(s.items[0]!.title).toBe('ozo home');
  });
  test('refuses non-web links', () => { expect(() => r.dock(r.empty(), 'javascript:alert(1)')).toThrow(); });
  test('step stays inside its group; move takes the target group', () => {
    let s = r.empty();
    s = r.dock(s, 'https://a.viviv.io', 'a', undefined, 'a');
    s = r.dock(s, 'https://b.viviv.io', 'b', undefined, 'b');
    s = r.dock(s, 'https://x.com', 'x', undefined, 'x');
    s = r.step(s, 'b', -1);
    expect(r.grouped(s)[0]!.items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(r.step(s, 'b', -1)).toEqual(s);
    expect(r.step(s, 'a', 1)).toEqual(s);
    s = r.move(s, 'x', 'a');
    expect(r.grouped(s)[0]!.items.map((i) => i.id)).toEqual(['b', 'x', 'a']);
    s = r.move(s, 'x', null, 'Docs');
    expect(r.grouped(s).find((g) => g.group === 'Docs')!.items.map((i) => i.id)).toEqual(['x']);
    s = r.reorderGroup(s, 'Sites', ['a', 'b']);
    expect(r.grouped(s)[0]!.items.map((i) => i.id)).toEqual(['a', 'b']);
  });
  test('folds', () => {
    const s = r.toggleFold(r.empty(), 'Docs');
    expect(s.folded).toEqual(['Docs']);
    expect(r.toggleFold(s, 'Docs').folded).toEqual([]);
  });
  test('reads what starfield writes (sorted keys, pretty) and drops bad rows', () => {
    const p = tmp();
    writeFileSync(p, JSON.stringify({ folded: ['Docs'], items: [{ group: 'Sites', id: 'm1', title: 'viviv', url: 'https://viviv.io/' }, { id: 'bad', url: 'file:///etc/passwd', title: 'x', group: 'Other' }], version: 1 }));
    const s = r.read(p);
    expect(s.items.map((i) => i.id)).toEqual(['m1']);
    expect(s.folded).toEqual(['Docs']);
    expect(r.parse('not json')).toBeNull();
    expect(r.read(p + '.missing')).toEqual(r.empty());
  });
  test('apply reads the file fresh, changes it and writes it back', () => {
    const p = tmp();
    r.apply({ op: 'dock', url: 'https://viviv.io/', title: 'viviv' }, p);
    // The Mac app docks something in between.
    const mac = r.read(p);
    r.write(r.dock(mac, 'https://dash.cloudflare.com/', 'cf'), p);
    const s = r.apply({ op: 'fold', group: 'Cloudflare' }, p);
    expect(s.items.map((i) => i.title)).toEqual(['viviv', 'cf']);
    expect(JSON.parse(readFileSync(p, 'utf8')).folded).toEqual(['Cloudflare']);
  });
});

describe('web rail routes', () => {
  const ctx = (m: string, init: RequestInit = {}) => {
    const url = new URL('http://127.0.0.1:47137/api/web-rail');
    return { req: new Request(url, { method: m, ...init }), url, p: url.pathname, q: url.searchParams, m };
  };
  test('owner only, POST needs the header', async () => {
    const p = tmp();
    const routes = makeRoutes({ path: p, owner: () => true });
    expect((await makeRoutes({ path: p, owner: () => false })(ctx('GET')))!.status).toBe(403);
    expect((await routes(ctx('POST', { body: JSON.stringify({ op: 'dock', url: 'https://viviv.io' }) })))!.status).toBe(403);
    const ok = await routes(ctx('POST', { headers: { 'X-Web-Rail': '1' }, body: JSON.stringify({ op: 'dock', url: 'https://viviv.io', title: 'viviv' }) }));
    expect(ok!.status).toBe(200);
    const got = await (await routes(ctx('GET')))!.json();
    expect(got.items[0].title).toBe('viviv');
    expect(String(got.path)).not.toContain('/Users/');
    expect((await routes(ctx('POST', { headers: { 'X-Web-Rail': '1' }, body: JSON.stringify({ op: 'dock', url: 'ftp://x' }) })))!.status).toBe(400);
    expect(await routes({ ...ctx('GET'), p: '/api/other' })).toBeNull();
  });
});
