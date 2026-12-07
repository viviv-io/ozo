// ozo fm's service worker: after the first Play the page registers it, and it saves the whole page (shell, engine,
// worklets, lazy layers, icons) so ozo fm plays with no connection. The build (vite.fm.ts, plugin ozo-fm-sw) fills in
// the version (a hash of every built file) and the asset list, strips the types and writes it to /sw.js.
//
// PIN gate (gate/gate.ts) safety:
// - The page registers it only after Play, and the page is served only behind the gate: it never installs on the gate page.
// - The gate's own routes (/__gate/...) and anything that isn't a same-origin GET pass straight through, untouched.
// - A response is cached only when it is a plain 200 from this origin: not a gate page (X-Gate header), not a redirect,
//   not opaque, no Set-Cookie, nothing marked no-store. A gate page during install fails the install (nothing saved).
// - Pages (navigations) go to the network first, so an ended session still meets the PIN gate online; the saved page
//   answers only when the network can't.
// Caches are named ozo-fm-<version>; activate deletes every other ozo-fm-* cache.

export const PREFIX = 'ozo-fm-';
export const cacheName = (version: string) => `${PREFIX}${version}`;

/** Paths the worker never touches: the gate's routes. */
export const passThrough = (path: string) => path === '/__gate' || path.startsWith('/__gate/');

/** Whether a response may go in the cache. */
export function cacheable(res: { ok: boolean; status: number; type: string; redirected: boolean; headers: { get(n: string): string | null } }): boolean {
  if (!res.ok || res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  if (res.headers.get('X-Gate') || res.headers.get('Set-Cookie')) return false;
  return !/\bno-store\b/i.test(res.headers.get('Cache-Control') ?? '');
}

/** The cache key for a same-origin GET: navigations are the page ("/"), assets their path (no query). */
export function keyFor(path: string, navigate: boolean, assets: ReadonlySet<string>): string | null {
  if (navigate) return '/';
  return assets.has(path) ? path : null;
}

/** Old caches to delete on activate. */
export const stale = (names: readonly string[], version: string) => names.filter((n) => n.startsWith(PREFIX) && n !== cacheName(version));

declare const __SW_VERSION__: string;
declare const __SW_ASSETS__: string[];

interface SwScope {
  addEventListener(t: string, f: (e: any) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: { origin: string };
}

if (typeof __SW_VERSION__ === 'string' && typeof caches !== 'undefined' && typeof (globalThis as { registration?: unknown }).registration === 'object') {
  const sw = globalThis as unknown as SwScope;
  const VERSION = __SW_VERSION__, NAME = cacheName(VERSION), ASSETS = new Set(__SW_ASSETS__);
  sw.addEventListener('install', (e) => e.waitUntil((async () => {
    const c = await caches.open(NAME);
    for (const p of ASSETS) {
      const res = await fetch(new Request(p, { cache: 'reload', credentials: 'same-origin' }));
      if (!cacheable(res)) { await caches.delete(NAME); throw new Error(`not cached: ${p}`); }
      await c.put(p, res);
    }
    await sw.skipWaiting();
  })()));
  sw.addEventListener('activate', (e) => e.waitUntil((async () => {
    for (const n of stale(await caches.keys(), VERSION)) await caches.delete(n);
    await sw.clients.claim();
  })()));
  sw.addEventListener('fetch', (e) => {
    const req = e.request as Request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== sw.location.origin || passThrough(url.pathname)) return;
    const nav = req.mode === 'navigate';
    const key = keyFor(url.pathname === '/index.html' ? '/' : url.pathname, nav, ASSETS);
    if (!key) return;
    if (nav) {
      e.respondWith(fetch(req).catch(async () => (await caches.match(key, { cacheName: NAME })) ?? Response.error()));
      return;
    }
    e.respondWith((async () => (await caches.match(key, { cacheName: NAME })) ?? fetch(req))());
  });
}
