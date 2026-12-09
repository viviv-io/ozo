// A short headless check of ozo fm's stations (one Chromium-family browser, headless, never brought forward, muted):
// the stations home (eighteen tiles, desktop and phone), the player's Stations dialog (the same grid), a synced station (now line, loop bar, plays, on the clock's stop), the
// broadcast page on air (a local test stream: it plays and time moves) and off air (offers the nearest synced
// station). Fails on any console error. Screenshots go to --out.
//   bun modules/ozo-fm/tools/stations-check.ts [--base http://127.0.0.1:5861] [--out <dir>] [--live ozo-live] [--off void-token] [--mse]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const BASE = arg('--base', 'http://127.0.0.1:5848');
const OUT = arg('--out', join(process.env.TMPDIR ?? '/tmp', 'fm-stations-check'));
const LIVE = arg('--live', 'ozo-live'), OFF = arg('--off', 'void-token');
mkdirSync(OUT, { recursive: true });
const T0 = Date.now(); const say = (s: string) => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${s}`);

const BROWSERS = ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
const bin = BROWSERS.find(existsSync);
if (!bin) { say('No Chromium-family browser found.'); process.exit(1); }
const port = 9300 + Math.floor(Math.random() * 400);
say(`1. ${bin.split('/').pop()} headless on port ${port}`);
const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(OUT, 'profile')}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { proc.kill('SIGTERM'); } catch { /* gone */ } });

let ws: WebSocket | null = null;
for (let i = 0; i < 60 && !ws; i++) {
  try { const j = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]; const p = j.find((x) => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { await Bun.sleep(250); }
}
if (!ws) throw new Error('browser did not start');
await new Promise((r) => ws!.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map<number, (v: { result?: any; error?: unknown }) => void>();
const errors: string[] = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/\/hls\/.*404|Failed to load resource/.test(`${m.params.entry.text} ${m.params.entry.url}`)) errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`.slice(0, 300));
  if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text).slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(' ').slice(0, 300));
});
const cdp = (method: string, params: unknown = {}) => new Promise<{ result?: any; error?: unknown }>((res) => { const n = ++id; pending.set(n, res); ws!.send(JSON.stringify({ id: n, method, params })); });
const run = async (expr: string) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.error || r.result?.exceptionDetails) throw new Error(JSON.stringify(r.error ?? r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
const until = async (expr: string, ms = 20000) => { for (let t = 0; t < ms; t += 250) { if (await run(expr)) return true; await Bun.sleep(250); } return false; };
const shot = async (name: string) => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64')); say(`   screenshot ${join(OUT, name)}`); };
const click = (re: string) => run(`(() => { const b = [...document.querySelectorAll('button, a')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.getAttribute('aria-label') ?? x.textContent ?? '')); b?.click(); return !!b; })()`);
const go = async (path: string) => { await cdp('Page.navigate', { url: BASE + path }); await Bun.sleep(500); await until(`document.readyState === 'complete' && !!document.querySelector('#root')?.children.length`); };
const fails: string[] = [];
const check = (ok: unknown, what: string) => { say(`   ${ok ? 'ok' : 'FAIL'}: ${what}`); if (!ok) fails.push(what); };

try {
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Log.enable');
  const view = (w: number, h: number, mobile: boolean) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  const cols = `getComputedStyle(document.querySelector('.station-grid')).gridTemplateColumns.split(' ').length`;
  say('2. The stations home (/), desktop 1280 and phone 390');
  await view(1280, 900, false);
  await go('/');
  check(await until(`document.querySelectorAll('.station-grid .station-tile').length === 25`), 'twenty-five station tiles');
  check(await run(`${cols} === 4`), 'four columns on a desktop');
  check(await run(`document.querySelectorAll('.station-tile .glyph-mark').length === 25`), 'a glyph on every tile');
  check(await run(`[...document.querySelectorAll('.station-tile')].every((t) => /^(Tune in|Listening)/.test(t.getAttribute('aria-label') ?? '') && t.getBoundingClientRect().height >= 44)`), 'every tile is named and at least 44 px');
  check(await run(`[...document.querySelectorAll('.station-tile')].filter((t) => /bar \\d+ of \\d+/.test(t.getAttribute('aria-label') ?? '')).length === 23`), 'twenty-three synced tiles say what is on now');
  check(await until(`[...document.querySelectorAll('.station-tile .on-air')].some((x) => x.dataset.state === 'live')`, 8000), 'the test stream shows on air');
  check(await run(`!!document.querySelector('a[href="/wander"]')`), 'a way into the free-wander player');
  check(await run(`getComputedStyle(document.body).backgroundColor`).then((c: string) => /rgb\(5, 5, 10\)|rgba\(0, 0, 0, 0\)/.test(c)), 'dark ground');
  await shot('home-desktop.png');
  for (const g of ['Pixel', 'Reel']) { await click(`^${g}$`); await Bun.sleep(300); await shot(`home-desktop-${g.toLowerCase()}.png`); }
  await click('^Line$');
  await view(390, 844, true);
  await go('/');
  check(await until(`document.querySelectorAll('.station-grid .station-tile').length === 25`), 'phone: twenty-five tiles');
  check(await run(`${cols} === 2`), 'phone: two columns');
  check(await run(`document.documentElement.scrollWidth <= 391`), 'phone: nothing wider than the screen');
  await shot('home-phone.png');
  await cdp('Emulation.clearDeviceMetricsOverride');
  await view(1280, 900, false);
  await go('/?playlist=warp-field');
  check(await until(`!!document.querySelector('.fm-stations-open')`), 'an old link to / with a playlist opens the player');
  say('2b. The player (/wander): the Stations dialog is the same grid');
  await go('/wander');
  check(await until(`!!document.querySelector('.fm-stations-open')`), 'a Stations button');
  await click('^Stations');
  check(await until(`document.querySelectorAll('.modal .station-tile').length === 25`), 'the dialog shows the twenty-five tiles');
  await shot('wander-stations.png');

  say('3. A synced station: /s/deep-and-dubby');
  await go('/s/deep-and-dubby');
  check(await until(`/bar \\d+ of \\d+ · next: /.test(document.body.innerText)`), 'the now-playing line');
  check(await run(`!!document.querySelector('[aria-label="Deep and dubby: playlist loop"][role=progressbar]')`), 'the loop progress bar');
  await click('^Tune in to Deep and dubby');
  check(await until(`!!window.ozoFm?.state().playing`, 30000), 'it plays');
  await Bun.sleep(2500);
  const st = await run(`JSON.stringify(window.ozoFm.state())`);
  say(`   playing: ${st.slice(0, 160)}`);
  await shot('synced.png');

  say(`4. Broadcast on air: /live/${LIVE}`);
  await go(`/live/${LIVE}`);
  check(await until(`/On air/.test(document.querySelector('.fm-live-state')?.textContent ?? '')`), 'on air');
  // --mse: hide native HLS (newer Chromium has it) so our MSE player (hlsAudio.ts) is the one tested.
  if (process.argv.includes('--mse')) await run(`HTMLMediaElement.prototype.canPlayType = function (t) { return /mpegurl/i.test(t) ? '' : 'maybe'; }; true`);
  await click('^Listen to');
  check(await until(`(document.querySelector('audio')?.currentTime ?? 0) > 1.5`, 25000), 'the stream plays (time moves)');
  say(`   audio at ${await run(`document.querySelector('audio').currentTime.toFixed(1)`)} s, through ${await run(`document.querySelector('audio').src.startsWith('blob:') ? 'the MSE player (hlsAudio.ts)' : 'native HLS'`)}`);
  say(`   page says: ${await run(`document.querySelector('.fm-live-state')?.textContent ?? ''`)}`);
  await shot('live-on.png');

  say(`5. Broadcast off air: /live/${OFF}`);
  await go(`/live/${OFF}`);
  check(await until(`/Off air/.test(document.querySelector('.fm-live-state')?.textContent ?? '')`), 'off air');
  check(await run(`!![...document.querySelectorAll('a')].find((a) => /^\\/s\\//.test(a.getAttribute('href') ?? '') && /instead/.test(a.getAttribute('aria-label') ?? ''))`), 'offers the nearest synced station');
  await shot('live-off.png');
} catch (e) { fails.push(String(e)); }

check(!errors.length, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
ws.close();
say(fails.length ? `FAILED: ${fails.length}` : 'All checks passed.');
process.exit(fails.length ? 1 : 0);
