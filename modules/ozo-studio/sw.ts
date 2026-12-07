// The shared studio's service worker, as source text: vite.studio.ts writes it into the build as /sw.js with the
// build's file list and a version made from the files' contents, so every build gets its own cache and drops the old.
//
// Rules (the owner's, 6 Dec 2026: "truly offline after load"):
//   - It caches the page, its scripts and styles, the engines, worklets, WASM and every lazy chunk, all at install,
//     so a page or engine the visitor never opened still works offline.
//   - It never caches the PIN gate: /__gate/* passes straight through, and only plain 200 answers without the gate's
//     X-Gate header are ever stored. A gate page (401, 429, 503) is handed back as it is.
//   - It installs only after unlock: the gate answers /sw.js and every precached file only with a session cookie, so
//     before the PIN the install fails and nothing is stored.
//   - Pages: the network first (so the gate still decides while online), the cached page when offline.
//     Files under /assets/ are content-hashed: the cache first.
export function swSource(version: string, files: readonly string[]): string {
  return `// ozo studio offline cache, build ${version}
const CACHE = 'ozo-studio-${version}';
const FILES = ${JSON.stringify(files)};
const cacheable = (r) => r && r.status === 200 && r.type === 'basic' && !r.headers.has('X-Gate');
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    for (const f of FILES) {
      const r = await fetch(f, { credentials: 'same-origin', cache: 'no-cache' });
      if (!cacheable(r)) throw new Error('not unlocked: ' + f + ' answered ' + r.status);
      await c.put(f, r);
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ozo-studio-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/__gate') || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(async () => (await caches.match('/', { cacheName: CACHE })) || Response.error()));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(url.pathname, { cacheName: CACHE });
    if (hit) return hit;
    const r = await fetch(req);
    if (url.pathname.startsWith('/assets/') && cacheable(r)) { const c = await caches.open(CACHE); await c.put(url.pathname, r.clone()); }
    return r;
  })());
});
`;
}
