// punup's ear-proxy and eye check: one headless browser (Brave or Chrome, never brought forward), the standalone page
// with its test loop, every move punched in and out, a transition, back to dry; it measures level, peak, NaNs and the
// largest sample step (clicks) at punup's output, takes screenshots (desktop and phone), then closes the browser.
//   bun modules/mess/tools/check.ts [--url http://127.0.0.1:5847/modules/mess/demo.html] [--out <dir>]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const URL_ = arg('--url', 'http://127.0.0.1:5847/modules/mess/demo.html');
const OUT = arg('--out', join(process.env.TMPDIR ?? '/tmp', 'punup-check'));
mkdirSync(OUT, { recursive: true });
const T0 = Date.now(); const say = (s: string) => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${s}`);

const BROWSERS = ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
const bin = BROWSERS.find(existsSync);
if (!bin) { say('No Chromium-family browser found.'); process.exit(1); }
const port = 9300 + Math.floor(Math.random() * 400);
const profile = join(OUT, 'profile');
say(`1. Starting ${bin.split('/').pop()} headless on port ${port}`);
const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
const close = () => { try { proc.kill('SIGTERM'); } catch { /* gone */ } };
process.on('exit', close);

async function target(): Promise<string> {
  for (let i = 0; i < 50; i++) {
    try { const j = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[]; const p = j.find((x) => x.type === 'page'); if (p) return p.webSocketDebuggerUrl; } catch { /* starting */ }
    await Bun.sleep(200);
  }
  throw new Error('browser did not start');
}

const ws = new WebSocket(await target());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map<number, (v: { result?: unknown; error?: unknown }) => void>();
const pageErrors: string[] = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') pageErrors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`.slice(0, 300));
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text).slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) pageErrors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(' ').slice(0, 300));
});
const cdp = (method: string, params: unknown = {}) => new Promise<{ result?: any; error?: unknown }>((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (expr: string) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.error || r.result?.exceptionDetails) throw new Error(JSON.stringify(r.error ?? r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
const shot = async (name: string) => { await cdp('Page.bringToFront'); const r = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64')); say(`   screenshot ${join(OUT, name)}`); };

try {
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Log.enable');
  say(`2. Opening ${URL_}`);
  await cdp('Page.navigate', { url: URL_ });
  for (let i = 0; i < 60 && !(await run(`!![...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))`)); i++) await Bun.sleep(500);
  await run(`[...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))?.click(); true`);
  for (let i = 0; i < 60 && !(await run(`!!globalThis.__punup?.node`)); i++) { await Bun.sleep(250); if (i % 12 === 11) await run(`[...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))?.click(); true`); }
  const ok = await run(`!!globalThis.__punup?.node`);
  if (!ok) for (const m of ['/modules/mess/entry.tsx']) say(`   import ${m}: ${await run(`Promise.race([import('${m}').then(() => new Promise((r) => setTimeout(() => r('ok, root ' + document.getElementById('root').innerHTML.length), 3000)), (e) => String(e)), new Promise((r) => setTimeout(() => r('still loading after 8 s'), 8000))])`)}`);
  if (!ok) throw new Error(`punup did not attach. Page ${await run('location.href + " " + document.readyState + " html " + document.documentElement.outerHTML.length + " root " + (document.getElementById("root")?.innerHTML.length ?? -1)')} says: ${(await run('document.body.innerText')).slice(0, 300)} Errors: ${pageErrors.join(' | ')}`);
  // The probe: an analyser on punup's output, read often enough that its windows overlap (no sample unseen).
  const PROBE = `(() => {
    const p = globalThis.__punup, ctx = p.node.context, an = ctx.createAnalyser(); an.fftSize = 32768;
    let on = p.node; on.output.connect(an);
    const buf = new Float32Array(an.fftSize);
    const st = globalThis.__probe = { mark: 'dry', rows: {}, nan: 0, rebinds: 0 };
    setInterval(() => {
      // The bus may rebuild punup's insert (a fresh instance); follow the one the store drives.
      if (p.node && p.node !== on) { try { on.output.disconnect(an); } catch {} on = p.node; on.output.connect(an); st.rebinds++; }
      an.getFloatTimeDomainData(buf);
      let pk = 0, step = 0, s = 0;
      for (let i = 0; i < buf.length; i++) { const v = buf[i]; if (!Number.isFinite(v)) { st.nan++; continue; } pk = Math.max(pk, Math.abs(v)); s += v * v; if (i) step = Math.max(step, Math.abs(v - buf[i - 1])); }
      const r = st.rows[st.mark] ??= { peak: 0, step: 0, rms: 0, n: 0 };
      r.peak = Math.max(r.peak, pk); r.step = Math.max(r.step, step); r.rms += Math.sqrt(s / buf.length); r.n++;
    }, 200);
    return true; })()`;
  let reloads = 0;
  const ensure = async () => {
    if (await run(`!!globalThis.__probe && !!globalThis.__punup?.node`)) return;
    reloads++;
    for (let i = 0; i < 60 && !(await run(`!![...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))`)); i++) await Bun.sleep(500);
    await run(`[...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))?.click(); true`);
    for (let i = 0; i < 60 && !(await run(`!!globalThis.__punup?.node`)); i++) { await Bun.sleep(250); if (i % 12 === 11) await run(`[...document.querySelectorAll('button')].find(b => /Play the test loop/.test(b.textContent))?.click(); true`); }
    await run(PROBE);
  };
  await run(PROBE);
  const rows: Record<string, { peak: number; step: number; rms: number; n: number }> = {};
  let nan = 0;
  const collect = async () => {
    const p = await run(`globalThis.__probe ? JSON.parse(JSON.stringify(globalThis.__probe)) : null`) as { rows: typeof rows; nan: number } | null;
    if (!p) return;
    nan += p.nan;
    for (const [k, r] of Object.entries(p.rows)) { const o = rows[k] ??= { peak: 0, step: 0, rms: 0, n: 0 }; o.peak = Math.max(o.peak, r.peak); o.step = Math.max(o.step, r.step); o.rms += r.rms; o.n += r.n; }
    await run(`globalThis.__probe.rows = {}; globalThis.__probe.nan = 0`);
  };
  const mark = async (m: string) => { await collect(); await ensure(); await run(`globalThis.__probe.mark = ${JSON.stringify(m)}`); };
  say('3. Dry baseline, 3 s');
  await mark('dry'); await Bun.sleep(3000);
  await shot('desktop.png');
  const moves: string[] = await run(`Array.from(document.querySelectorAll('.punup-pad .hold-pad-label')).map((e) => e.textContent)`);
  say(`4. Every move: ${moves.length} pads`);
  const ids = ['repeat', 'triplet', 'low', 'high', 'echo', 'verb', 'reverse', 'gate', 'crush', 'wash', 'loop', 'stop', 'spin', 'half', 'tapeRev', 'scrub'];
  for (const mv of ids) {
    await mark(`${mv}:engage`); await run(`globalThis.__punup.press(${JSON.stringify(mv)})`); await Bun.sleep(700);
    await mark(`${mv}:held`); await Bun.sleep(1500);
    if (mv === 'repeat') await shot('held-repeat.png');
    await mark(`${mv}:release`); await run(`globalThis.__punup.release(${JSON.stringify(mv)})`); await Bun.sleep(900);
    await mark(`${mv}:after`); await Bun.sleep(600);
  }
  say('5. Two at once (repeat over a low sweep), then back to dry');
  await mark('stack'); await run(`globalThis.__punup.press('low'); globalThis.__punup.press('repeat')`); await Bun.sleep(2000);
  await mark('dry-button'); await run(`globalThis.__punup.dry()`); await Bun.sleep(1500);
  say('6. A transition: drop slam over 1 bar, and riding the riser by hand');
  await run(`globalThis.__punup.setTransition('drop-slam'); globalThis.__punup.setBars(1); globalThis.__punup.launch()`);
  await mark('transition'); await Bun.sleep(5000);
  await run(`globalThis.__punup.setTransition('riser'); globalThis.__punup.ride(0.8)`); await mark('ride'); await Bun.sleep(1500);
  await run(`globalThis.__punup.ride(0)`); await mark('end'); await Bun.sleep(1500);
  await collect();
  const probe = { rows, nan };
  const db = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dB` : 'silent');
  const dry = probe.rows.dry!;
  const lines = Object.entries(probe.rows).map(([k, r]) => `${k.padEnd(18)} peak ${db(r.peak).padStart(9)}  rms ${db(r.rms / Math.max(1, r.n)).padStart(9)}  largest step ${r.step.toFixed(3)}${r.step > dry.step * 1.5 ? '  << above 1.5x the dry loop\'s' : ''}`);
  const report = [`punup headless check, ${new Date().toISOString()}`, `NaN samples seen: ${probe.nan}`, `Page reloads during the run (hot updates from other work): ${reloads}`, `Ceiling: -1 dBFS (0.891). Highest peak: ${db(Math.max(...Object.values(probe.rows).map((r) => r.peak)))}`, '', ...lines].join('\n');
  writeFileSync(join(OUT, 'report.txt'), report);
  say(report);
  if (pageErrors.length) say(`Page errors and warnings:\n${pageErrors.join('\n')}`);
  say('7. Phone size (390 x 844)');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await Bun.sleep(1200);
  let shotDone = false;
  await Promise.race([shot('phone.png').then(() => { shotDone = true; }), Bun.sleep(20000).then(() => { if (!shotDone) say('   phone screenshot timed out'); })]);
} catch (e) {
  say(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  ws.close(); close();
  say('8. Browser closed');
}
