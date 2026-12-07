// nobon's LFOs, checked in a headless browser (Brave or Chrome, never brought forward): the kerek demo page, sound on,
// tikit's arp playing; an LFO added on Filter drop; the knob's ModMeter sampled for a few seconds (the modulated
// position must move, stay inside 0..1 and start from the knob, not jump); "Send as CV" on and off; Reduce Motion
// emulated (the meter and scope go still); screenshots, page errors, and the output level and largest sample step.
//   bun modules/fx/tools/nobon-lfo-check.ts [--url http://127.0.0.1:5847/modules/fx/demo.html] [--out <dir>]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const URL_ = arg('--url', 'http://127.0.0.1:5847/modules/fx/demo.html');
const OUT = arg('--out', join(process.env.TMPDIR ?? '/tmp', 'nobon-lfo-check'));
mkdirSync(OUT, { recursive: true });
const T0 = Date.now(); const say = (s: string) => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${s}`);

const BROWSERS = ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
const bin = BROWSERS.find(existsSync);
if (!bin) { say('No Chromium-family browser found.'); process.exit(1); }
const port = 9700 + Math.floor(Math.random() * 200);
say(`1. Starting ${bin.split('/').pop()} headless on port ${port}`);
const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(OUT, 'profile')}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio', '--window-size=1280,1600', 'about:blank'], { stdio: 'ignore' });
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
const pending = new Map<number, (v: { result?: any; error?: unknown }) => void>();
const pageErrors: string[] = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') pageErrors.push(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text).slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') pageErrors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(' ').slice(0, 300));
});
const cdp = (method: string, params: unknown = {}) => new Promise<{ result?: any; error?: unknown }>((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (expr: string) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.error || r.result?.exceptionDetails) throw new Error(JSON.stringify(r.error ?? r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
const shot = async (name: string) => { const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); writeFileSync(join(OUT, name), Buffer.from(r.result.data, 'base64')); say(`   screenshot ${join(OUT, name)}`); };
const click = (re: string) => run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.textContent)); b?.click(); return !!b; })()`);
// maia-ui's Toggle is a role="switch" button whose text is its label.
const toggle = (label: string) => run(`(() => { const el = [...document.querySelectorAll('[role="switch"]')].find((x) => (x.textContent ?? '').trim() === ${JSON.stringify(label)}); el?.click(); return !!el; })()`);
const meter = () => run(`(() => { const m = document.querySelector('[role="meter"][aria-label="Filter drop modulation"]'); return m ? { state: m.dataset.state, now: Number(m.getAttribute('aria-valuenow')), text: m.getAttribute('aria-valuetext') } : null; })()`);
const fails: string[] = [];
const check = (ok: boolean, what: string) => { say(`   ${ok ? 'ok' : 'FAIL'}: ${what}`); if (!ok) fails.push(what); };

try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  say(`2. Opening ${URL_}`);
  await cdp('Page.navigate', { url: URL_ });
  for (let i = 0; i < 60 && !(await click('^Start sound$')); i++) await Bun.sleep(500);
  for (let i = 0; i < 40 && !(await run('!!globalThis.__fxDemo')); i++) await Bun.sleep(250);
  check(await run('!!globalThis.__fxDemo'), 'sound started (the demo graph is up)');
  // The probe: peak and largest sample step at the engine's output.
  await run(`(() => { const a = globalThis.__fxDemo, an = a.ctx.createAnalyser(); an.fftSize = 32768; a.engine.analyser.connect(an);
    const buf = new Float32Array(an.fftSize); const st = globalThis.__probe = { peak: 0, step: 0, nan: 0 };
    setInterval(() => { an.getFloatTimeDomainData(buf); for (let i = 0; i < buf.length; i++) { const v = buf[i]; if (!Number.isFinite(v)) { st.nan++; continue; } st.peak = Math.max(st.peak, Math.abs(v)); if (i) st.step = Math.max(st.step, Math.abs(v - buf[i - 1])); } }, 200);
    return true; })()`);
  say('3. Playing the arp (key A held, latch on) and setting Filter drop to 40%');
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' })), 300); true`);
  await run(`globalThis.__fxDemo.stage.macro('filter-drop', 0.4); true`);
  // The page keeps its knob in React state: set it through the slider so the meter's base matches.
  await run(`(() => { const s = [...document.querySelectorAll('input[type="range"]')].find((x) => x.getAttribute('aria-label') === 'Filter drop'); if (!s) return false;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(s, '0.4'); s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await Bun.sleep(1500);
  const before = await meter();
  check(before?.state === 'off', `meter off before any LFO (${JSON.stringify(before)})`);
  say('4. Add LFO (triangle, 1 bar, depth 30%, fade 0.5 s), sampling the meter');
  check(await click('^Add LFO$'), 'Add LFO pressed');
  const samples: number[] = [];
  for (let i = 0; i < 40; i++) { const m = await meter(); if (m) samples.push(m.now); await Bun.sleep(100); }
  const first = samples[0] ?? -1;
  check(Math.abs(first - 40) <= 6, `starts at the knob, no jump on enable (first reading ${first}%)`);
  check(Math.max(...samples) - Math.min(...samples) >= 10, `the knob moves under the LFO (${Math.min(...samples)}% to ${Math.max(...samples)}%)`);
  check(samples.every((v) => v >= 0 && v <= 100), 'stays inside 0..100%');
  const m1 = await meter();
  check(m1?.state === 'moving', `meter says moving: ${m1?.text}`);
  check(await run(`!!document.querySelector('.lfo-scope-dot')`), 'scope shows a phase dot');
  await shot('lfo-on.png');
  say('5. Send as CV on for 2 s, then off');
  check(await toggle('Send as CV'), 'Send as CV switched on');
  await Bun.sleep(2000);
  check(await toggle('Send as CV'), 'Send as CV switched off');
  await Bun.sleep(800);
  say('6. LFO off: the depth fades out, the knob comes back');
  check(await toggle('LFO 1'), 'LFO 1 switched off');
  await Bun.sleep(1500);
  const off = await meter();
  check(off?.state === 'off' && Math.abs((off?.now ?? -1) - 40) <= 2, `back at the knob when off (${JSON.stringify(off)})`);
  say('7. Reduce Motion: LFO back on, the meter and scope go still');
  await toggle('LFO 1');
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await Bun.sleep(1500);
  const still = await meter();
  check(still?.state === 'still', `meter still under Reduce Motion (${still?.state})`);
  check(!(await run(`!!document.querySelector('.lfo-scope-dot')`)) && !(await run(`!!document.querySelector('.mod-meter-marker')`)), 'no moving dot or marker');
  await shot('reduce-motion.png');
  const probe = await run('globalThis.__probe');
  const db = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dB` : 'silent');
  say(`8. Output: peak ${db(probe.peak)}, largest sample step ${probe.step.toFixed(3)}, NaN samples ${probe.nan}`);
  check(probe.peak > 0, 'something played');
  check(probe.nan === 0, 'no NaN');
  if (pageErrors.length) say(`Page errors:\n${pageErrors.join('\n')}`);
  check(pageErrors.length === 0, 'no page errors');
} catch (e) {
  say(`FAIL: ${e instanceof Error ? e.message : String(e)}`);
  fails.push('the run threw');
} finally {
  writeFileSync(join(OUT, 'report.txt'), fails.length ? `FAIL\n${fails.join('\n')}` : 'ok');
  say(fails.length ? `${fails.length} failed` : 'All checks passed');
  process.exitCode = fails.length ? 1 : 0;
  ws.close(); close();
}
