#!/usr/bin/env bun
// The virtual station: each stream renders in its own headless browser (the broadcast page with the stream's own
// theme, lockup and genre), and the page's own MediaRecorder (canvas.captureStream plus its stream mix) sends chunks
// over a loopback WebSocket to one ffmpeg per stream. No screen capture, no audio device, no window.
//
//   bun station-virtual/run.ts serve                          the stream manager on 127.0.0.1:5849 (the Streams page drives it)
//   bun station-virtual/run.ts test [ids...] [--seconds 60]   local FLV files in data/broadcast/virtual/ (default)
//        --encode                                              encode as live would (platform bitrate caps) into the file
//   bun station-virtual/run.ts plan                           what would run, nothing started
//   bun station-virtual/run.ts scan [--headful]               every look on air: does each one draw? (--headful: an off-screen window, to compare)
//   bun station-virtual/run.ts live [ids...] --live           RTMP to each stream's platform (needs the owner's yes)
//        --bandwidth-test                                      Twitch's test mode: the ingest takes it, the channel never shows it
//
// Config: ~/.config/ozo/virtual.json (see streams.example.json). ozo must be running (bun run dev).
// Keys come only from the Keychain, by service name, and are never printed, logged or written; ffmpeg's output is
// redacted before it is shown. The status for the dashboard goes to data/broadcast/virtual.json.
import '../modules/legacy/env'; // old codename names still work (retired 6 Dec 2026)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainRtmp, shownUrl } from '../modules/broadcast/ffmpeg';
import { configFile, dark, DARK, DARK_SECONDS, DEFAULT_URL, encoding, findBrowser, readConfig, type VirtualStream } from './config';
import { Manager } from './core/manager';
import { Stream } from './core/stream';
import { gpuBusy, sh, stampOf, treeUsage, type Mode, type VirtualStatus } from './core/types';
import { APP, buildHash, DATA, OUT, ozoAdapter, ozoStore, STATUS } from './ozo';

const argv = process.argv.slice(2);
const cmd = (argv[0] ?? 'test') as 'test' | 'live' | 'plan' | 'scan' | 'serve';
const flag = (n: string) => argv.includes(n);
const val = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const ids = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--seconds' && all[i - 1] !== '--port');
const seconds = Number(val('--seconds') ?? (cmd === 'test' ? 60 : cmd === 'scan' ? 600 : 0));

