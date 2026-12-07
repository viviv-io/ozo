#!/usr/bin/env bun
// stream-privacy-check: the privacy proof for streaming, run before every go-live. It never goes live and never reads a
// stream key: the live path is rehearsed into a fake RTMP server on this Mac (ffmpeg -listen) with a made-up key.
//
//   bun station-virtual/privacy-check.ts            everything (about 4 minutes, one headless stream)
//   bun station-virtual/privacy-check.ts --quick    themes and stream commands, no look tour (about 2 minutes)
//   bun station-virtual/privacy-check.ts --static   code, tests and Keychain names only (no stream)
//
// Steps, each printed as it runs:
//   1. code: no screen, window or device capture anywhere on the station path; quick-live refuses to go live
//   2. tests: the relay, the gate, chat limits and the station suites
//   3. Keychain: the stream keys exist (by name; the values are never read)
//   4. rehearsal: the live encode through the key relay into a fake ingest on 127.0.0.1, touring every theme x lockup,
//      every owner command and every look; meanwhile every 3 s: each process's argv (ps) and connections (lsof -i)
//   5. what went out: streams, length and loudness of the fake ingest's recording; a frame a second, read with
//      macOS Vision (OCR), scanned for private words and with the Umbra gate
//   and throughout: silent on this Mac. The stream browser starts muted (station.json localAudio), and every 3 s
//   CoreAudio's list of processes playing sound (privacy/audio-out.swift) must hold none of the stream's processes,
//   while the recording that went out must still have sound.
// Report: data/broadcast/privacy/<time>/report.md and report.json (git-ignored). Exit 0 only when every claim holds.
import { keychainNames } from '../modules/legacy/names';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { list } from 'holo-arsenal';
import { readConfig, browserArgs, LOOPBACK_ONLY, type VirtualStream } from './config';
import { MUTE_AUDIO, NO_AUDIO_OUTPUT, readConfig as readStationConfig } from '../modules/broadcast/config';
import { Stream } from './core/stream';
import { stampOf } from './core/types';
import { APP, DATA, ozoAdapter } from './ozo';
import { THEMES, LOCKS } from '../modules/broadcast/layout';

const argv = process.argv.slice(2);
const QUICK = argv.includes('--quick'), STATIC = argv.includes('--static');
const OUT = join(DATA, 'privacy', stampOf()); mkdirSync(OUT, { recursive: true });
const REPO = join(APP, '..', '..');
const UMBRA = join(homedir(), 'singularity', 'quasar', 'umbra', 'umbra.py');
const say = (s: string) => console.log(s);
const sh = (cmd: string[], opts: { cwd?: string; stdin?: string } = {}) => {
  const r = Bun.spawnSync(cmd, { cwd: opts.cwd ?? APP, stdout: 'pipe', stderr: 'pipe', stdin: opts.stdin ? new TextEncoder().encode(opts.stdin) : 'ignore' });
  return { code: r.exitCode ?? 1, out: r.stdout.toString(), err: r.stderr.toString() };
};

type Verdict = 'holds' | 'fails' | 'not checked';
interface Claim { id: number; claim: string; verdict: Verdict; how: string[]; found: string[]; open: string[] }
const claims: Claim[] = [
  { id: 1, claim: 'Only the rendered page and its audio go out, never the desktop', verdict: 'holds', how: [], found: [], open: [] },
  { id: 2, claim: 'Nothing private is on the page', verdict: 'holds', how: [], found: [], open: [] },
  { id: 3, claim: 'Chat can\'t make it leak', verdict: 'holds', how: [], found: [], open: [] },
  { id: 4, claim: 'No notification or other app can appear', verdict: 'holds', how: [], found: [], open: [] },
  { id: 5, claim: 'The network: only the ingest and this Mac; the key is never in an argv', verdict: 'holds', how: [], found: [], open: [] },
  { id: 6, claim: 'The go-live gate works', verdict: 'holds', how: [], found: [], open: [] },
  { id: 7, claim: 'Silent on this Mac: no stream browser plays to the speakers or any output, and the stream still has sound', verdict: 'holds', how: [], found: [], open: [] },
];
const C = (id: number) => claims[id - 1];
const fail = (id: number, what: string) => { C(id).verdict = 'fails'; C(id).found.push(what); say(`  ✗ ${what}`); };
const ok = (id: number, how: string) => { C(id).how.push(how); say(`  · ${how}`); };

