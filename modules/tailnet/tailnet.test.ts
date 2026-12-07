// Tailnet access: owner-only routes answer this Mac, or its owner through tailscale serve; nobody else.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { setTailnetSelf } from 'maia-ui/tailnet';
import { routes as records } from '../records/routes';
import { routesFor as scriptsFor } from '../scripts/routes';
import { ownerHere, ownerWrite, routes } from './index';

const HOST = 'box.tail0000.ts.net';
const OWNER = 'owner@example.com';
const req = (url: string, h: Record<string, string> = {}, method = 'GET') => {
  const u = new URL(url);
  return { req: new Request(url, { method, headers: { host: u.host, ...h } }), url: u, p: u.pathname, q: u.searchParams, m: method };
};

beforeAll(() => setTailnetSelf({ host: HOST, login: OWNER }));
afterAll(() => setTailnetSelf(undefined));

describe('ownerHere', () => {
  test('loopback, or the owner through this Mac\'s tailnet name', () => {
    const c = (u: string, h?: Record<string, string>) => { const r = req(u, h); return ownerHere(r.req, r.url); };
    expect(c('http://127.0.0.1:47137/api/records')).toBe(true);
    expect(c(`https://${HOST}:5847/api/records`, { 'tailscale-user-login': OWNER })).toBe(true);
    expect(c(`https://${HOST}:5847/api/records`, { 'tailscale-user-login': 'friend@example.com' })).toBe(false);
    expect(c(`https://${HOST}:5847/api/records`, { 'x-forwarded-for': '100.64.0.9' })).toBe(false);
    expect(c('https://other.tail0000.ts.net:5847/api/records', { 'tailscale-user-login': OWNER })).toBe(false);
    expect(c('http://evil.example:47137/api/records')).toBe(false);
  });
  test('ownerWrite also needs a same-machine Origin and no cross-site fetch', () => {
    const c = (h: Record<string, string>) => { const r = req(`https://${HOST}:5847/api/capture`, { 'tailscale-user-login': OWNER, ...h }, 'POST'); return ownerWrite(r.req, r.url); };
    expect(c({ origin: `https://${HOST}:5847` })).toBe(true);
    expect(c({ origin: 'https://evil.example' })).toBe(false);
    expect(c({ origin: `https://${HOST}:5847`, 'sec-fetch-site': 'cross-site' })).toBe(false);
  });
});

describe('routes', () => {
  test('/api/tailnet gives the name', async () => {
    const res = await routes(req('http://127.0.0.1:47137/api/tailnet'));
    expect(await res!.json()).toEqual({ host: HOST });
  });
  test('records: the owner on the tailnet gets past the guard, another login does not', async () => {
    const other = await records(req(`https://${HOST}:5847/api/records`, { 'tailscale-user-login': 'friend@example.com' }));
    expect(other!.status).toBe(403);
    const owner = await records(req(`https://${HOST}:5847/api/records`, { 'tailscale-user-login': OWNER }));
    expect(owner!.status).not.toBe(403);
  });
  test('scripts runs: a cross-site page on the phone is refused', async () => {
    const run = scriptsFor(true);
    const res = await run(req(`https://${HOST}:5847/api/scripts/run`, { 'tailscale-user-login': OWNER, origin: 'https://evil.example', 'content-type': 'application/json' }, 'POST'));
    expect(res!.status).toBe(403);
  });
});