const say = (s: string) => console.log(s);
if (!['test', 'live', 'plan', 'scan', 'serve'].includes(cmd)) { say('usage: bun station-virtual/run.ts serve|test|plan|scan|live [ids...] [--seconds N]'); process.exit(2); }
if (cmd === 'live' && !flag('--live')) { say('live sends to the platforms: it needs --live as well (and the owner\'s yes on this exact build). Nothing started.'); process.exit(2); }
// the same gate as the Streams page: the owner types live and the build hash himself, at a terminal (never piped)
if (cmd === 'live') {
  const { phrase } = await import('./core/gate');
  const { buildHash: hash } = await import('./ozo');
  const want = phrase(hash());
  if (!process.stdin.isTTY || !hash()) { say('live needs a terminal and a git build: the owner types the go-live phrase himself. Nothing started.'); process.exit(2); }
  if (flag('--bandwidth-test')) {
    const ids0 = argv.slice(1).filter((a) => !a.startsWith('--'));
    for (const s of readConfig().config.streams.filter((x) => !ids0.length || ids0.includes(x.id))) {
      const real = [...new Set([s.dest, ...(s.also ?? []).map((a) => a.dest)].filter((d) => d !== 'twitch' && d !== 'file'))];
      if (real.length) say(`! ${s.id}: the bandwidth test is Twitch's only: its ${real.join(' and ')} destination${real.length === 1 ? '' : 's'} would go out for real.`);
    }
  }
  say(`This sends to the platforms from build ${hash()}${flag('--bandwidth-test') ? ' (Twitch bandwidth test: the channel never shows it)' : ''}. Run \`bun station-virtual/privacy-check.ts\` first.`);
  const typed = (prompt(`Type "${want}" to go live, anything else stops:`) ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (typed !== want) { say('Stopped. Nothing was sent.'); process.exit(1); }
}

const { config, problems, found } = readConfig();
for (const p of problems) say(`! ${p}`);
if (!found) say(`No config at ${configFile().replace(process.env.HOME ?? '~', '~')}: copy station-virtual/streams.example.json there${cmd === 'serve' ? ', or add streams on the Streams page' : ''}.`);
const ps = () => sh(['ps', '-A', '-o', 'pid=,ppid=,%cpu=,rss=']);
const gpuNow = () => gpuBusy(sh(['ioreg', '-r', '-d', '1', '-c', 'IOAccelerator']));
mkdirSync(OUT, { recursive: true });

// ---------- serve: the stream manager ----------
if (cmd === 'serve') {
  const port = Number(val('--port') ?? process.env.OZO_STREAMS_PORT ?? 5849);
  const { adapter, why } = ozoAdapter(config, flag('--encode'));
  const m = new Manager<VirtualStream>({
    adapter, why: why ?? undefined, store: ozoStore(), build: buildHash, darkSeconds: DARK_SECONDS, log: say,
    usage: (pids) => { const t = pids.some((p) => p.length) ? ps() : ''; return pids.map((p) => (p.length ? treeUsage(t, p) : { cpu: 0, rssMB: 0 })); },
    gpu: gpuNow,
  });
  const server = Bun.serve({ hostname: '127.0.0.1', port, idleTimeout: 60, fetch: (req) => m.handle(req) });
  say(`Stream manager on http://127.0.0.1:${server.port} (loopback only) · ${why ?? `${adapter!.browser.split('/').pop()} headless`} · build ${buildHash() || 'unknown'}`);
  // the Broadcast dashboard's card reads this file too
  const timer = setInterval(() => {
    const r = m.rows(); const live = r.rows.filter((x) => x.status);
    const st: VirtualStatus = { updatedAt: Date.now(), mode: live.some((x) => x.status!.mode === 'live') ? 'live' : 'test', running: live.length > 0, gpu: r.gpu, streams: live.map((x) => x.status!) };
    try { writeFileSync(STATUS, JSON.stringify(st, null, 1)); } catch { /* the card goes stale */ }
  }, 2000);
  const quit = async () => { clearInterval(timer); say('Stopping every stream…'); await m.stopAll(); server.stop(true); process.exit(0); };
  process.on('SIGINT', () => void quit());
  process.on('SIGTERM', () => void quit());
} else {
  await once();
}

// ---------- test, scan, live and plan: one run from the command line ----------
async function once() {
  const streams: VirtualStream[] = cmd === 'scan' ? [{ id: 'scan', dest: 'file', key: null, url: null, theme: 'D', lockup: 'L3', genre: null, look: null, mood: null }] : config.streams.filter((s) => !ids.length || ids.includes(s.id));
  if (!streams.length) { say('No streams to run.'); process.exit(found ? 1 : 0); }
  if (cmd === 'plan') {
    const browser = findBrowser(config);
    say(`browser: ${browser ? browser.split('/').pop() : 'none found'} · ffmpeg: ${Bun.which('ffmpeg') ? 'yes' : 'no'} · ozo: ${config.ozo}`);
    for (const s of streams) for (const d of s.dest === 'file' ? [] : [{ dest: s.dest, url: s.url }, ...(s.also ?? [])]) { const w = plainRtmp(d.url ?? DEFAULT_URL[d.dest] ?? ''); if (w) say(`! ${s.id}: ${w}`); }
    for (const s of streams) say(`- ${s.id}: theme ${s.theme}, lockup ${s.lockup}, genre ${s.genre ?? 'rotation'}${s.mood ? `, mood ${s.mood}` : ''}${s.look ? `, look ${s.look}` : ''} → ${s.dest}${s.key ? ` (key: Keychain ${s.key})` : ''}${(s.also ?? []).map((a) => `\n    also → ${a.dest} (key: Keychain ${a.key}${a.url ? `, ${shownUrl(a.url)}` : ''})`).join('')}\n    test: ${encoding(s, 'test', flag('--encode')).label}\n    live: ${encoding(s, 'live').label}`);
    process.exit(0);
  }
  const { adapter, why } = ozoAdapter(config, flag('--encode'), { bandwidthTest: flag('--bandwidth-test') });
  if (!adapter) { say(why!); process.exit(1); }
  try { const r = await fetch(config.ozo, { signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error(String(r.status)); }
  catch { say(`ozo isn't answering at ${config.ozo}: start it with \`bun run dev\` in ozo.`); process.exit(1); }

  const stamp = stampOf(), mode: Mode = cmd === 'live' ? 'live' : 'test';
  let runs: Stream<VirtualStream>[];
  try {
    runs = streams.map((s) => new Stream(s, adapter, {
      mode, stamp, darkSeconds: DARK_SECONDS, headful: flag('--headful'), scan: cmd === 'scan', extra: cmd === 'scan' ? { scan: '1' } : undefined, log: (l) => say(`  ${l}`),
      onEvent: (kind, msg) => {
        if (kind === 'scan') { try { const x = JSON.parse(msg); runs[0].pics.push({ look: String(x.id), luma: Number(x.holoLuma), spread: Number(x.holoSpread) }); say(`  ${dark(Number(x.holoLuma), Number(x.holoSpread)) ? '✗' : '·'} ${x.id} ${x.holoLuma}±${x.holoSpread}`); } catch { /* skip */ } }
        else if (kind === 'scan-done') void scanDone();
      },
    }));
  } catch (e) { say((e as Error).message); process.exit(1); }
  say(`${mode === 'test' ? 'Test' : 'LIVE'}: ${runs.length} stream${runs.length === 1 ? '' : 's'}${seconds ? ` for ${seconds} s` : ' until Ctrl-C'} · ${adapter.browser.split('/').pop()} headless`);
  for (const r of runs) r.launch();

  const gpus: number[] = [];
  let running = true;
  const write = (final = false) => {
    const t = ps(), gpu = gpuNow();
    if (gpu !== null && !final) gpus.push(gpu);
    const st: VirtualStatus = { updatedAt: Date.now(), mode, running: running && !final, gpu, streams: runs.map((r) => { const u = treeUsage(t, r.pids); if (!final && r.began) r.samples.push(u); return r.status(u); }) };
    try { writeFileSync(STATUS, JSON.stringify(st, null, 1)); } catch { /* the dashboard just goes stale */ }
    return st;
  };
  let tick = 0;
  const timer = setInterval(() => {
    const st = write();
    if (++tick % 5 === 0) say(st.streams.map((s) => `  ${s.id}: ${s.state} · page ${s.pageFps ?? '—'} fps · enc ${s.encFps ?? '—'} fps ×${s.speed ?? '—'} · in ${(s.kbps / 1000).toFixed(1)} → out ${s.outKbps === null ? '—' : (s.outKbps / 1000).toFixed(1)} Mb/s · audio ${s.audioDb ?? '—'} dB · holo ${s.look ?? '—'} luma ${s.holoLuma ?? '—'}±${s.holoSpread ?? '—'} · CPU ${s.cpu}%`).join('\n') + (st.gpu !== null ? `\n  GPU (whole machine) ${st.gpu}%` : ''));
  }, 2000);

  const finish = async () => {
    if (!running) return; running = false; clearInterval(timer);
    await Promise.all(runs.map((r) => r.stop()));
    write(true);
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
    say('\nSummary (averages while recording):');
    for (const r of runs) if (r.swapped.length || r.failed) say(`✗ ${r.s.id}: ${r.failed ?? ''}${r.swapped.length ? `${r.failed ? '; ' : ''}swapped off ${r.swapped.join(', ')} (near black headless)` : ''}`);
    for (const r of runs) if (cmd !== 'scan') say(`- ${r.s.id}: CPU ${avg(r.samples.map((x) => x.cpu)) ?? '—'}% · memory ${avg(r.samples.map((x) => x.rssMB)) ?? '—'} MB · restarts ${r.restarts}${r.file ? ` · ${r.file.replace(APP + '/', '')}` : ''}`);
    if (gpus.length) say(`- GPU (whole machine): ${avg(gpus)}% average, ${Math.max(...gpus)}% peak`);
    process.exit(runs.some((r) => r.failed) ? 3 : 0);
  };
  process.on('SIGINT', () => void finish());
  process.on('SIGTERM', () => void finish());
  if (seconds > 0) setTimeout(() => void finish(), seconds * 1000);

  // ---------- scan: which looks draw headless ----------
  async function scanDone() {
    const r = runs[0], last = new Map<string, { luma: number; spread: number }>();
    for (const p of r.pics) last.set(p.look, { luma: p.luma, spread: p.spread }); // the last reading of each look
    const rows = [...last.entries()].sort((a, b) => a[1].luma - b[1].luma);
    const bad = rows.filter(([, v]) => dark(v.luma, v.spread));
    say(`\nScanned ${rows.length} looks (Holo layer only; dark below luma ${DARK.luma} and spread ${DARK.spread}):`);
    for (const [id, v] of rows) say(`${dark(v.luma, v.spread) ? '✗' : '·'} ${id.padEnd(28)} luma ${String(v.luma).padStart(5)} ±${v.spread}`);
    say(bad.length ? `\n${bad.length} look${bad.length === 1 ? '' : 's'} drew next to nothing headless: ${bad.map(([id]) => id).join(', ')}` : '\nEvery look drew something.');
    try { writeFileSync(join(DATA, 'virtual-scan.json'), JSON.stringify({ at: Date.now(), floor: DARK, looks: Object.fromEntries(rows) }, null, 1)); } catch { /* report only */ }
    await finish();
  }
}
