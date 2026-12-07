// The shared studio (modules/ozo-studio): every page it leaves out has its module swapped at build time, the guard
// answers the owner's API on the page, and the offline cache never stores the gate.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LEFT_OUT } from './vite.studio';
import { swSource } from './sw';

const OZO = resolve(import.meta.dir, '../..');

test('every route left out of the shared build has its page module swapped for the note', () => {
  const src = readFileSync(resolve(OZO, 'src/routes.tsx'), 'utf8');
  const shared = JSON.parse(/SHARED_PATHS: readonly string\[\] = (\[[^\]]*\])/.exec(src)![1]!.replace(/'/g, '"')) as string[];
  const routes = [...src.matchAll(/\{ path: '([^']+)'[^\n]*?import\('([^']+)'\)/g)].map((m) => ({ path: m[1]!, mod: resolve(OZO, 'src', m[2]!) }));
  expect(routes.length).toBeGreaterThan(20);
  for (const r of routes) {
    if (r.path === '/fx') continue;           // the studio's own page
    if (shared.includes(r.path)) expect(LEFT_OUT).not.toContain(r.mod);
    else expect(LEFT_OUT, r.path).toContain(r.mod);
  }
  expect(LEFT_OUT).toContain(resolve(OZO, 'src/pages/Home'));
});

test('the guard answers /api/ on the page and lets everything else through', async () => {
  const seen: string[] = [];
  const G = globalThis as unknown as { fetch: typeof fetch; location: { href: string; origin: string } };
  const realFetch = G.fetch;
  G.location = { href: 'https://studio.example/', origin: 'https://studio.example' };
  G.fetch = (async (u: string) => { seen.push(String(u)); return new Response('ok'); }) as typeof fetch;
  try {
    await import('./guard');
    const r = await fetch('/api/sounds?sources=pool');
    expect(r.status).toBe(503);
    expect((await r.json()).sounds).toEqual([]);
    expect((await fetch('/api/baton')).status).toBe(503);   // fetef's job list reads it; the page answers it, never the network
    await fetch('/assets/x.js');
    expect(seen).toEqual(['/assets/x.js']);
  } finally { G.fetch = realFetch; }
});

test('the service worker never stores the gate and skips /__gate and /api', () => {
  const sw = swSource('abc', ['/', '/assets/a.js']);
  expect(sw).toContain("!r.headers.has('X-Gate')");
  expect(sw).toContain("r.status === 200");
  expect(sw).toContain("startsWith('/__gate')");
  expect(sw).toContain("startsWith('/api/')");
  expect(sw).toContain("'ozo-studio-abc'");
});
