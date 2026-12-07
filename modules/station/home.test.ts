import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Deps } from '../starfield-mcp/core';
import { assistant, assistantUrl, home, parsePages } from './home';

const FX = join(import.meta.dir, '../starfield-mcp/fixtures');
const fx = (f: string) => JSON.parse(readFileSync(join(FX, f), 'utf8'));
const paths = { health: join(FX, 'health.json'), waiting: join(FX, 'waiting.csv'), designs: join(FX, 'designs-pending.json'), deploys: join(FX, 'deploys') };
const deps = (up: number[]): Deps => ({
  paths, now: () => Date.parse('2026-12-06T19:30:00Z'),
  fetch: async (url) => {
    const u = new URL(url);
    if (!up.includes(Number(u.port))) throw new Error('refused');
    const body = u.pathname === '/api/attention' ? fx('attention.json') : u.pathname === '/api/sites' ? fx('sites.json') : {};
    return { status: 200, json: async () => body };
  },
  tcp: async (p) => up.includes(p),
  exec: async () => ({ code: 1, out: '' }),
});
const noAi = async () => ({ url: null, model: null, models: [], up: false, why: 'none' });

test('home: every part keeps its own live/missing, servers get tailnet addresses', async () => {
  const h = await home(deps([47137, 4377]), [{ port: 47137, tailnet: 'https://box.tail0.ts.net:47137/' }], noAi);
  expect(h.attention.data).toBe('live');
  expect(h.waiting.data).toBe('live');
  expect(h.designs.data).toBe('live');
  expect(h.sites.data).toBe('live');
  if (!('services' in h.servers)) throw new Error('no services');
  expect(h.servers.services.find((s) => s.port === 47137)!.tailnet).toBe('https://box.tail0.ts.net:47137/');
  expect(h.servers.services.find((s) => s.port === 5847)!.tailnet).toBeNull();
});

test('home: ozo down → attention missing (with why), never made up', async () => {
  const h = await home(deps([]), [], noAi);
  expect(h.attention.data).toBe('missing');
  expect((h.attention as { why: string }).why).toContain('47137');
  expect(h.designs.data).toBe('partial');
});

test('assistant host: never loopback; Nova on the same tailnet by default', () => {
  expect(assistantUrl({}, 'mac.tail0.ts.net')).toBe('https://nova.tail0.ts.net:11434');
  expect(assistantUrl({}, null)).toBeNull();
  expect(assistantUrl({ OLLAMA_HOST: 'http://127.0.0.1:11434' }, 'mac.tail0.ts.net')).toBe('https://nova.tail0.ts.net:11434');
  expect(assistantUrl({ OLLAMA_HOST: 'https://other.tail0.ts.net:11434/' }, null)).toBe('https://other.tail0.ts.net:11434');
});

test('assistant: picks a text model; down says why', async () => {
  const up = await assistant('https://nova.tail0.ts.net:11434', async () => ({ models: [{ name: 'qwen3-vl:8b' }, { name: 'qwen3:8b' }] }));
  expect([up.up, up.model]).toEqual([true, 'qwen3:8b']);
  const down = await assistant('https://nova.tail0.ts.net:11434', async () => { throw new Error('x'); });
  expect(down.up).toBe(false); expect(down.why).toContain('not answering');
  expect((await assistant(null)).why).toContain('OLLAMA_HOST');
});

test('ozo pages: address, title, group and line from routes.tsx; soon kept out of the way', () => {
  const src = "{ path: '/mixer', title: 'Mixer', glyph: 'mixer', group: 'Make', line: 'A song\\'s stems.', page: p() },\n  { path: '/hardware', title: 'Hardware', glyph: 'h', group: 'Bring back', soon: 'coming', line: 'Coming.', page: p() },";
  expect(parsePages(src)).toEqual([{ path: '/mixer', title: 'Mixer', group: 'Make', line: "A song's stems." }, { path: '/hardware', title: 'Hardware', group: 'Bring back', line: 'Coming.' }]);
});
