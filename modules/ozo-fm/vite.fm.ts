// The fm flavour (OZO_FLAVOUR=fm): ozo fm, the public static demo, built from this folder into dist/fm. Only the built
// dist ships (to its own Cloudflare Pages project, see DEPLOY.md here); ozo's source stays in this private repo.
// No sourcemaps, everything minified (the engines' AudioWorklet files too), nothing inlined as data: URLs (the CSP
// in public/_headers allows scripts from this origin only).
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { transformWithEsbuild, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import BRAND from '../../brand.json';

const HERE = import.meta.dirname;
/** The owner's taste catalogue: the dev server lets the genre map read it (loved stars); no build names it. */
const TASTE = resolve(homedir(), 'singularity/viviv/personal/parcels/taste/taste.csv');
// The embeddable engine (FM_ENGINE=1) says wubuw, the public name, where the code says sub37 (worklet and class names).
// Private Live rack names (the moods' transitions carry them, and the FX rack's worklet bundles moods.json) never ship.
const noRacks = (code: string) => code.replace(/"VT [^"]*"/g, '""');
const publicNames = (code: string) => noRacks(process.env.FM_ENGINE ? code.replaceAll('sub37', 'wubuw').replaceAll('Sub37', 'Wubuw') : code);
const OZO = resolve(HERE, '../..');
/** The oldest browsers the built page is written for (tier.ts lists what each can run). */
export const LEGACY = ['es2020', 'chrome80', 'safari14.1', 'ios14.5', 'firefox78', 'edge80'];
const ARSENAL = realpathSync(resolve(OZO, 'node_modules/holo-arsenal'));
const THEORY = realpathSync(resolve(OZO, 'node_modules/theory'));
/** Where the broadcast stations' HLS is (live.config.json; FM_LIVE_BASE overrides). Same origin ('/hls') by default. */
export const LIVE_BASE: string = process.env.FM_LIVE_BASE ?? (JSON.parse(readFileSync(resolve(HERE, 'live.config.json'), 'utf8')) as { base: string }).base;
/** Its host when it is another origin (the build adds it to the CSP; check-dist allows it). */
export const liveHost = (base = LIVE_BASE): string | null => (/^https:\/\//.test(base) ? new URL(base).origin : null);
const HLS_TYPES: Record<string, string> = { '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.ts': 'video/mp2t' };

/** `command`: 'serve' is the dev server (the capture route stages to Staging through ozo's dev server); 'build' ships. */
export function fmConfig(command: 'serve' | 'build' = process.argv.includes('build') ? 'build' : 'serve'): UserConfig {
  return {
    root: HERE,
    base: '/',
    publicDir: resolve(HERE, 'public'),
    plugins: [
      react(),
      // Dev only: /hls/<station>/... from FM_HLS_DIR (a local test stream, e.g. a test tone made with ffmpeg), so the
      // broadcast page can be tried before Nova streams. No build carries it.
      ...(command === 'serve' ? [{
        name: 'ozo-fm-dev-hls',
        configureServer(server: { middlewares: { use(f: (req: { url?: string }, res: { statusCode: number; setHeader(k: string, v: string): void; end(b?: unknown): void }, next: () => void) => void): void } }) {
          const dir = process.env.FM_HLS_DIR ? resolve(process.env.FM_HLS_DIR) : null;
          server.middlewares.use((req, res, next) => {
            const path = (req.url ?? '').split('?')[0]!;
            if (!path.startsWith('/hls/')) return next();
            const file = dir ? resolve(dir, '.' + decodeURIComponent(path.slice(4))) : '';
            const ext = file.slice(file.lastIndexOf('.'));
            if (!dir || !file.startsWith(dir + '/') || !existsSync(file) || !HLS_TYPES[ext]) { res.statusCode = 404; res.end('no test stream'); return; }
            res.setHeader('Content-Type', HLS_TYPES[ext]!);
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Last-Modified', statSync(file).mtime.toUTCString());
            res.end(readFileSync(file));
          });
        },
      }] : []),
      // Build: the broadcast stations' host, when it is another origin, goes into the CSP (connect-src and media-src).
      ...(command === 'build' && !process.env.FM_ENGINE ? [{
        name: 'ozo-fm-live-csp', apply: 'build' as const,
        writeBundle() {
          const host = liveHost(), f = resolve(OZO, 'dist/fm/_headers');
          if (!host || !existsSync(f)) return;
          writeFileSync(f, readFileSync(f, 'utf8').replace("connect-src 'self'", `connect-src 'self' ${host}`).replace("media-src 'self' blob:", `media-src 'self' blob: ${host}`));
        },
      }] : []),
      // Built pages save captures as downloads only: modules/capture's './sinks' becomes public-sinks.ts.
      ...(command === 'build' ? [{
        name: 'ozo-fm-public-sinks', enforce: 'pre' as const,
        resolveId: (source: string, importer?: string) =>
          source === './sinks' && importer && resolve(importer, '..') === resolve(OZO, 'modules/capture') ? resolve(HERE, 'public-sinks.ts') : null,
      }] : []),
      {
        name: 'ozo-fm-ship-clean',
        // React's error text points at react.dev and Holo's credits name their sources: keep them as plain text,
        // with no scheme, so nothing in the bundle reads as an address to fetch.
        renderChunk: (code: string) => publicNames(code).replaceAll('https://react.dev/errors/', 'React error #').replaceAll('https://github.com/', 'github.com/'),
        // The worklets (pipip's and wubuw's processor.js) are emitted as assets, which Vite does not minify.
        async generateBundle(_o, bundle) {
          for (const f of Object.values(bundle)) {
            if (f.type !== 'asset' || !f.fileName.endsWith('.js')) continue;
            const src = typeof f.source === 'string' ? f.source : new TextDecoder().decode(f.source);
            f.source = (await transformWithEsbuild(publicNames(src), f.fileName, { minify: true, legalComments: 'none', format: 'esm', target: LEGACY })).code;
          }
        },
      },
      // The offline service worker (sw.ts): /sw.js with this build's version (a hash of every file) and the list of
      // files to save, and /sw-assets.json (the same list, for the page's offline check). Not in the engine build.
      ...(command === 'build' && !process.env.FM_ENGINE ? [{
        name: 'ozo-fm-sw', enforce: 'post' as const,
        async generateBundle(_o: unknown, bundle: Record<string, { fileName: string; type: string; code?: string; source?: string | Uint8Array }>) {
          const pub = resolve(HERE, 'public');
          const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = resolve(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
          const h = createHash('sha256');
          const files: string[] = [];
          for (const f of Object.values(bundle).sort((a, b) => a.fileName.localeCompare(b.fileName))) {
            if (f.fileName === 'index.html') { h.update(f.source ?? ''); continue; }
            files.push(`/${f.fileName}`); h.update(f.fileName); h.update(f.type === 'chunk' ? f.code ?? '' : f.source ?? '');
          }
          for (const p of walk(pub).sort()) {
            const rel = p.slice(pub.length);
            if (/^\/(_headers|robots\.txt)$/.test(rel)) continue;
            files.push(rel); h.update(rel); h.update(readFileSync(p));
          }
          const assets = ['/', ...files, '/sw-assets.json'];
          const version = h.digest('hex').slice(0, 16);
          const src = `const __SW_VERSION__=${JSON.stringify(version)};const __SW_ASSETS__=${JSON.stringify(assets)};\n${readFileSync(resolve(HERE, 'sw.ts'), 'utf8')}`;
          const code = (await transformWithEsbuild(src, 'sw.ts', { minify: true, legalComments: 'none', format: 'iife', target: LEGACY })).code;
          (this as unknown as { emitFile(f: object): void }).emitFile({ type: 'asset', fileName: 'sw.js', source: code });
          (this as unknown as { emitFile(f: object): void }).emitFile({ type: 'asset', fileName: 'sw-assets.json', source: JSON.stringify({ version, assets }) });
        },
      }] : []),
    ],
    define: { __FM_LIVE_BASE__: JSON.stringify(LIVE_BASE), __OZO_STATION__: 'false', __OZO_FLAVOUR__: JSON.stringify('no-agent'), __OZO_NET__: 'false', __OZO_AI__: 'false', __OZO_DEV__: String(command === 'serve'), __FM_TASTE__: JSON.stringify(command === 'serve' ? TASTE : '') },
    resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: /^holo-arsenal$/, replacement: resolve(ARSENAL, 'src/index.ts') }, { find: /^theory$/, replacement: resolve(THEORY, 'src/index.ts') }] },
    clearScreen: false,
    build: {
      outDir: resolve(OZO, 'dist/fm'), emptyOutDir: true, sourcemap: false, minify: 'esbuild', cssMinify: true,
      // Older phones (the owner, 6 Dec 2026: "some friends with older phones cant run the fm demos"): syntax lowered for
      // Safari 14.1 (iOS 14.5, the first with AudioWorklet) and Chrome 80 (Vite's default is Safari 16 and Chrome 107). tier.ts and public/boot.js do the rest.
      target: LEGACY,
      assetsInlineLimit: 0, modulePreload: { polyfill: false }, reportCompressedSize: true,
      rollupOptions: { input: { index: resolve(HERE, 'index.html') } },
    },
    // FM_ENGINE=1: the embeddable music engine (embed.ts) alone, for other sites' players: one ES module plus its
    // worklets and lazy engines under assets/, every path relative to the module.
    ...(process.env.FM_ENGINE ? {
      base: './', publicDir: false as const,
      build: {
        outDir: resolve(OZO, 'dist/fm-engine'), emptyOutDir: true, sourcemap: false, minify: 'esbuild' as const, assetsInlineLimit: 0,
        modulePreload: false as const, copyPublicDir: false,
        rollupOptions: {
          input: { 'fm-engine': resolve(HERE, 'embed.ts') }, preserveEntrySignatures: 'strict' as const,
          output: { entryFileNames: '[name].js', chunkFileNames: 'assets/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
        },
      },
    } : {}),
    server: {
      host: '127.0.0.1', port: 5848, strictPort: false,
      allowedHosts: ['.ts.net'], // your phone over `tailscale serve` (tailnet only); the built preview (4331) is a Bun server
      // dev only: /api (the capture route, loopback only) goes to ozo's own dev server.
      proxy: { '/api': { target: `http://127.0.0.1:${process.env.OZO_PORT ?? BRAND.port}` } }, fs: { allow: [OZO, ARSENAL, THEORY, realpathSync(resolve(OZO, 'node_modules/maia-ui')), TASTE, resolve(OZO, '../theory')] } },
  };
}
