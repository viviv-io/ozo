import './modules/legacy/env'; // old codename names still work (retired 6 Dec 2026)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import BRAND from './brand.json';
import { fmConfig } from './modules/ozo-fm/vite.fm';
import { studioConfig } from './modules/ozo-studio/vite.studio';

// The page talks to the Bun server (server/index.ts); in dev Vite proxies /api to it.
// maia-ui ships TypeScript source and is linked (package.json), so Vite may read wherever the link points, and dedupes React.
// Flavours (one codebase, separate builds): OZO_FLAVOUR=full|offline|no-agent picks the feature set at build time.
// The flags are compile-time constants, so features a flavour leaves out are removed from its bundle, not just hidden.
const FLAVOUR = process.env.OZO_FLAVOUR ?? 'full';
// OZO_FLAVOUR=fm builds ozo fm, the public static demo (modules/ozo-fm, its own config) into dist/fm.
// OZO_FLAVOUR=studio builds the shared studio (modules/ozo-studio, its own config) into dist/studio: the browser-only
// studio for friends behind the PIN gate, with nothing that needs the owner's server.
// OZO_FLAVOUR=island builds the deserted-island build (the studio's config, island variant) into dist/island: bundled
// inside the native app as "ozo island" (apps/ozo-app, Island.xcconfig), served from the app itself, no network.
if (!['full', 'offline', 'no-agent', 'fm', 'studio', 'island'].includes(FLAVOUR)) throw new Error(`unknown OZO_FLAVOUR ${FLAVOUR}`);
// OZO_STATION=1 builds the station (full, plus the Broadcast view and its dashboard) into dist/station; no public
// flavour carries them.
const STATION = process.env.OZO_STATION === '1';
const FLAGS = { __OZO_SHARED__: 'false', __OZO_ISLAND__: 'false', __OZO_STATION__: String(STATION), __OZO_FLAVOUR__: JSON.stringify(FLAVOUR), __OZO_NET__: String(FLAVOUR === 'full'), __OZO_AI__: String(FLAVOUR !== 'no-agent') };
// __OZO_DEV__ is true only on the dev server (`vite`, not `vite build`), so dev-only pages (Progress) are in no built flavour.
const MAIA_UI = realpathSync(resolve(import.meta.dirname, 'node_modules/maia-ui'));
// Holo's library comes straight from the holo-arsenal package's source (a path import, nothing copied): its shaders and
// WASM are inline strings, so every flavour bundles them and nothing is fetched. tsconfig.json maps the same name.
const ARSENAL = realpathSync(resolve(import.meta.dirname, 'node_modules/holo-arsenal'));
const THEORY = realpathSync(resolve(import.meta.dirname, 'node_modules/theory'));
// Push 2 support (modules/push2) reads @quasar/push-mapper's TypeScript source through its bun link, like maia-ui.
const PUSH_MAPPER = realpathSync(resolve(import.meta.dirname, 'node_modules/@quasar/push-mapper'));
export default FLAVOUR === 'fm' ? defineConfig(fmConfig()) : FLAVOUR === 'studio' ? defineConfig(studioConfig()) : FLAVOUR === 'island' ? defineConfig(studioConfig(undefined, 'island')) : defineConfig(({ command }) => ({
  // Offline builds carry no internet addresses: React's error text points at react.dev, so it gets the error number only.
  // (The W3C namespace URIs left in the bundle are names that SVG and MathML need, never fetched.)
  // Holo's credits keep their source addresses as plain text (github.com/...), without the scheme, so nothing in the bundle reads as an address to fetch.
  plugins: [
    react(),
    ...(FLAVOUR === 'full' ? [] : [{ name: 'ozo-no-remote-text', renderChunk: (code: string) => code.replaceAll('https://react.dev/errors/', 'React error #').replaceAll('https://github.com/', 'github.com/') }]),
    // Platform destinations on the Vite process so 5847 can write virtual.json without restarting 47137 / the encoder.
    {
      name: 'ozo-stream-destinations',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const m = /^\/api\/streams\/([^/]+)\/destinations$/.exec(req.url?.split('?')[0] ?? '');
          if (!m || req.method !== 'POST') return next();
          try {
            const { applyLivePlatforms, liveDests } = await import('./station-virtual/config.ts');
            const { ozoStore } = await import('./station-virtual/ozo.ts');
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(c as Buffer);
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { platforms?: unknown };
            const platforms = body.platforms;
            if (!Array.isArray(platforms) || !platforms.every((x) => typeof x === 'string')) {
              res.statusCode = 400; res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify({ error: 'platforms must be a list of twitch / youtube / kick' })); return;
            }
            const id = m[1]!;
            const store = ozoStore();
            const { streams } = store.read();
            const cur = streams.find((s) => s.id === id);
            if (!cur) { res.statusCode = 404; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: `no stream ${id}` })); return; }
            const { spec: drafted, problem } = applyLivePlatforms(cur, platforms);
            if (problem) { res.statusCode = 409; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: problem })); return; }
            const v = store.validate(drafted);
            if (!v.spec) { res.statusCode = 409; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: v.problem ?? 'not a valid stream' })); return; }
            store.write(streams.map((s) => (s.id === id ? v.spec! : s)));
            const plats = liveDests(v.spec);
            res.statusCode = 200; res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({
              ok: true, spec: v.spec, say: `${id} goes live to ${plats.join(' + ')}`,
              platforms: plats, appliesNextGoLive: true,
            }));
          } catch (e) {
            res.statusCode = 500; res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'destinations failed' }));
          }
        });
      },
    },
    // Streams cockpit Hear it here: serve radio HLS (optional / late path) + relaunch the virtual stream browser
    // unmuted with ?monitor=1 so program-bus speakers match RTMP — Vite-only, never restarts 47137.
    {
      name: 'ozo-stream-hear',
      configureServer(server) {
        const HLS_TYPES: Record<string, string> = {
          '.m3u8': 'application/vnd.apple.mpegurl',
          '.m4s': 'video/iso.segment',
          '.mp4': 'audio/mp4',
          '.aac': 'audio/aac',
          '.ts': 'video/mp2t',
        };
        const root = resolve(import.meta.dirname, 'data/broadcast/radio');
        const findStreamBrowser = (id: string): { pid: number; url: string; bin: string; profile: string } | null => {
          const out = spawnSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';
          const needle = `virtual=${id}`;
          for (const line of out.split('\n')) {
            if (!line.includes(needle) || !line.includes('ingest=')) continue;
            if (!/Brave Browser|Google Chrome|Chromium|Microsoft Edge/.test(line)) continue;
            const pid = Number(line.trim().split(/\s+/)[0]);
            const url = line.match(/https?:\/\/\S+#\/broadcast\?\S+/)?.[0];
            const profile = line.match(/--user-data-dir=(\S+)/)?.[1];
            const bin = line.includes('Brave Browser')
              ? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
              : line.includes('Google Chrome')
                ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
                : null;
            if (!pid || !url || !profile || !bin) continue;
            return { pid, url, bin, profile };
          }
          return null;
        };
        const hearUrl = (raw: string, on: boolean): string => {
          const hash = raw.includes('#') ? raw.slice(raw.indexOf('#') + 1) : raw;
          const [path, qs = ''] = hash.split('?');
          const q = new URLSearchParams(qs);
          q.set('monitor', on ? '1' : '0');
          // Prefer Vite so engine.ts monitor fixes apply without rebuilding dist/station.
          const base = `http://127.0.0.1:${process.env.OZO_VITE_PORT ?? 5847}`;
          return `${base}/#${path}?${q}`;
        };
        server.middlewares.use(async (req, res, next) => {
          const path = (req.url ?? '').split('?')[0]!;
          if (path.startsWith('/hls/')) {
            const file = resolve(root, '.' + decodeURIComponent(path.slice(4)));
            const ext = file.slice(file.lastIndexOf('.'));
            if (!file.startsWith(root + '/') || !existsSync(file) || !HLS_TYPES[ext]) {
              res.statusCode = 404; res.end('no radio'); return;
            }
            res.setHeader('Content-Type', HLS_TYPES[ext]!);
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Last-Modified', statSync(file).mtime.toUTCString());
            res.end(readFileSync(file));
            return;
          }
          const m = /^\/api\/streams\/([^/]+)\/hear$/.exec(path);
          if (!m || req.method !== 'POST') return next();
          try {
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(c as Buffer);
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as { on?: unknown };
            const on = body.on === true;
            const id = decodeURIComponent(m[1]!);
            if (!/^[a-z0-9-]{1,24}$/.test(id)) {
              res.statusCode = 400; res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify({ error: 'bad stream id' })); return;
            }
            const found = findStreamBrowser(id);
            if (!found) {
              res.statusCode = 409; res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify({ error: `${id}'s stream browser is not running` })); return;
            }
            const url = hearUrl(found.url, on);
            try { process.kill(found.pid, 'SIGTERM'); } catch { /* gone */ }
            await new Promise((r) => setTimeout(r, 400));
            try { process.kill(found.pid, 'SIGKILL'); } catch { /* gone */ }
            // Unmuted when Hear is on: same program bus as RTMP can reach speakers. Muted again when off.
            const audioFlags = on ? [] : ['--mute-audio', '--disable-audio-output'];
            const args = [
              '--headless=new', `--user-data-dir=${found.profile}`, '--window-size=1920,1080', '--force-device-scale-factor=1',
              '--autoplay-policy=no-user-gesture-required', ...audioFlags,
              '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
              '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-component-update',
              '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist',
              '--disable-background-networking', '--disable-domain-reliability', '--no-pings',
              '--proxy-server=127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost',
              url,
            ];
            spawn(found.bin, args, { detached: true, stdio: 'ignore' }).unref();
            res.statusCode = 200; res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({
              ok: true,
              say: on
                ? `${id}: Hear it here on — program bus to speakers (interactive; same feed as RTMP)`
                : `${id}: Hear it here off — stream browser muted again`,
              monitor: on,
            }));
          } catch (e) {
            res.statusCode = 500; res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ error: e instanceof Error ? e.message : 'hear failed' }));
          }
        });
      },
    },
  ],
  define: { ...FLAGS, __OZO_DEV__: String(command === 'serve') },
  resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: /^holo-arsenal$/, replacement: resolve(ARSENAL, 'src/index.ts') }, { find: /^theory$/, replacement: resolve(THEORY, 'src/index.ts') }, { find: /^@quasar\/push-mapper$/, replacement: resolve(PUSH_MAPPER, 'src/index.ts') }] },
  clearScreen: false,
  build: { outDir: `dist/${STATION ? 'station' : FLAVOUR}`, emptyOutDir: true, rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), lab: resolve(import.meta.dirname, 'holo-lab.html'), generate: resolve(import.meta.dirname, 'modules/generate/demo.html'), create: resolve(import.meta.dirname, 'modules/create/demo.html'), keys: resolve(import.meta.dirname, 'modules/keys/demo.html'), folofOverlay: resolve(import.meta.dirname, 'folof-overlay.html') } } },
  server: {
    host: '127.0.0.1', port: Number(process.env.OZO_VITE_PORT ?? 5847), strictPort: true, // OZO_VITE_PORT: a second checkout beside the first
    allowedHosts: ['.ts.net'], // your phone over `tailscale serve` (tailnet only; still bound to 127.0.0.1; HMR rides the same https port)
    fs: { allow: ['.', MAIA_UI, ARSENAL, PUSH_MAPPER] },
    watch: { ignored: ['**/src-tauri/**', '**/data/**'] },
    // ws: the Broadcast page sends its chunks over a WebSocket (/api/broadcast/ingest).
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.OZO_PORT ?? BRAND.port}`, ws: true } },
  },
}));
