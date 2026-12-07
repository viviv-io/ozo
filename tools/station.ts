// The station: ozo's server in station mode plus the Broadcast view in a browser window it controls, for a Mac that
// stays on. `bun run station` (add --build to rebuild dist/station first, --no-browser to run the server only).
//  - The server runs with --station (the Broadcast routes, loopback only; the opt-in remote listener from
//    ~/.config/ozo/station.json) and serves dist/station, the one build that carries Broadcast and its dashboard.
//  - The window is a Chromium browser (station.json "chrome", else Chrome, Chromium, Brave or Edge) with its own
//    profile in data/broadcast/browser, autoplay allowed and background throttling off, so the stream keeps its frame
//    rate even when the window is covered. It opens #/broadcast, which starts the sound by itself. Muted on this Mac
//    unless station.json says "localAudio": "on" (the stream still gets the sound).
//  - If the server or the browser exits, both are stopped and this exits non-zero; the login item (KeepAlive) brings
//    the whole station back.
import '../modules/legacy/env'; // old codename names still work (retired 6 Dec 2026)
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import BRAND from '../brand.json';
import { audioFlags, readConfig } from '../modules/broadcast/config';

const APP = join(import.meta.dir, '..');
const PORT = Number(process.env.OZO_PORT ?? BRAND.port);
const args = new Set(process.argv.slice(2));
const log = (m: string) => console.log(`[station] ${m}`);

export const BROWSERS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
/** Flags that keep a broadcast window running at full rate when it is covered or in the background. */
export const BROWSER_FLAGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
  '--no-first-run', '--no-default-browser-check', '--disable-session-crashed-bubble',
  '--window-size=1920,1080',
];

if (args.has('--build') || !existsSync(join(APP, 'dist', 'station', 'index.html'))) {
  log('building dist/station…');
  const b = Bun.spawnSync(['bun', '--bun', 'vite', 'build'], { cwd: APP, env: { ...process.env, OZO_FLAVOUR: 'full', OZO_STATION: '1' }, stdout: 'inherit', stderr: 'inherit' });
  if (b.exitCode !== 0) { log('build failed'); process.exit(1); }
}

const server = Bun.spawn(['bun', 'server/index.ts', '--mode', 'full', '--station'], { cwd: APP, env: { ...process.env, OZO_PORT: String(PORT) }, stdout: 'inherit', stderr: 'inherit' });
const url = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* starting */ } await Bun.sleep(500); }
log(`server up on ${url}`);

let browser: ReturnType<typeof Bun.spawn> | null = null;
if (!args.has('--no-browser')) {
  const cfg = readConfig();
  const bin = [cfg.chrome, ...BROWSERS].find((b): b is string => Boolean(b && existsSync(b)));
  if (!bin) log(`no Chromium browser found: open ${url}/#/broadcast yourself (and keep the window visible), or set "chrome" in station.json`);
  else {
    const profile = join(APP, 'data', 'broadcast', 'browser'); mkdirSync(profile, { recursive: true });
    browser = Bun.spawn([bin, `--user-data-dir=${profile}`, ...BROWSER_FLAGS, ...audioFlags(cfg.localAudio), `--app=${url}/#/broadcast?monitor=${readConfig().monitor ? 1 : 0}`], { stdout: 'ignore', stderr: 'ignore' });
    log(`window opened (${bin.split('/').pop()}, ${cfg.localAudio === 'on' ? 'sound on this Mac' : 'muted on this Mac'})`);
  }
}

const stop = (code: number) => { try { browser?.kill(); } catch { /* gone */ } try { server.kill(); } catch { /* gone */ } process.exit(code); };
process.on('SIGINT', () => stop(0)); process.on('SIGTERM', () => stop(0));
await Promise.race([server.exited, ...(browser ? [browser.exited] : [])]);
log('the server or the window exited: stopping the station');
stop(1);
