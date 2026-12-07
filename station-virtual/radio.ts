#!/usr/bin/env bun
// A songs-only radio station: no page and no browser. Only your own cleared songs (the station feed's on-air list,
// after the rights gate in modules/broadcast/rights.ts), in rotation, each at its playback gain (about -14 LUFS), go
// through one long-running encoder as HLS (AAC 128 kb/s, 6 s fMP4 segments, index.m3u8) into data/broadcast/radio/<station>/.
//
//   bun station-virtual/radio.ts void-token                     test: local HLS only, until Ctrl-C
//   bun station-virtual/radio.ts void-token --seconds 600        test for ten minutes
//   bun station-virtual/radio.ts void-token --list               what is on air for it, nothing started
//   bun station-virtual/radio.ts void-token --live               also upload to R2 (needs the owner's go-live phrase,
//                                                                station.json radio.r2 on, and the Keychain item)
//
// Nothing on screen or in a log names a path or a file: titles only. A song marked "check rights" stays off until
// ticked on the dashboard; anything on Docs/never-distribute.txt is refused.
import '../modules/legacy/env'; // old codename names still work (retired 6 Dec 2026)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readConfig } from '../modules/broadcast/config';
import { hlsPcmArgs, pcmDecodeArgs } from '../modules/broadcast/ffmpeg';
import { Feed, tool, type Track } from '../modules/broadcast/feed';
import { RadioUploader, stationSlug, uploadPlan } from '../modules/broadcast/radio';
import { nextSlot, ROT_DEFAULTS } from '../modules/broadcast/rotation';
import { FfmpegSink } from '../modules/broadcast/sinks';
import { settings } from '../modules/settings';
import { buildHash, DATA, radioDir } from './ozo';

const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(n);
const val = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const say = (s: string) => console.log(`[radio] ${s}`);
const station = stationSlug(argv[0] ?? '');
if (!station) { say('usage: bun station-virtual/radio.ts <station> [--seconds N] [--list] [--live]'); process.exit(2); }
const live = flag('--live'), seconds = Number(val('--seconds') ?? 0);

const project = settings().project;
if (!project) { say('No project set (ozo settings): nothing to play.'); process.exit(1); }
const feed = new Feed(project);
say(`${station}: scanning the feed…`);
await feed.scan();
const songsOnly = { ...feed.cat.settings, fillMin: 0 };
const onAir = (): Track[] => feed.onAir().filter((t) => (t.seconds ?? 0) > 0);
const tracks = onAir();
const held = feed.list().filter((t) => !t.removed && !feed.eligible(t));
say(`${tracks.length} song${tracks.length === 1 ? '' : 's'} on air${held.length ? ` · ${held.length} held (${held.map((t) => `${t.title}: ${t.rights.status === 'check' ? 'check rights' : t.rights.status === 'refused' ? 'refused' : 'off'}`).join('; ')})` : ''}`);
for (const t of tracks) say(`  · ${t.title} (${Math.round(t.seconds! / 60)} min, ${t.gainDb >= 0 ? '+' : ''}${t.gainDb} dB)`);
if (flag('--list')) process.exit(0);
if (!tracks.length) { say('Nothing cleared for air: tick songs on the dashboard (Feed), or drop your own into Broadcast/Inbox. Nothing started.'); process.exit(1); }

const ffmpeg = tool('ffmpeg');
if (!ffmpeg) { say('ffmpeg is not installed.'); process.exit(1); }

// live: the same gate as run.ts live, typed by the owner at a terminal
const cfg = readConfig(), plan = uploadPlan(cfg);
if (live) {
  const hash = buildHash(), want = `live ${hash}`;
  if (!process.stdin.isTTY || !hash) { say('live needs a terminal and a git build: the owner types the go-live phrase themselves. Nothing started.'); process.exit(2); }
  if (!plan.enabled) { say(`R2: ${plan.why}. Nothing started.`); process.exit(2); }
  say(`This uploads ${station} to R2 from build ${hash} (${plan.why}). fm keeps it behind its PIN.`);
  const typed = (prompt(`Type "${want}" to go live, anything else stops:`) ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (typed !== want) { say('Stopped. Nothing was sent.'); process.exit(1); }
}

const dir = radioDir(station); mkdirSync(dir, { recursive: true });
let stopping = false;
const enc = new FfmpegSink(station, `radio ${station}`, ffmpeg, hlsPcmArgs({ dir }), () => [], {
  warn: (l) => say(`encoder: ${l}`),
  exit: (why) => { if (!stopping) { say(`${why}: stopping (the login item brings it back)`); void quit(3); } },
});
const up = live ? new RadioUploader(cfg, dir, station, { log: say }).start() : null;
say(`${live ? 'LIVE' : 'test'}: HLS (AAC 128k, 6 s fMP4, index.m3u8) in data/broadcast/radio/${station}/${live ? ' · uploading to R2' : ' · no upload'}`);

const status = join(DATA, `radio-${station}.json`);
let now: { title: string; started: number; seconds: number } | null = null, played = 0;
const writeStatus = () => { try { writeFileSync(status, JSON.stringify({ station, mode: live ? 'live' : 'test', updatedAt: Date.now(), now, played, encoder: enc.progress, upload: up ? { uploaded: up.uploaded, lastAt: up.lastAt, error: up.lastError } : null }, null, 1)); } catch { /* status only */ } };
const timer = setInterval(writeStatus, 2000);

let dec: ReturnType<typeof Bun.spawn> | null = null;
async function play() {
  let last: 'song' | 'generate' | null = null;
  while (!stopping) {
    const list = onAir();
    if (!list.length) { say('no song is on air any more: waiting a minute'); await Bun.sleep(60_000); continue; }
    // songs only: the rotation without Generate fills; once every song played within the window, the least recent one
    let slot = nextSlot(last, list.map((t) => ({ id: t.id, seconds: t.seconds!, favourite: t.favourite })), feed.cat.plays, Date.now(), { ...ROT_DEFAULTS, ...songsOnly });
    if (slot.kind !== 'song') {
      const lastPlay = new Map(feed.cat.plays.map((p) => [p.id, p.t]));
      const t = [...list].sort((a, b) => (lastPlay.get(a.id) ?? 0) - (lastPlay.get(b.id) ?? 0))[0];
      slot = { kind: 'song', id: t.id, seconds: t.seconds! };
    }
    const t = list.find((x) => x.id === (slot as { id: string }).id)!;
    now = { title: t.title, started: Date.now(), seconds: t.seconds! }; played++; last = 'song';
    say(`on air: ${t.title}`);
    feed.played(t.id);
    dec = Bun.spawn([ffmpeg!, ...pcmDecodeArgs(join(project!, t.rel), t.gainDb)], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
    for await (const chunk of dec.stdout as unknown as AsyncIterable<Uint8Array>) { if (stopping) break; enc.write(chunk); }
    const code = await dec.exited; dec = null;
    if (code !== 0 && !stopping) { say(`${t.title}: the decoder stopped (${code}); next song`); await Bun.sleep(1000); }
  }
}

async function quit(code = 0) {
  if (stopping) return; stopping = true;
  try { dec?.kill(); } catch { /* gone */ }
  up?.stop(); enc.stop(); clearInterval(timer); now = null; writeStatus();
  await Bun.sleep(2000);
  say(`stopped after ${played} song${played === 1 ? '' : 's'}`);
  process.exit(code);
}
process.on('SIGINT', () => void quit());
process.on('SIGTERM', () => void quit());
if (seconds > 0) setTimeout(() => void quit(), seconds * 1000);
void play();
