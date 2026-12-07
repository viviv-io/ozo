// starfield mounts the Command center module on its own (command.html → main.ts → StationApp → Root).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const G = globalThis as Record<string, unknown>;
G.__OZO_DEV__ = true; G.__OZO_STATION__ = false; G.__OZO_FLAVOUR__ = 'full'; G.__OZO_NET__ = true; G.__OZO_AI__ = true;
// No page in bun test: ozo's audio bus and the router need these two.
G.Audio ??= class { addEventListener() {} removeEventListener() {} play() { return Promise.resolve(); } pause() {} };
G.location ??= { hash: '#/command/promo', href: 'http://127.0.0.1:5847/command.html#/command/promo', hostname: '127.0.0.1' };
const APP = join(import.meta.dir, '../..');

test('command.html is its own entry, dark before any script runs', () => {
  const html = readFileSync(join(APP, 'command.html'), 'utf8');
  expect(html).toContain('<script type="module" src="/src/command-station/main.ts">');
  expect(html).toContain('<title>starfield</title>');
  expect(html).toContain('name="color-scheme" content="dark"');
  expect(html).toMatch(/html[^>]*background:#05050a/);
  expect(html).toContain('href="/src/command-station/viviv-mark.svg"');
});

test('the entry mounts the same Command center module ozo shows (no copy)', () => {
  const app = readFileSync(join(APP, 'src/command-station/StationApp.tsx'), 'utf8');
  expect(app).toContain("import('../pages/command/Root')");
  const routes = readFileSync(join(APP, 'src/routes.tsx'), 'utf8');
  expect(routes).toContain("import('./pages/command/Root')");
});

// Rendering StationApp here would pull in two Reacts (maia-ui is linked, and bun test does not dedupe as Vite does),
// so the frame's markup is checked in the browser; its routing rules are checked here.
test('StationApp: every Command center place is a tab; other ozo pages open ozo', async () => {
  const { PLACES, placeOf, navTarget } = await import('./StationApp');
  expect(PLACES.map((p) => p.label)).toEqual(['Command', 'Marketing', 'Sites', 'Health', 'Streams', 'Scripts', 'Records', 'Timeline']);
  expect(placeOf('/promo')).toBe('/promo'); expect(placeOf('/health/x')).toBe('/health'); expect(placeOf('')).toBe('');
  expect(navTarget('/command/promo')).toEqual({ here: true, hash: '/command/promo' });
  expect(navTarget('/library')).toEqual({ here: false, url: '/#/library' });
  const { inApp, picksUrl } = await import('./StationApp');
  expect(picksUrl({ protocol: 'http:', hostname: '127.0.0.1' })).toBe('http://127.0.0.1:4377/');
  expect(picksUrl({ protocol: 'https:', hostname: 'box.tail0000.ts.net' })).toBe('https://box.tail0000.ts.net:4377/');
  expect(inApp('Mozilla/5.0 AppleWebKit viviv-command-station/1')).toBe(true);
  expect(inApp('Mozilla/5.0 Safari')).toBe(false);
});

test('Root routes #/command/promo to the marketing section and shows its card', () => {
  const root = readFileSync(join(APP, 'src/pages/command/Root.tsx'), 'utf8');
  expect(root).toContain("sub.startsWith('/promo')");
  expect(root).toContain('<PromoCard />');
  expect(root).toContain('<Command cards=');
});
