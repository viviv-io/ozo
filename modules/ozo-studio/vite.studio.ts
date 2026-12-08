// The studio flavour (OZO_FLAVOUR=studio, `bun run build:studio`): ozo's studio for friends, behind the PIN gate, in
// the browser alone, into dist/studio. Built from ozo's own pages with three changes, all here, so the dev app and
// the other flavours are unchanged:
//   - Pages that need the owner's server or are private (src/routes.tsx keeps SHARED_PATHS) are swapped for
//     NotShared.tsx at build time, so their code is not in the bundle; capture saves as downloads only (fm's
//     public-sinks.ts); guard.ts answers any leftover "/api/..." call on the page itself.
//   - Flags: no AI, no network, not dev, not the station, __OZO_SHARED__ true.
//   - A service worker (sw.ts) caches the whole build after unlock, so it works offline after the first load.
// No sourcemaps, everything minified (the worklets too), nothing inlined as data: URLs (the CSP in public/_headers).
//
// The island variant (OZO_FLAVOUR=island, `bun run build:island`, into dist/island) is the deserted-island build: the
// same studio, plus the pages in ISLAND_PATHS (src/routes.tsx) that need no server, bundled inside the native app
// (apps/ozo-app with Island.xcconfig, "ozo island") and served from the app itself, so it needs no network, no Mac and
// no service worker. Instead of sw.js it writes island-assets.json, the list the home page's "Works offline" check
// loads one by one from the app before it says so. __OZO_ISLAND__ is true there (and __OZO_SHARED__ too).
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { transformWithEsbuild, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { swSource } from './sw';

const HERE = import.meta.dirname;
const OZO = resolve(HERE, '../..');
const ARSENAL = realpathSync(resolve(OZO, 'node_modules/holo-arsenal'));
const THEORY = realpathSync(resolve(OZO, 'node_modules/theory'));

/** Pages the shared studio leaves out (every route not in SHARED_PATHS, and the dev and station pages). Their modules
 *  become NotShared.tsx, so nothing of them ships. Paths without extension, from ozo. */
const LEFT_OUT_ALL = [
  'src/pages/Home', 'src/pages/command/Root', 'src/pages/Library', 'src/pages/Review', 'src/pages/Credits', 'src/pages/Tags',
  'src/pages/Meld', 'src/pages/Runs', 'src/pages/Agent', 'src/pages/Soon', 'src/pages/Songs', 'src/pages/Mixer',
  'src/pages/Projects', 'src/pages/Tidy', 'src/pages/Docs', 'src/pages/Setup', 'src/preferences/Preferences', 'src/pages/Progress', 'src/pages/broadcast/Broadcast',
  'modules/create/CreatePage', 'modules/generate/GeneratePage', 'modules/daw/DawPage', 'modules/market/MarketPage',
  'modules/retro/RetroPage', 'modules/nature/NaturePage', 'modules/ozomatic/OzomaticPage',
];
export const LEFT_OUT = LEFT_OUT_ALL.map((p) => resolve(OZO, p));
/** The pages the island build keeps on top of the studio's (they run with no server: see ISLAND_PATHS in src/routes.tsx). */
export const ISLAND_KEEPS = ['modules/daw/DawPage', 'modules/retro/RetroPage'];
const leftOut = (island: boolean) => (island ? LEFT_OUT_ALL.filter((p) => !ISLAND_KEEPS.includes(p)) : LEFT_OUT_ALL).map((p) => resolve(OZO, p));
/** Pieces that only talk to the owner's machine, swapped for stubs.tsx: the Live link chip and lupul's Pool browser. */
export const STUBBED = ['modules/livelink/Chip', 'modules/synths/sampler/SamplerPanel'].map((p) => resolve(OZO, p));

// Private Live rack names stay out of the page (as in ozo fm).
const noRacks = (code: string) => code.replace(/"VT [^"]*"/g, '""');
// Repo paths (experimental.json's "where") name the code folders: empty in the shared page.
const noRepoPaths = (code: string) => code.replace(/(["'`])Tools\/ozo\/[^"'`]*\1/g, '""');
const noCodename = (code: string) => noRepoPaths(code); // the code says ozo itself since the codename was retired (6 Dec 2026)
const clean = (code: string) => noCodename(noRacks(code)).replaceAll('https://react.dev/errors/', 'React error #').replaceAll('https://github.com/', 'github.com/')
  // Credits and citations (themes, shader papers) keep their addresses as plain text, without the scheme.
  .replace(/https:\/\/(?!www\.w3\.org)([a-z0-9-]+\.)+[a-z]{2,}/g, (m) => m.slice(8));

export function studioConfig(command: 'serve' | 'build' = process.argv.includes('build') ? 'build' : 'serve', variant: 'studio' | 'island' = 'studio'): UserConfig {
  const ISLAND = variant === 'island';
  const LEFT = leftOut(ISLAND);
  return {
    root: HERE,
    base: '/',
    publicDir: resolve(HERE, ISLAND ? 'public-island' : 'public'),
    plugins: [
      react(),
      {
        name: 'ozo-studio-left-out', enforce: 'pre' as const,
        resolveId(source: string, importer?: string) {
          if (!importer) return null;
          // Capture: downloads only (no Staging, no Library keep).
          if (source === './sinks' && resolve(importer, '..') === resolve(OZO, 'modules/capture')) return resolve(OZO, 'modules/ozo-fm/public-sinks.ts');
          if (!source.startsWith('.')) return null;
          const abs = resolve(importer, '..', source).replace(/\.(tsx?|jsx?)$/, '');
          if (LEFT.includes(abs)) return resolve(HERE, 'NotShared.tsx');
          if (STUBBED.includes(abs)) return resolve(HERE, 'stubs.tsx');
          return null;
        },
      },
      {
        name: 'ozo-studio-ship-clean',
        // After Vite's own CSS step, which drops chunks that held only CSS: the offline list must not name them.
        enforce: 'post',
        renderChunk: (code: string) => clean(code),
        async generateBundle(_o, bundle) {
          // The worklets are emitted as assets, which Vite does not minify.
          for (const f of Object.values(bundle)) {
            if (f.type !== 'asset' || !f.fileName.endsWith('.js')) continue;
            const src = typeof f.source === 'string' ? f.source : new TextDecoder().decode(f.source);
            f.source = (await transformWithEsbuild(clean(src), f.fileName, { minify: true, legalComments: 'none', format: 'esm' })).code;
          }
          // Holo's shard simulation (public/holo-shards.wasm in the dev app), fetched from this origin.
          this.emitFile({ type: 'asset', fileName: 'holo-shards.wasm', source: readFileSync(resolve(OZO, 'public/holo-shards.wasm')) });
          if (ISLAND) {
            // Everything ships inside the app: no service worker, just the list the home page checks file by file.
            const names = Object.keys(bundle).filter((n) => n !== 'index.html').sort();
            this.emitFile({ type: 'asset', fileName: 'island-assets.json', source: JSON.stringify(['/', ...names.map((n) => `/${n}`), '/favicon.svg', '/island-assets.json']) });
            return;
          }
          // The offline cache: every file of this build, versioned by their contents.
          const names = Object.keys(bundle).filter((n) => n !== 'index.html').sort();
          const h = createHash('sha256');
          for (const n of names) { const f = bundle[n]!; h.update(n); h.update(f.type === 'chunk' ? f.code : typeof f.source === 'string' ? f.source : Buffer.from(f.source)); }
          const version = h.digest('hex').slice(0, 16);
          const files = ['/', ...names.map((n) => `/${n}`), '/favicon.svg', '/sw-assets.json'];
          // The same list for the page: maia-ui's OfflineBadge says "Works offline" only when every one is cached.
          this.emitFile({ type: 'asset', fileName: 'sw-assets.json', source: JSON.stringify(files) });
          this.emitFile({ type: 'asset', fileName: 'sw.js', source: (await transformWithEsbuild(swSource(version, files), 'sw.js', { minify: true, legalComments: 'none' })).code });
        },
      },
      ...(ISLAND ? [{ name: 'ozo-island-title', transformIndexHtml: (html: string) => html.replace('<title>ozo studio</title>', '<title>ozo island</title>').replace('ozo studio needs', 'ozo island needs') }] : []),
    ],
    define: { __OZO_SHARED__: 'true', __OZO_ISLAND__: String(ISLAND), __OZO_STATION__: 'false', __OZO_FLAVOUR__: JSON.stringify('no-agent'), __OZO_NET__: 'false', __OZO_AI__: 'false', __OZO_DEV__: String(command === 'serve') },
    resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: /^holo-arsenal$/, replacement: resolve(ARSENAL, 'src/index.ts') }, { find: /^theory$/, replacement: resolve(THEORY, 'src/index.ts') }] },
    clearScreen: false,
    build: {
      outDir: resolve(OZO, ISLAND ? 'dist/island' : 'dist/studio'), emptyOutDir: true, sourcemap: false, minify: 'esbuild', cssMinify: true,
      assetsInlineLimit: 0, modulePreload: { polyfill: false }, reportCompressedSize: false,
      rollupOptions: { input: { index: resolve(HERE, 'index.html') } },
    },
    server: {
      host: '127.0.0.1', port: 5849, strictPort: false,
      fs: { allow: [OZO, ARSENAL, realpathSync(resolve(OZO, 'node_modules/maia-ui')), THEORY] },
    },
  };
}