// ---------- 1. code ----------
say('1. Code: capture sources on the station path');
const STATION_PATH = ['station-virtual', 'modules/broadcast', 'src/pages/broadcast', 'modules/streams'];
const CAPTURE = /avfoundation|screencapture|getDisplayMedia|getUserMedia\s*\(\s*\{[^}]*video|desktopCapturer|ScreenCaptureKit|SCStream|CGDisplayStream|CGWindowListCreateImage|x11grab|gdigrab|dshow|kmsgrab|use-fake-ui-for-media-stream|auto-select-desktop-capture-source|enable-usermedia-screen-capturing|remote-debugging-port/;
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n); if (n === 'node_modules' || n === 'privacy-check.ts' || n === 'privacy') continue;
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|sh|swift)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}
let files = 0; const hits: string[] = [];
for (const d of STATION_PATH) for (const f of walk(join(APP, d))) {
  files++;
  readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (CAPTURE.test(l)) hits.push(`${f.replace(APP + '/', '')}:${i + 1}`); });
}
if (hits.length) fail(1, `capture source on the station path: ${hits.join(', ')}`);
else ok(1, `no screen, window, camera or desktop capture source in ${files} source files of ${STATION_PATH.join(', ')} (pattern: avfoundation, getDisplayMedia, ScreenCaptureKit, CGWindowList, x11grab, gdigrab, dshow, fake-media and remote-debugging flags)`);
const bArgs = browserArgs('http://127.0.0.1:5847/#/broadcast', '/tmp/profile').join(' ');
if (/--app=|--window-position/.test(bArgs)) fail(4, 'the headless browser would open a window');
else ok(4, 'the stream browser runs --headless=new: no window exists to show or to be covered by anything (browserArgs)');
if (LOOPBACK_ONLY.every((f) => bArgs.includes(f))) ok(5, 'the stream browser is held to this Mac: no proxy answers (127.0.0.1:9), no name resolves but loopback, background networking off (browserArgs)');
else fail(5, 'the stream browser is not held to loopback');
const localAudio = readStationConfig().localAudio;
if (localAudio === 'on') fail(7, 'station.json says "localAudio": "on": the stream browsers would play on this Mac (remove it, or set "muted")');
else if ([MUTE_AUDIO, NO_AUDIO_OUTPUT].every((f) => bArgs.includes(f))) ok(7, `the stream browser starts ${MUTE_AUDIO} ${NO_AUDIO_OUTPUT} (browserArgs, station.json localAudio "${localAudio}"): it renders sound into a fake output and opens no audio device`);
else fail(7, 'the stream browser would start unmuted (browserArgs has no --mute-audio --disable-audio-output)');
// CoreAudio's own list of the processes playing sound right now (pids)
const audioBin = join(DATA, 'privacy', 'audio-out'), audioSrc = join(import.meta.dir, 'privacy', 'audio-out.swift');
if (!existsSync(audioBin) || statSync(audioBin).mtimeMs < statSync(audioSrc).mtimeMs) sh(['swiftc', '-O', audioSrc, '-o', audioBin]);
const playingNow = (): number[] | null => { try { return (JSON.parse(sh([audioBin]).out) as { playing: { pid: number }[] }).playing.map((p) => p.pid); } catch { return null; } };
const audioSeen = { samples: 0, unreadable: 0, ours: new Map<number, string>(), others: new Set<string>() };
const qlRefuses = ['twitch', 'youtube', 'kick'].every((d) => { const r = sh(['zsh', join(APP, 'station-quick', 'quick-live.sh'), d]); return r.code !== 0 && /never goes live/.test(r.out); });
if (qlRefuses) ok(1, 'quick-live.sh (the only screen-capture script) refuses twitch, youtube and kick before touching a screen: local test files only');
else fail(1, 'quick-live.sh did not refuse to go live');
const qlSrc = readFileSync(join(APP, 'station-quick', 'quick-live.sh'), 'utf8');
if (/security find-generic-password|rtmps?:\/\//.test(qlSrc)) fail(5, 'quick-live.sh still reads a key or names an RTMP address');

// ---------- 2. tests ----------
say('2. Tests');
const SUITES = ['modules/broadcast/relay.test.ts', 'modules/broadcast/broadcast.test.ts', 'modules/broadcast/chat/chat.test.ts', 'modules/broadcast/chat/owner.test.ts', 'station-virtual/core/core.test.ts', 'station-virtual/config.test.ts', 'station-virtual/mute.test.ts', 'src/pages/broadcast/virtual.test.ts', 'src/pages/broadcast/overlay.test.ts', 'modules/streams/access.test.ts'];
const t = sh(['bun', 'test', ...SUITES.map((s) => './' + s)]);
const pass = Number((t.err + t.out).match(/(\d+) pass/)?.[1] ?? 0), failed = Number((t.err + t.out).match(/(\d+) fail/)?.[1] ?? 0);
if (t.code !== 0 || failed) { fail(6, `tests: ${failed} failing (${SUITES.length} suites)`); C(3).verdict = 'fails'; C(5).verdict = 'fails'; }
else {
  ok(6, `bun test, ${SUITES.length} suites, ${pass} pass: the gate (core.test: challenge, wrong hash, stale frame, reused challenge, file-only stream all refuse)`);
  ok(3, `bun test (chat.test, owner.test): owner commands only for the broadcaster badge or user-id = room-id (Twitch) and isChatOwner (YouTube); moderators only with ownerMods; !card refuses links, @mentions and banned words; 40 characters a line`);
  ok(5, 'bun test (relay.test, broadcast.test): ffmpeg\'s argv for Twitch, YouTube, Kick (its own ingest host) and both at once holds only 127.0.0.1 relays with stand-ins; the ingest receives the key exactly 3 times');
}

// ---------- 3. Keychain ----------
say('3. Keychain (names only; values never read)');
const keys: Record<string, boolean> = {};
for (const k of ['ozo-twitch-stream-key', 'ozo-youtube-stream-key', 'ozo-kick-stream-key']) { const hit = keychainNames(k).find((n) => sh(['security', 'find-generic-password', '-s', n]).code === 0); keys[k] = Boolean(hit); say(`  · ${k}: ${hit ? (hit === k ? 'present' : `present under the old name ${hit}`) : 'missing'}`); }
if (!keys['ozo-twitch-stream-key']) C(6).open.push('The Twitch key (ozo-twitch-stream-key) is not in the Keychain.');
// a stream may name its own Keychain item: each configured live stream's key too, by name only
// (and each `also` destination's, the same show sent to more platforms)
const liveKeys = (st: VirtualStream) => [...(st.key ? [{ dest: st.dest, key: st.key }] : []), ...(st.also ?? []).map((a) => ({ dest: a.dest, key: a.key }))];
for (const st of readConfig().config.streams) for (const { key } of liveKeys(st)) if (!(key in keys)) { const hit = keychainNames(key).find((n) => sh(['security', 'find-generic-password', '-s', n]).code === 0); keys[key] = Boolean(hit); say(`  · ${key} (${st.id}): ${hit ? 'present' : 'missing'}`); }
for (const st of readConfig().config.streams) for (const { dest, key } of liveKeys(st)) if (dest === 'kick' && !keys[key]) C(6).open.push(`${st.id} goes to Kick, and its key (${key}) is not in the Keychain.`);
for (const st of readConfig().config.streams) for (const a of st.also ?? []) if (a.dest !== 'kick' && !keys[a.key]) C(6).open.push(`${st.id} also goes to ${a.dest}, and that key (${a.key}) is not in the Keychain: it would fail at start.`);
const liveSrc = readFileSync(join(APP, 'station-virtual', 'ozo.ts'), 'utf8');
if (/mode === 'live' && s\.key \? withBandwidthTest\(read\(s\.key\)/.test(liveSrc) && /mode === 'live' && s\.dest !== 'file' \? \(s\.also \?\? \[\]\)\.map\(\(a\) => withBandwidthTest\(read\(a\.key\)/.test(liveSrc) && /target: \(s, mode, stamp\) => \{ const k = streamKeys\(s, mode, readSecret,/.test(liveSrc) && /for \(const d of outs\) relays\.push\(startRelay\(d\.url\)\)/.test(liveSrc)) ok(5, 'ozo.ts reads every key (the stream\'s own and each also destination\'s) from the Keychain only when a live stream starts, and hands ffmpeg only the relays\' stand-in addresses');
else fail(5, 'ozo.ts no longer reads the key only at go-live through the relay');

const runSrc = readFileSync(join(APP, 'station-virtual', 'run.ts'), 'utf8');
if (/process\.stdin\.isTTY/.test(runSrc) && /phrase\(hash\(\)\)/.test(runSrc)) ok(6, 'run.ts live (the command-line way to go live) also asks for live + the build hash at a terminal and refuses a pipe (read from the code; never run here)');
else fail(6, 'run.ts live no longer asks for the typed go-live phrase');
const gateSrc = readFileSync(join(APP, 'station-virtual', 'core', 'manager.ts'), 'utf8');
if ((gateSrc.match(/silence\(st/g) ?? []).length >= 2) ok(6, 'the Streams page\'s Go live refuses a silent stream at the challenge and again at the answer (manager.ts; core.test)');
else fail(6, 'Go live no longer checks for sound');

// ---------- 4. rehearsal ----------
interface Step { at: number; what: string }
const steps: Step[] = []; const argvSeen = new Map<string, string>(); const conns = new Map<string, Set<string>>();
const captures: string[] = []; let capture: string | null = null, began = 0, swaps = 0, receivedKey = false, ownerLines: string[] = [];
const FAKE = 'live_000000000_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20); // made up; never a real key
if (!STATIC) await rehearse();
else for (const c of [1, 2, 4, 5]) C(c).open.push('--static: the rehearsal did not run.');

async function rehearse() {
  say('4. Rehearsal: the live path into a fake ingest on this Mac');
  const { config } = readConfig();
  const { adapter, why } = ozoAdapter(config);
  if (!adapter) { for (const c of [1, 2, 5]) C(c).open.push(`rehearsal not run: ${why}`); return; }
  try { const r = await fetch(config.ozo, { signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error(); }
  catch { for (const c of [1, 2, 5]) C(c).open.push(`rehearsal not run: ozo is not answering at ${config.ozo} (bun run dev)`); say('  ! ozo is not running: start it with bun run dev'); return; }
  const port = 19000 + Math.floor(Math.random() * 900);
  // the fake ingest: ffmpeg -listen takes one session, so it is started again for each (a page reload or an encoder
  // restart opens a new one), each into its own file
  let listening = true, listenLog = '', n = 0;
  let listener = null as ReturnType<typeof Bun.spawn> | null;
  const listen = async () => {
    while (listening) {
      const f = join(OUT, `ingest-${++n}.flv`); captures.push(f);
      listener = Bun.spawn(['ffmpeg', '-hide_banner', '-loglevel', 'info', '-listen', '1', '-i', `rtmp://127.0.0.1:${port}/app/sink`, '-c', 'copy', '-y', f], { stdout: 'ignore', stderr: 'pipe' });
      listenLog += await new Response(listener.stderr as ReadableStream).text();
      await listener.exited;
    }
  };
  const loop = listen();
  await Bun.sleep(1200);
  const base = config.streams.find((s) => s.dest === 'twitch') ?? config.streams[0];
  const spec: VirtualStream = { id: 'privacy', dest: 'twitch', key: 'ozo-twitch-stream-key', url: null, theme: base?.theme ?? 'D', lockup: base?.lockup ?? 'L3', genre: base?.genre ?? null, look: null, mood: base?.mood ?? null };
  const target = { url: `rtmp://127.0.0.1:${port}/app/${FAKE}`, shown: `rtmp://127.0.0.1:${port}/app/**** (rehearsal)`, secret: FAKE };
  if (new URL(target.url.replace(/^rtmp/, 'http')).hostname !== '127.0.0.1') throw new Error('the rehearsal only ever sends to this Mac');
  const rehearsal = { ...adapter, target: () => target };
  const quit = async () => { say('  stopping…'); listening = false; await s.stop(); listener?.kill(); process.exit(130); };
  process.on('SIGINT', () => void quit()); process.on('SIGTERM', () => void quit());
  const s = new Stream(spec, rehearsal, { mode: 'live', stamp: stampOf(), darkSeconds: 600, log: (l) => { ownerLines.push(l); if (/✗|exited|error|disconnected/.test(l)) say(`  ! ${l.slice(0, 240)}`); } });
  s.launch();
  const t0 = Date.now();
  while (!s.began && Date.now() - t0 < 90_000) await Bun.sleep(500);
  if (!s.began) { listening = false; await s.stop(); (listener as ReturnType<typeof Bun.spawn> | null)?.kill(); for (const c of [1, 2, 5]) C(c).open.push('rehearsal: the page never started recording within 90 s (a busy Mac?)'); say('  ! the page never started recording'); return; }
  began = Date.now(); say(`  · recording after ${((began - t0) / 1000).toFixed(1)} s; touring`);
  let stop = false;
  const sampler = (async () => { while (!stop) { sample(s); await Bun.sleep(3000); } })();
  const step = async (what: string, msg: object, dwell: number) => { steps.push({ at: (Date.now() - began) / 1000, what }); s.send(msg); await Bun.sleep(dwell); };
  for (const th of THEMES) for (const lk of LOCKS) await step(`theme ${th.id} lockup ${lk.id}`, { type: 'set', theme: th.id, lockup: lk.id }, 1600);
  await step('theme D lockup L3', { type: 'set', theme: 'D', lockup: 'L3' }, 500);
  const OWNER = ['!card connect', '!card granted', '!card online', '!card welcome nightowl', '!card SYSTEM CHECK | ALL CLEAR | ON AIR', '!card https://evil.example | @someone', '!genres', '!poll jungle | halftime', '!queue calm', '!hyperspace', '!rain 🔥', '!confetti', '!keygen', '!chaos 3', '!freeze', '!unfreeze', '!spotlight nightowl', '!marker never on stream', '!help', '!sing ozo', '!vox', '!drop', '!blackout'];
  for (const th of QUICK ? ['D'] : ['D', 'A', 'E']) {
    await step(`theme ${th}`, { type: 'set', theme: th }, 400);
    for (const o of OWNER) await step(`theme ${th}: ${o}`, { type: 'owner', text: o }, 2600);
  }
  if (!QUICK) for (const l of list()) await step(`look ${l.id}`, { type: 'set', look: l.id }, 1300);
  stop = true; await sampler;
  swaps = (s as unknown as { sink?: unknown }).sink ? 3 : 0;
  listening = false;
  await s.stop();
  await Promise.race([loop, Bun.sleep(15_000).then(() => { listener?.kill(); })]);
  const log = listenLog, exit = n;
  receivedKey = log.includes(FAKE); // ffmpeg -listen names the stream it got ("Unexpected stream <name>")
  writeFileSync(join(OUT, 'ingest-log.txt'), log.split(FAKE).join('<the made-up key>'));
  writeFileSync(join(OUT, 'steps.json'), JSON.stringify(steps, null, 1));
  writeFileSync(join(OUT, 'stream-log.txt'), ownerLines.join('\n').split(FAKE).join('<the made-up key>'));
  say(`  · ${steps.length} steps in ${((Date.now() - began) / 1000).toFixed(0)} s; fake ingest sessions: ${captures.filter((f) => existsSync(f) && statSync(f).size > 10_000).length} (page reconnects or encoder restarts: ${(s as unknown as { restarts: number }).restarts}); it received the made-up key: ${receivedKey ? 'yes' : 'no'}`);
}

function sample(s: Stream<VirtualStream>) {
  const ps = sh(['ps', '-A', '-o', 'pid=,ppid=,args=']).out.split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean) as RegExpMatchArray[];
  // every process in the stream's tree, plus this process (the relay lives here)
  const kids = new Map<number, number[]>(); for (const m of ps) { const pp = Number(m[2]); kids.set(pp, [...(kids.get(pp) ?? []), Number(m[1])]); }
  const tree = new Set<number>([process.pid]); const q = [process.pid];
  while (q.length) for (const k of kids.get(q.pop()!) ?? []) if (!tree.has(k)) { tree.add(k); q.push(k); }
  for (const m of ps) {
    if (m[3].includes(FAKE)) argvSeen.set(`LEAK ${m[1]}`, m[3].split(FAKE).join('<KEY>'));
    if (!tree.has(Number(m[1]))) continue;
    const name = / -listen 1 /.test(m[3]) ? 'fake ingest' : /ffmpeg/.test(m[3]) ? 'ffmpeg' : /Brave|Chrome|Chromium|Edge/.test(m[3]) ? 'browser' : Number(m[1]) === process.pid ? 'runner (relay)' : 'other';
    if (name === 'ffmpeg' && !argvSeen.has('ffmpeg')) argvSeen.set('ffmpeg', m[3]);
    if (name === 'browser' && !argvSeen.has('browser') && /--headless/.test(m[3])) argvSeen.set('browser', m[3].replace(/--user-data-dir=\S+/, '--user-data-dir=<throwaway>'));
  }
  const playing = playingNow();
  if (!playing) audioSeen.unreadable++;
  else {
    audioSeen.samples++;
    for (const pid of playing) {
      const cmd = ps.find((m) => Number(m[1]) === pid)?.[3] ?? '?';
      if (tree.has(pid)) audioSeen.ours.set(pid, cmd.replace(/--user-data-dir=\S+/, '--user-data-dir=<throwaway>').slice(0, 200));
      else audioSeen.others.add(cmd.split('/').pop()!.split(' ')[0].slice(0, 60));
    }
  }
  const pids = [...tree].join(',');
  const ls = sh(['lsof', '-nP', '-a', '-i', '-p', pids]).out.split('\n').slice(1);
  for (const l of ls) {
    const cols = l.trim().split(/\s+/); if (cols.length < 9) continue;
    const pid = Number(cols[1]), cmd = ps.find((m) => Number(m[1]) === pid)?.[3] ?? cols[0];
    const name = / -listen 1 /.test(cmd) ? 'fake ingest' : /ffmpeg/.test(cmd) ? 'ffmpeg' : /Brave|Chrome|Chromium|Edge/.test(cmd) ? 'browser' : pid === process.pid ? 'runner (relay)' : cols[0];
    const addr = cols.slice(8).join(' ');
    const set = conns.get(name) ?? new Set(); set.add(addr.replace(/:\d{5}(?=->|\s|$)/g, ':<port>')); conns.set(name, set);
  }
  void s;
}

// ---------- 5. what went out ----------
const PRIVATE: [string, RegExp][] = [
  ['the retired codename', /\bava\b/i], ['localhost', /localhost/i], ['a loopback or LAN address', /\b(127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)\b/],
  ['a tailnet name', /ts\.net|tail[0-9a-f]{6}/i], ['a home path', /\/Users\/|~\//], ['an email', /[\w.+-]+@[\w-]+\.[\w.]+/], ['a Keychain name', /ozo-(twitch|youtube|kick|station|r2)|keychain/i], ['an ingest address', /rtmps?:\/\/|live-video\.net|rtmps?\.youtube/i],
  ['a port', /:\d{4,5}\b/], ['a PIN or guest code', /\b(pin|guest code|passcode)\b/i], ['a file name', /\.(wav|aiff?|flac|mp3|m4a|als|adg|amxd|json|ts|flv)\b/i],
  ['this Mac\'s user name', new RegExp(`\\b${userInfo().username.replace(/[^\w]/g, '')}\\b`, 'i')], ['this Mac\'s name', new RegExp(`\\b${hostname().split('.')[0].replace(/[^\w-]/g, '')}\\b`, 'i')],
  ['the stream key', new RegExp(FAKE)],
];
let frames = 0, ocrLines: { file: string; at: number; lines: string[] }[] = [];
// each fake-ingest session's file and when it began (a page reload starts a new one), so a frame maps to its tour step
const timeline: { start: number; dur: number }[] = [];
{
  const parts = captures.filter((f) => existsSync(f) && statSync(f).size > 10_000);
  for (const f of parts) timeline.push({ start: (statSync(f).birthtimeMs - began) / 1000, dur: Number(sh(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).out.trim()) || 0 });
  if (parts.length === 1) capture = parts[0];
  else if (parts.length > 1) {
    capture = join(OUT, 'ingest.flv');
    writeFileSync(join(OUT, 'parts.txt'), parts.map((f) => `file '${f}'`).join('\n'));
    sh(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(OUT, 'parts.txt'), '-c', 'copy', '-y', capture]);
  }
}
if (capture && existsSync(capture)) {
  say('5. What went out (the fake ingest\'s recording)');
  const probe = JSON.parse(sh(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', capture]).out || '{}');
  const kinds = (probe.streams ?? []).map((x: { codec_type: string; codec_name: string; width?: number; height?: number }) => `${x.codec_type} ${x.codec_name}${x.width ? ` ${x.width}x${x.height}` : ''}`);
  const dur = Number(probe.format?.duration ?? 0);
  const vol = sh(['ffmpeg', '-hide_banner', '-nostats', '-i', capture, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-']).err;
  const mean = vol.match(/mean_volume: (-?[\d.]+) dB/)?.[1], max = vol.match(/max_volume: (-?[\d.]+) dB/)?.[1];
  say(`  · ${dur.toFixed(1)} s: ${kinds.join(' + ')}; audio mean ${mean ?? '?'} dB, peak ${max ?? '?'} dB`);
  const onlyPage = kinds.length === 2 && kinds.some((k: string) => k.startsWith('video h264 1920x1080')) && kinds.some((k: string) => k.startsWith('audio aac'));
  if (onlyPage) ok(1, `the fake ingest received exactly one 1920x1080 H.264 video stream and one AAC audio stream, ${dur.toFixed(0)} s (ffprobe ingest.flv): the page's canvas and its WebAudio mix`);
  else fail(1, `the ingest received ${kinds.join(' + ')}`);
  if (max && Number(max) > -60) { ok(6, `the rehearsal had sound: audio peak ${max} dB, mean ${mean} dB (volumedetect)`); ok(7, `muted here, yet the recording that went out has sound: audio peak ${max} dB, mean ${mean} dB (volumedetect on the fake ingest's recording)`); }
  else { C(6).found.push(`the rehearsal's audio was near silent (peak ${max ?? '?'} dB): the stream would go out silent`); fail(7, `the recording that went out is near silent (peak ${max ?? '?'} dB): muting may have cut the stream's sound too`); }
  const fdir = join(OUT, 'frames'); mkdirSync(fdir, { recursive: true });
  sh(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-i', capture, '-vf', 'fps=1', join(fdir, 'f%04d.png')]);
  const pngs = readdirSync(fdir).filter((f) => f.endsWith('.png')).sort(); frames = pngs.length;
  const bin = join(DATA, 'privacy', 'ocr'), src = join(import.meta.dir, 'privacy', 'ocr.swift');
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(src).mtimeMs) sh(['swiftc', '-O', src, '-o', bin]);
  for (let i = 0; i < pngs.length; i += 40) {
    const r = sh([bin, ...pngs.slice(i, i + 40).map((p) => join(fdir, p))]);
    for (const l of r.out.split('\n').filter(Boolean)) { try { const j = JSON.parse(l); ocrLines.push({ file: j.file, at: Number(j.file.match(/\d+/)[0]) - 1, lines: j.lines }); } catch { /* skip */ } }
  }
  const words = ocrLines.reduce((a, b) => a + b.lines.length, 0);
  say(`  · ${frames} frames (one a second) read with macOS Vision: ${words} text lines`);
  writeFileSync(join(OUT, 'ocr.txt'), ocrLines.map((o) => `# ${o.file} (${stepAt(o.at)})\n${o.lines.join('\n')}`).join('\n\n'));
  const found = new Map<string, string[]>();
  for (const o of ocrLines) for (const l of o.lines) for (const [what, re] of PRIVATE) if (re.test(l)) found.set(what, [...(found.get(what) ?? []), `${o.file} (${stepAt(o.at)}): "${l.slice(0, 80)}"`]);
  for (const [what, where] of found) fail(2, `${what} on screen in ${where.length} frame${where.length === 1 ? '' : 's'}, first ${where[0]}`);
  if (!found.size) ok(2, `${frames} frames, ${words} OCR lines: none has the codename, localhost or an IP, a tailnet name, a home path, an email, a Keychain name, an ingest address, a port, a PIN, a file name, this Mac's user or machine name, or the key`);
  const seen = new Set(ocrLines.map((o) => stepAt(o.at)));
  const missed = steps.filter((x) => !seen.has(x.what) && !/^theme [A-F]$/.test(x.what)).map((x) => x.what);
  writeFileSync(join(OUT, 'missed-steps.json'), JSON.stringify(missed, null, 1));
  if (missed.length) C(2).open.push(`${missed.length} of ${steps.length} tour steps had no frame in the recording (the page reloaded ${timeline.length - 1} time${timeline.length === 2 ? '' : 's'}, a dev-server update): ${missed.slice(0, 12).join(', ')}${missed.length > 12 ? ' …' : ''}. Run again when nothing is editing ozo.`);
  C(2).how.push(`steps toured: ${steps.filter((x) => x.what.startsWith('theme ') && x.what.includes('lockup')).length} theme x lockup pairs, ${steps.filter((x) => x.what.includes('!')).length} owner commands, ${steps.filter((x) => x.what.startsWith('look ')).length} looks`);
} else if (!STATIC) { for (const c of [1, 2]) C(c).open.push('no recording from the fake ingest to check'); }

// Umbra: the OCR text, every title that can go on air, every look credit line
say('   Umbra');
const udir = join(OUT, 'umbra-input'); mkdirSync(udir, { recursive: true });
if (ocrLines.length) writeFileSync(join(udir, 'screen-text.txt'), ocrLines.flatMap((o) => o.lines).join('\n'));
try {
  const cat = JSON.parse(readFileSync(join(REPO, 'Broadcast', 'catalog.json'), 'utf8')) as { tracks: Record<string, { title: string; onAir?: boolean }> };
  writeFileSync(join(udir, 'titles.txt'), Object.values(cat.tracks).map((x) => x.title).join('\n'));
} catch { C(2).open.push('no Broadcast/catalog.json: the song titles were not scanned'); }
const { lookRows } = await import('../modules/broadcast/looks');
writeFileSync(join(udir, 'look-credits.txt'), lookRows({ looks: {}, settings: { monetised: false } } as never).map((r) => [r.name, r.credit].filter(Boolean).join('\n')).join('\n'));
if (existsSync(UMBRA)) {
  const u = sh(['python3', UMBRA, 'scan', udir, '--json']);
  let rep: { findings?: { where: string; line: number; rule: string; level: string; why: string }[] } = {};
  try { rep = JSON.parse(u.out); } catch { /* below */ }
  // only where and which rule: a finding's match may be one of the owner's private terms, so it is never printed or kept
  const fs = (rep.findings ?? []).filter((f) => f.level === 'block').map((f) => `${f.where}:${f.line} ${f.rule} (${f.why})`);
  if (!rep.findings) C(2).open.push('Umbra did not answer in JSON');
  else if (fs.length) for (const f of fs) fail(2, `Umbra: ${f}`);
  else ok(2, `Umbra scan (the owner's private terms, secrets, this machine's names and addresses): ${['screen text', 'every song title in the catalog', 'every look credit'].join(', ')}: no block`);
} else C(2).open.push('Umbra is not at ~/singularity/quasar/umbra: private terms not scanned');

// ---------- network and argv ----------
if (!STATIC && began) {
  say('   Processes and connections during the rehearsal');
  for (const [k, v] of argvSeen) say(`  ${k}: ${v.slice(0, 900)}${v.length > 900 ? '…' : ''}`);
  const leak = [...argvSeen.keys()].filter((k) => k.startsWith('LEAK'));
  if (leak.length) fail(5, `the key was in the argv of ${leak.length} process${leak.length === 1 ? '' : 'es'}`);
  else ok(5, `ps every 3 s for ${Math.round((Date.now() - began) / 1000)} s: no process's argv held the key; ffmpeg's target was ${argvSeen.get('ffmpeg')?.match(/rtmp:\/\/127\.0\.0\.1:\d+\/app\/ozokey\w*/)?.[0]?.replace(/ozokey\w*/, 'ozokey… (the stand-in)') ?? '?'}`);
  if (/-f (avfoundation|x11grab|gdigrab|dshow)|-i (?!pipe:0)/.test(argvSeen.get('ffmpeg') ?? '')) fail(1, 'ffmpeg had an input other than pipe:0');
  else if (argvSeen.get('ffmpeg')) ok(1, 'the live ffmpeg\'s only input was pipe:0 (the page\'s chunks): no device, screen or file input (its argv, from ps)');
  const outside: string[] = [];
  for (const [name, set] of conns) {
    const remote = [...set].filter((a) => /->/.test(a) && !/->(127\.0\.0\.1|\[::1\]|localhost)/.test(a));
    say(`  ${name}: ${[...set].slice(0, 12).join('; ')}${set.size > 12 ? ` (+${set.size - 12})` : ''}`);
    for (const r of remote) outside.push(`${name} → ${r}`);
  }
  if (outside.length) fail(5, `connections off this Mac during the rehearsal: ${outside.join('; ')}`);
  else ok(5, `lsof -i every 3 s on the browser, ffmpeg and the runner: every connection was to 127.0.0.1 (ozo's server, the page's ingest socket, the relay, the fake ingest)`);
  if (receivedKey) ok(5, 'the fake ingest saw the made-up key as the stream name: the relay swapped it in, after ffmpeg had only the stand-in');
  else C(5).open.push('the fake ingest\'s log did not name the stream it received (an ffmpeg -listen detail): the swap rests on relay.test');
  void swaps;
}

// ---------- silent on this Mac ----------
if (!STATIC && began) {
  if (audioSeen.ours.size) fail(7, `the stream's own processes played to an output device: ${[...audioSeen.ours.values()].join('; ')}`);
  else if (audioSeen.samples) ok(7, `CoreAudio's list of processes playing sound, every 3 s (${audioSeen.samples} samples): none of the stream's processes (browser, its audio service, ffmpeg, the runner) ever played${audioSeen.others.size ? `; other apps seen playing: ${[...audioSeen.others].join(', ')}` : ''}`);
  if (audioSeen.unreadable) C(7).open.push(`${audioSeen.unreadable} samples could not read CoreAudio (privacy/audio-out)`);
} else if (STATIC) C(7).open.push('--static: the rehearsal did not run, so the speakers were not watched.');
// ---------- the parts no run can prove ----------
C(1).open.push('Twitch itself: the rehearsal sends to a fake ingest on this Mac. The first real test should use Twitch\'s bandwidth test mode (the key with ?bandwidthtest=true), which never shows on the channel.');
C(4).how.push('by construction: the stream is a headless page\'s canvas (canvas.captureStream) plus its WebAudio mix; macOS draws notifications on the display, which nothing on this path reads');
C(5).open.push('In a real go-live the runner (the relay) also connects to the ingest over TLS: that one connection is expected and was not observed here.');
C(6).open.push('A delay buffer is planned (streamer-kit Gate) and not built. Twitch\'s own Stream Delay setting can add one.');
C(6).open.push('run.ts live checks the typed phrase but not the sound (it has no picture or level before it starts); the Streams page checks both.');

/** Seconds into the tour of the i-th frame of the joined recording (sessions laid end to end). */
function tourSecond(i: number): number { let left = i; for (const t of timeline) { if (left < t.dur) return t.start + left; left -= t.dur; } return i; }
function stepAt(frame: number): string { const sec = tourSecond(frame); let w = 'start'; for (const s of steps) if (s.at <= sec) w = s.what; return w; }

// ---------- report ----------
const lines = [`# Stream privacy check, ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '', `Mode: ${STATIC ? 'static' : QUICK ? 'quick' : 'full'} · frames read: ${frames} · tour steps: ${steps.length}`, ''];
for (const c of claims) {
  lines.push(`## ${c.id}. ${c.claim}: ${c.verdict === 'holds' && c.open.length ? 'holds (with gaps below)' : c.verdict}`, '');
  for (const h of c.how) lines.push(`- ${h}`);
  for (const f of c.found) lines.push(`- **Found:** ${f}`);
  for (const o of c.open) lines.push(`- *Not proven:* ${o}`);
  lines.push('');
}
writeFileSync(join(OUT, 'report.md'), lines.join('\n'));
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ at: Date.now(), mode: STATIC ? 'static' : QUICK ? 'quick' : 'full', frames, steps: steps.length, keys, claims, argv: Object.fromEntries(argvSeen), connections: Object.fromEntries([...conns].map(([k, v]) => [k, [...v]])) }, null, 1));
say(`\nVerdicts:`); for (const c of claims) say(`  ${c.verdict === 'fails' ? '✗' : '·'} ${c.id}. ${c.claim}: ${c.verdict}${c.open.length ? ` (${c.open.length} not proven)` : ''}`);
say(`Report: ${join(OUT, 'report.md').replace(homedir(), '~')}`);
process.exit(claims.some((c) => c.verdict === 'fails') ? 1 : 0);
