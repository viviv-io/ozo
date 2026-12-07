// Level check of the bass presets on the two Web Audio engines (wawaw, tabat), in headless Brave (or Chrome), never
// brought forward and muted. Needs ozo's dev server (bun run dev, default http://127.0.0.1:5847). For each preset it
// loads the engine in the page, plays B (MIDI 47) for 1.2 s and its octave for 0.3 s, and reads the engine's own
// analyser (after its limiter): peak, RMS and whether anything is not a number. Fails when a preset is silent (peak
// under -40 dBFS) or reaches full scale. Nobody has listened to these.
//   bun modules/synths/bass/check-browser.ts [--url http://127.0.0.1:5847] [--csv <file>]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const BASE = arg('--url', 'http://127.0.0.1:5847')!;
const CSV = arg('--csv');
const OUT = join(process.env.TMPDIR ?? '/tmp', 'bass-check-browser');
mkdirSync(OUT, { recursive: true });
const say = (s: string) => console.log(s);

const BROWSERS = ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
const bin = BROWSERS.find(existsSync);
if (!bin) { say('No Chromium-family browser found.'); process.exit(1); }
const port = 9500 + Math.floor(Math.random() * 200);
say(`▸ ${bin.split('/').pop()} headless on port ${port}`);
const proc = spawn(bin, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(OUT, 'profile')}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
process.on('exit', () => { try { proc.kill('SIGTERM'); } catch { /* gone */ } });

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
ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } });
const cdp = (method: string, params: unknown = {}) => new Promise<{ result?: any; error?: unknown }>((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (expr: string) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.error || r.result?.exceptionDetails) throw new Error(JSON.stringify(r.error ?? r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };

const ENGINES: Record<string, { page: string; module: string; cls: string }> = {
  'three-osc': { page: '/modules/synths/three-osc/demo.html', module: '/modules/synths/three-osc/engine.ts', cls: 'ThreeOscSynth' },
  wavetable: { page: '/modules/synths/wavetable/demo.html', module: '/modules/synths/wavetable/engine.ts', cls: 'WavetableSynth' },
};
const rows = ['instrument,preset,family,peak_db,rms_db,result'];
const fails: string[] = [];
try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  for (const [inst, e] of Object.entries(ENGINES)) {
    await cdp('Page.navigate', { url: BASE + e.page });
    for (let i = 0; i < 40 && (await run('document.readyState')) !== 'complete'; i++) await Bun.sleep(250);
    const names: { name: string; family: string }[] = await run(`(async () => { const m = await import('/modules/synths/bass/index.ts'); return m.BASS_BY_INSTRUMENT[${JSON.stringify(inst)}].map((p) => ({ name: p.name, family: p.family })); })()`);
    await run(`(async () => { const m = await import(${JSON.stringify(e.module)}); const s = globalThis.__bass = new m.${e.cls}(); s.start(); await s.ready; await s.context?.resume?.(); return true; })()`);
    for (const p of names) {
      const r: { peak: number; rms: number; nan: number } = await run(`(async () => {
        const s = globalThis.__bass; s.allOff?.(); await new Promise((r) => setTimeout(r, 400));
        s.loadPreset(${JSON.stringify(p.name)});
        const an = s.analyser, buf = new Float32Array(an.fftSize); const st = { peak: 0, sum: 0, n: 0, nan: 0 };
        const tick = setInterval(() => { an.getFloatTimeDomainData(buf); for (const v of buf) { if (!Number.isFinite(v)) { st.nan++; continue; } st.peak = Math.max(st.peak, Math.abs(v)); st.sum += v * v; st.n++; } }, 40);
        s.noteOn(47, 0.9); await new Promise((r) => setTimeout(r, 1200)); s.noteOff(47);
        s.noteOn(59, 0.9); await new Promise((r) => setTimeout(r, 300)); s.noteOff(59);
        await new Promise((r) => setTimeout(r, 400)); clearInterval(tick);
        return { peak: st.peak, rms: Math.sqrt(st.sum / Math.max(1, st.n)), nan: st.nan };
      })()`);
      const db = (v: number) => (v > 0 ? +(20 * Math.log10(v)).toFixed(1) : -200);
      const pk = db(r.peak), rm = db(r.rms);
      const bad = r.nan ? 'NaN' : r.peak >= 1 ? 'full scale' : pk < -40 ? 'silent' : '';
      if (bad) fails.push(`${inst} / ${p.name}: ${bad}`);
      say(`${bad ? '✗' : '✓'} ${inst.padEnd(9)} ${p.name.padEnd(22)} peak ${pk} dB, rms ${rm} dB (after the engine's limiter)`);
      rows.push([inst, JSON.stringify(p.name), p.family, pk, rm, bad || 'ok'].join(','));
    }
  }
} finally {
  ws.close();
  proc.kill('SIGTERM');
}
if (CSV) writeFileSync(CSV, rows.join('\n') + '\n');
say(fails.length ? `✗ ${fails.length} failed: ${fails.join('; ')}` : '✓ every Web Audio bass preset sounds and stays under full scale (nobody has listened yet)');
process.exit(fails.length ? 1 : 0);
