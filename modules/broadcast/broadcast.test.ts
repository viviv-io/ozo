import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { list, originOf } from 'holo-arsenal';
import { alerts, climb } from './alerts';
import { allowed, readConfig } from './config';
import { RunningCredits } from './credits';
import { EventLog } from './events';
import { Feed, loudnessGain, nameHints, parseEbur128, wavSeconds } from './feed';
import { backoff, canCopy, flvArgs, hlsArgs, inputOf, parseProgress, redact, rtmpUrl, shownUrl, teeArgs, TWITCH_RTMPS } from './ffmpeg';
import { readSecret } from './keychain';
import { lookRows } from './looks';
import { creditWatermark, lookClass, lookOnAir, neverMatch, parseNever, poolVerdict, safeTitle, songVerdict } from './rights';
import { freshMinutes, nextSlot, pickSong, ROT_DEFAULTS } from './rotation';
import { Station, type PageConn } from './station';
import type { Sink } from './sinks';
import { uploadPlan, uploadSegments } from './radio';

const tmp = () => mkdtempSync(join(tmpdir(), 'ozo-bc-'));
const KEY = 'abcd-efgh-ijkl-mnop-qrst';

// ---------- ffmpeg ----------
test('video args: re-encode WebM with the hardware encoder at 1080p30, 6 Mb/s, a keyframe every 2 s', () => {
  const a = flvArgs({ input: 'webm' }, 'rtmp://x/live2/k');
  const s = a.join(' ');
  expect(s).toContain('-f matroska -i pipe:0');
  expect(s).toContain('-c:v h264_videotoolbox');
  expect(s).toContain('scale=1920:1080');
  expect(s).toContain('-b:v 6000k');
  expect(a[a.indexOf('-g') + 1]).toBe('60');
  expect(s).toContain('-c:a aac -b:a 160k');
  expect(a.slice(-3)).toEqual(['-flvflags', 'no_duration_filesize', 'rtmp://x/live2/k']);
  expect(s).not.toContain('thread_queue_size'); // an output option in ffmpeg 9: it broke input parsing
});
test('H.264 in MP4 passes through; anything else is re-encoded', () => {
  expect(canCopy('video/mp4;codecs=avc1.640028,mp4a.40.2')).toBe(true);
  expect(canCopy('video/webm;codecs=vp9,opus')).toBe(false);
  expect(inputOf('video/mp4;codecs=avc1')).toBe('mp4');
  const a = flvArgs({ input: 'mp4', copyVideo: true }, '/tmp/x.flv');
  expect(a.join(' ')).toContain('-c:v copy');
  expect(a.join(' ')).not.toContain('videotoolbox');
  expect(flvArgs({ input: 'webm', copyVideo: true }, '/tmp/x.flv').join(' ')).toContain('h264_videotoolbox');
});
test('radio: audio only, AAC, 6 s HLS segments in the folder', () => {
  const s = hlsArgs({ input: 'webm', dir: '/r' }).join(' ');
  expect(s).toContain('-map 0:a:0 -vn');
  expect(s).toContain('-hls_time 6');
  expect(s).toContain('-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4');
  expect(s).toContain('/r/seg-%06d.m4s');
  expect(s.endsWith('/r/index.m3u8')).toBe(true);
});
test('the key is redacted everywhere it could show', () => {
  const url = rtmpUrl('rtmp://a.rtmp.youtube.com/live2/', KEY);
  expect(url).toBe(`rtmp://a.rtmp.youtube.com/live2/${KEY}`);
  expect(shownUrl('rtmp://a.rtmp.youtube.com/live2')).toBe('rtmp://a.rtmp.youtube.com/live2/****');
  expect(redact(`[flv] Failed to open ${url}`, [KEY])).not.toContain(KEY);
  expect(redact(`connect to ${url} failed`)).not.toContain(KEY);       // even without being told the key
  expect(redact(`error ${KEY} here`, [KEY])).toBe('error **** here');
});
test('progress blocks parse; backoff grows to a minute', () => {
  const p = parseProgress('frame=900\nfps=30.0\nbitrate=6123.4kbits/s\ndrop_frames=2\nspeed=1.01x\nout_time_us=30000000\nprogress=continue\n');
  expect(p).toMatchObject({ frame: 900, fps: 30, kbps: 6123.4, drop: 2, speed: 1.01, outSeconds: 30, state: 'continue' });
  expect(backoff(0, () => 0.5)).toBe(1000);
  expect(backoff(3, () => 0.5)).toBe(8000);
  expect(backoff(20, () => 0.5)).toBe(60000);
});

// ---------- secrets ----------
test('Keychain: read on demand, null when missing, never thrown', () => {
  expect(readSecret('x', () => ({ code: 0, out: 'sekret\n' }))).toBe('sekret');
  expect(readSecret('x', () => ({ code: 44, out: '' }))).toBeNull();
  expect(readSecret('x', () => { throw new Error('no'); })).toBeNull();
});

// ---------- rights ----------
const NEVER = `# c\nPack/Third-party/**  # third-party racks\n~/Samples/**  # sample libraries\n**/Maker - *.adg  # maker racks\n`;
test('never-distribute globs: project-relative, home, and anywhere', () => {
  const r = parseNever(NEVER, '/h', '/p');
  expect(neverMatch('/p/Pack/Third-party/a.wav', r)?.why).toBe('third-party racks');
  expect(neverMatch('/h/Samples/Splice/x.wav', r)?.why).toBe('sample libraries');
  expect(neverMatch('/anything/Maker - Growl.adg', r)?.why).toBe('maker racks');
  expect(neverMatch('/p/Songs/Mine/mine.wav', r)).toBeNull();
});
test('songs: all samples his is ok; third-party or unknown is check; no provenance depends on the source', () => {
  expect(songVerdict({ samples: [{ own: true }, { rights: 'yours' }] }, { requireProvenance: true }).status).toBe('ok');
  const c = songVerdict({ samples: [{ own: true }, { own: false, library: 'Splice' }, { own: false, rights: 'unknown' }] }, { requireProvenance: true });
  expect(c.status).toBe('check'); expect(c.why).toContain('Splice 1'); expect(c.why).toContain('unknown 1');
  expect(songVerdict({ song: 'x' }, { requireProvenance: true }).status).toBe('check');
  expect(songVerdict(null, { requireProvenance: true }).status).toBe('check');
  expect(songVerdict(null, { requireProvenance: false }).status).toBe('ok');
});
test('pool: a library sample is refused, his own recording is ok, unclear is refused', () => {
  expect(poolVerdict({ origin: 'library', licence: 'LANDR royalty-free' }).status).toBe('refused');
  expect(poolVerdict({ origin: 'own', licence: '' }).status).toBe('ok');
  expect(poolVerdict({ origin: '', licence: '' }).status).toBe('refused');
});
test('overlay titles carry no paths, extensions or names', () => {
  expect(safeTitle('/Users' + '/someone/Music/Night Drive (master).wav', ['someone'])).toBe('Night Drive');
  expect(safeTitle('Songs/Song Two/Song Two (seed 1) (master).wav')).toBe('Song Two');
  expect(safeTitle('')).toBe('Untitled');
});

// ---------- looks ----------
test('look classes: original, open, needs your OK, none', () => {
  expect(lookClass({ licence: 'original', author: 'viviv' }).cls).toBe('original');
  expect(lookClass({ licence: 'MIT', author: 'A' }).cls).toBe('open');
  expect(lookClass({ licence: 'CC-BY-4.0', author: 'A' }).cls).toBe('open');
  const nc = lookClass({ licence: 'CC-BY-NC-4.0', author: 'A' });
  expect([nc.cls, nc.nc, nc.defaultOn]).toEqual(['needs-ok', true, false]);
  expect(lookClass({ licence: 'CC-BY-SA-4.0', author: 'A' }).cls).toBe('needs-ok');
  expect(lookClass({ licence: 'unknown', author: 'A' }).cls).toBe('none');
  expect(lookClass({ licence: 'MIT', author: '' }).cls).toBe('none');
  expect(lookClass(null).cls).toBe('none');
  // NC never on air while monetised, even when the owner turned it on; none can never be turned on
  expect(lookOnAir(nc, true, true)).toBe(false);
  expect(lookOnAir(nc, true, false)).toBe(true);
  expect(lookOnAir(lookClass(null), true, false)).toBe(false);
});
test('every Holo look has a licence entry, and every third-party one a full credit line', () => {
  const defs = list();
  expect(defs.length).toBeGreaterThanOrEqual(54);
  for (const d of defs) {
    const o = originOf(d);
    expect(o, `${d.id} has no credits.json entry`).toBeTruthy();
    expect(o!.licence, `${d.id} has no licence`).toBeTruthy();
    expect(lookClass(o).cls, `${d.id} has no usable licence`).not.toBe('none');
    if (o!.licence !== 'original') {
      const line = creditWatermark(d.name, o)!;
      expect(line, d.id).toContain(d.name);
      expect(line, d.id).toContain(o!.licence);
      expect(line.split(' · ').length, `${d.id} credit misses author or source`).toBeGreaterThanOrEqual(4);
    }
  }
  const rows = lookRows({ looks: {}, settings: { monetised: true } as never });
  expect(rows.filter((r) => r.onAir).length).toBe(rows.filter((r) => r.cls === 'original' || r.cls === 'open').length);
  expect(rows.find((r) => r.id === 'simplex-aurora')?.credit).toBe('Simplex aurora · Ian McEwan, Ashima Arts · MIT · github.com/ashima/webgl-noise');
});

// ---------- feed ----------
test('loudness gain: to -14 LUFS, never past -1 dBTP', () => {
  expect(loudnessGain(-9.14, -1.02)).toBe(-4.9);
  expect(loudnessGain(-20, -3)).toBe(2);          // ceiling-limited: +6 wanted, +2 allowed
  expect(loudnessGain(-20, -10)).toBe(6);
  expect(loudnessGain(null, null)).toBe(0);
  expect(loudnessGain(-60, -50)).toBe(12);        // capped
});
test('ebur128 summary and name hints parse', () => {
  const t = 'noise\n[Parsed_ebur128_0] Summary:\n\n  Integrated loudness:\n    I:         -11.2 LUFS\n    Threshold: -21.5 LUFS\n\n  True peak:\n    Peak:       -0.8 dBFS\n';
  expect(parseEbur128(t)).toEqual({ lufs: -11.2, truePeak: -0.8 });
  expect(nameHints('Night Drive 170bpm F#m.wav')).toEqual({ bpm: 170, key: 'F# minor' });
  expect(nameHints('Plain.wav')).toEqual({ bpm: null, key: null });
});
function wav(file: string, seconds: number) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  writeFileSync(file, b);
}
test('ingest: inbox is his and on air; renders follow provenance; never-distribute is refused; demos stay off', async () => {
  const root = tmp(), home = tmp();
  mkdirSync(join(root, 'Broadcast', 'Inbox'), { recursive: true }); mkdirSync(join(root, 'Docs'));
  mkdirSync(join(root, 'Songs', 'Mine'), { recursive: true }); mkdirSync(join(root, 'Songs', 'Borrowed', 'Demo'), { recursive: true });
  mkdirSync(join(root, 'Broadcast', 'Inbox', 'Third-party'), { recursive: true });
  writeFileSync(join(root, 'Docs', 'never-distribute.txt'), 'Broadcast/Inbox/Third-party/**  # not mine\n');
  wav(join(root, 'Broadcast', 'Inbox', 'Night Drive 170bpm.wav'), 2);
  wav(join(root, 'Broadcast', 'Inbox', 'Third-party', 'Loop.wav'), 1);
  wav(join(root, 'Songs', 'Mine', 'Mine (master).wav'), 1); wav(join(root, 'Songs', 'Mine', 'Mine.wav'), 1);
  writeFileSync(join(root, 'Songs', 'Mine', 'provenance.json'), JSON.stringify({ samples: [{ own: true }] }));
  writeFileSync(join(root, 'Songs', 'Mine', 'spec.json'), JSON.stringify({ title: 'Mine For Real', bpm: 145, key: 'B minor' }));
  wav(join(root, 'Songs', 'Borrowed', 'Borrowed.wav'), 1); wav(join(root, 'Songs', 'Borrowed', 'Demo', 'Borrowed demo.wav'), 1);
  writeFileSync(join(root, 'Songs', 'Borrowed', 'provenance.json'), JSON.stringify({ samples: [{ own: false, library: 'Splice' }] }));
  mkdirSync(join(root, 'Songs', 'Sketches')); wav(join(root, 'Songs', 'Sketches', 'deep-dub.wav'), 1); wav(join(root, 'Songs', 'Sketches', 'foot_work.wav'), 1);
  writeFileSync(join(root, 'Songs', 'Sketches', 'provenance.json'), JSON.stringify({ samples: [] }));
  const f = new Feed(root, home);
  f.setSettings({ watchDemos: true });
  const fake = async () => ({ seconds: 120, lufs: -9, truePeak: -0.5, measured: 'ffmpeg' as const });
  const r = await f.scan(fake);
  expect(r.added).toBe(7);
  // several sketches in one song folder keep their own names
  expect(f.list().filter((t) => t.title.startsWith('Sketches')).map((t) => t.title).sort()).toEqual(['Sketches · deep dub', 'Sketches · foot work']);
  const by = (t: string) => f.list().find((x) => x.title === t)!;
  expect(by('Night Drive 170bpm')).toMatchObject({ source: 'inbox', origin: 'own', onAir: true, bpm: 170, gainDb: -5 });
  expect(by('Night Drive 170bpm').rights.status).toBe('ok');
  expect(by('Mine For Real')).toMatchObject({ source: 'render', onAir: true, bpm: 145, key: 'B minor' });
  expect(f.list().filter((t) => t.title === 'Mine For Real').length).toBe(1);  // the master only
  expect(by('Loop').rights).toEqual({ status: 'refused', why: 'never-distribute: not mine' });
  expect(by('Loop').onAir).toBe(false);
  const borrowed = f.list().filter((t) => t.title === 'Borrowed');
  expect(borrowed.every((t) => t.rights.status === 'check' && !t.onAir)).toBe(true);
  expect(borrowed.find((t) => t.source === 'demo')).toBeTruthy();
  expect(f.onAir().map((t) => t.title).filter((t) => !t.startsWith('Sketches')).sort()).toEqual(['Mine For Real', 'Night Drive 170bpm']);
  // ticking a check-rights song puts it on air; a refused one can't be
  const b = borrowed[0];
  f.set(b.id, { ticked: true }); expect(f.eligible(f.cat.tracks[b.id])).toBe(true);
  f.set(by('Loop').id, { onAir: true }); expect(by('Loop').onAir).toBe(false);
  // removing never deletes the file and takes it off air
  f.set(by('Night Drive 170bpm').id, { removed: true });
  expect(f.onAir().map((t) => t.title)).not.toContain('Night Drive 170bpm');
  expect(readFileSync(join(root, 'Broadcast', 'Inbox', 'Night Drive 170bpm.wav')).byteLength).toBeGreaterThan(0);
  expect(wavSeconds(join(root, 'Broadcast', 'Inbox', 'Night Drive 170bpm.wav'))).toBe(2);
  // the catalog keeps project-relative paths only
  expect(readFileSync(f.file, 'utf8')).not.toContain(root);
  // and the station folder keeps itself out of git
  expect(readFileSync(join(root, 'Broadcast', '.gitignore'), 'utf8')).toContain('\n*\n');
});

// ---------- rotation ----------
test('rotation: a fill after each song, no repeats in the window, favourites weighted, Generate when none are fresh', () => {
  const s = { ...ROT_DEFAULTS, songEveryMin: 10, fillMin: 4, noRepeatHours: 2, favouriteWeight: 3 };
  const tracks = [{ id: 'a', seconds: 200, favourite: false }, { id: 'b', seconds: 200, favourite: true }];
  const now = 10 * 3600_000;
  expect(nextSlot('song', tracks, [], now, s)).toEqual({ kind: 'generate', seconds: 240, why: 'fill between songs' });
  expect(nextSlot('generate', tracks, [{ id: 'a', t: now - 3600_000 }], now, s, () => 0)).toMatchObject({ kind: 'song', id: 'b' });
  const g = nextSlot(null, tracks, [{ id: 'a', t: now - 60_000 }, { id: 'b', t: now - 60_000 }], now, s);
  expect(g.kind).toBe('generate');
  // a fill never outlasts the song interval
  expect(nextSlot('song', tracks, [], now, { ...s, fillMin: 30 }).seconds).toBe(600);
  // favourites: b comes up three times as often
  let seed = 1; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n = { a: 0, b: 0 } as Record<string, number>;
  for (let i = 0; i < 4000; i++) n[pickSong(tracks, [], now, s, rand)!.id]++;
  expect(n.b / n.a).toBeGreaterThan(2.5); expect(n.b / n.a).toBeLessThan(3.5);
  expect(freshMinutes(tracks, [{ id: 'a', t: now - 60_000 }], now, s)).toBeCloseTo(200 / 60 + 4, 5);
});

// ---------- alerts ----------
test('alerts: silence, no chunks, low bitrate, queue, hidden, phase, memory climbing', () => {
  const now = 4 * 3600_000;
  const page = { connected: true, hidden: true, silentFor: 12, clip: false, correlation: -0.3, onAir: 1, fresh: 1, freshMinutes: 5, heapUsedMB: 100, heapLimitMB: 4000 };
  const heap = Array.from({ length: 50 }, (_, i) => [now - 3600_000 + i * 72_000, 100 + i * 5] as const);
  const a = alerts({ now, want: true, watchdogSeconds: 10, liveSince: now - 120_000, lastChunkAt: now - 20_000, kbps: 2000, targetKbps: 6160, speed: 0.8, page, heap, rss: [] });
  const ids = a.map((x) => x.id);
  for (const id of ['silence', 'chunks', 'bitrate', 'speed', 'hidden', 'mono', 'queue', 'heap-climb']) expect(ids).toContain(id);
  expect(alerts({ now, want: false, watchdogSeconds: 10, liveSince: null, lastChunkAt: null, kbps: 0, targetKbps: 0, speed: null, page: { ...page, hidden: false, silentFor: 0, correlation: 0.8, onAir: 5, fresh: 5, freshMinutes: 60 }, heap: [], rss: [] })).toEqual([]);
  expect(climb([[0, 1], [1, 2]])).toBeNull();
});

// ---------- remote ----------
test('remote allow-list: exact addresses and IPv4 ranges; loopback always', () => {
  expect(allowed('10.1.2.3', ['10.1.0.0/16'])).toBe(true);
  expect(allowed('10.2.2.3', ['10.1.0.0/16'])).toBe(false);
  expect(allowed('192.0.2.7', ['192.0.2.7'])).toBe(true);
  expect(allowed('::ffff:192.0.2.7', ['192.0.2.7'])).toBe(true);
  expect(allowed('198.51.100.1', [])).toBe(false);
  expect(allowed('127.0.0.1', [])).toBe(true);
});
test('station config: everything off by default; a missing file is fine', () => {
  const c = readConfig(join(tmp(), 'nope.json'));
  expect(c.remote.enabled).toBe(false); expect(c.radio.enabled).toBe(false); expect(c.radio.r2.enabled).toBe(false);
  expect(c.stations).toEqual([]);
  expect(uploadPlan(c).enabled).toBe(false);
  expect(uploadSegments(c, '/x')).rejects.toThrow('off');
});

// ---------- the WebSocket chunk path, with a fake sink ----------
class FakeSink implements Sink {
  name = 'video'; label = 'fake'; progress = null; pid = null; chunks: Uint8Array[] = []; stopped = false;
  write(c: Uint8Array) { this.chunks.push(c); }
  stop() { this.stopped = true; }
}
test('chunks flow page → station → sink only after the recorder announces itself; stop ends it', () => {
  const dir = tmp(); let now = 1_000_000; const sinks: FakeSink[] = [];
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => null, ffmpeg: () => null, now: () => now, makeSinks: () => { const s = new FakeSink(); sinks.push(s); return [s]; } });
  const sent: string[] = [];
  const page: PageConn = { send: (t) => sent.push(t), close: () => {} };
  st.attach(page);
  expect(JSON.parse(sent[0])).toMatchObject({ type: 'hello', want: false });
  st.start({ sink: 'test' });
  const go = JSON.parse(sent.at(-1)!); expect(go.type).toBe('go');
  st.chunk(page, new Uint8Array([9, 9]));                 // before 'begin': dropped
  expect(st.chunks).toBe(0);
  st.message(page, JSON.stringify({ type: 'begin', gen: go.gen, mime: 'video/webm' }));
  expect(st.state()).toBe('live');
  for (let i = 0; i < 5; i++) { now += 1000; st.chunk(page, new Uint8Array(1000)); }
  expect(sinks[0].chunks.length).toBe(5); expect(st.bytes).toBe(5000);
  // another page can't inject chunks
  st.chunk({ send() {}, close() {} }, new Uint8Array(10)); expect(st.chunks).toBe(5);
  // watchdog: quiet longer than watchdogSeconds is flagged
  now += 15_000; st.tick();
  expect(st.status().alerts.map((a) => a.id)).toContain('chunks');
  expect(st.log.recent.some((e) => e.msg.includes('watchdog'))).toBe(true);
  st.stop('test over');
  expect(sinks[0].stopped).toBe(true);
  expect(JSON.parse(sent.at(-1)!).type).toBe('stop');
  expect(st.state()).toBe('off');
  // the event log is on disk, without secrets
  expect(readFileSync(join(dir, 'events.jsonl'), 'utf8')).toContain('test over');
});
test('youtube needs ffmpeg and a key; the key never reaches the status or the log', () => {
  const dir = tmp();
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => null, ffmpeg: () => '/bin/ffmpeg' });
  expect(() => st.start({ sink: 'youtube' })).toThrow('no YouTube stream key in the Keychain');
  const st2 = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => KEY, ffmpeg: () => null });
  expect(() => st2.start({ sink: 'youtube' })).toThrow('ffmpeg');
  const st3 = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => KEY, ffmpeg: () => '/bin/ffmpeg', makeSinks: () => [] });
  st3.start({ sink: 'youtube' });
  st3.log.add('error', `ffmpeg: could not reach rtmp://a.rtmp.youtube.com/live2/${KEY}`);
  const out = JSON.stringify(st3.status());
  expect(out).not.toContain(KEY);
  expect(out).toContain('live2/****');
  expect(readFileSync(join(dir, 'events.jsonl'), 'utf8')).not.toContain(KEY);
});
test('event log redacts with the secrets it is given', () => {
  const l = new EventLog(null, () => ['s3cr3t-value']);
  expect(l.add('warn', 'oops s3cr3t-value').msg).toBe('oops ****');
});
test('running credits: tracks and looks, once each, in order', () => {
  const c = new RunningCredits(null);
  c.add('track', 'a', 'Night Drive, by viviv', 1); c.add('look', 'x', 'Simplex aurora · A · MIT · github.com/x', 2); c.add('track', 'a', 'Night Drive, by viviv', 3);
  const t = c.text();
  expect(t.match(/Night Drive/g)!.length).toBe(1);
  expect(t).toContain('- Simplex aurora · A · MIT · github.com/x');
  expect(t).toContain('Streamed with ozo by viviv · ozo.viviv.io · viviv.io');
});

test('Twitch: RTMPS ingest, CBR at 6000k with 2 s keyframes; both at once through tee; keys redacted', () => {
  const tw = rtmpUrl(TWITCH_RTMPS, 'live_123456_abcdefghijkl');
  expect(tw.startsWith('rtmps://')).toBe(true);
  expect(redact(`failed to open ${tw}`)).not.toContain('live_123456');
  const one = flvArgs({ input: 'webm', cbr: true }, tw).join(' ');
  expect(one).toContain('-constant_bit_rate 1'); expect(one).toContain('-maxrate 6000k'); expect(one).toContain('-g 60');
  const both = teeArgs({ input: 'mp4', copyVideo: true, cbr: true }, [rtmpUrl('rtmp://a.rtmp.youtube.com/live2', KEY), tw]);
  const t = both[both.length - 1];
  expect(both[both.length - 2]).toBe('tee');
  expect(t.split('|').length).toBe(2);
  expect(t).toContain('onfail=ignore');
  expect(redact(t, [KEY, 'live_123456_abcdefghijkl'])).not.toMatch(/abcd-efgh|live_123456/);
  expect(flvArgs({ input: 'webm', encoder: 'libx264', cbr: true }, '/x.flv').join(' ')).toContain('nal-hrd=cbr');
});

test('Kick: each account has its own ingest, shown and redacted like the others', () => {
  const base = 'rtmps://abc123def456.global-contribute.live-video.net/app', key = 'sk_us-west-2_FAKEfakeFAKEfake0000'; // made up
  const k = rtmpUrl(base, key);
  expect(shownUrl(base)).toBe(`${base}/****`);
  expect(redact(`[flv @ 0x1] failed to connect to ${k}: broken pipe`)).not.toContain('sk_us-west-2');
  expect(redact(`tee: ${k}|rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop`, [key])).not.toMatch(/sk_us|abcd-efgh/);
  expect(redact(`key ${key} alone`, [key])).toBe('key **** alone');
});
test('destinations: both needs both keys; health and upload need show per destination', () => {
  const dir = tmp();
  const keys: Record<string, string> = { 'ozo-youtube-stream-key': KEY };
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: (s) => keys[s] ?? null, ffmpeg: () => '/bin/ffmpeg', makeSinks: () => [] });
  expect(() => st.start({ sink: 'both' })).toThrow('no Twitch stream key');
  keys['ozo-twitch-stream-key'] = 'live_1_secret';
  st.start({ sink: 'both' });
  const s = st.status();
  expect(s.destinations.map((d) => d.id)).toEqual(['youtube', 'twitch']);
  expect(s.upload.needMbps).toBeCloseTo(12.3, 1);
  expect(JSON.stringify(s)).not.toContain('live_1_secret');
  expect(s.target).toContain('/app/****');
});

test('cards: the dashboard sets one, the page reads it with up next, a bad one is refused', () => {
  const dir = tmp();
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => null, ffmpeg: () => null });
  expect(st.screen()).toMatchObject({ card: null, upNext: null, monitor: null, monitorSeq: 0, viewers: { total: null, sim: false } });
  st.setCard('brb'); expect(st.screen().card).toBe('brb'); expect(st.status().card).toBe('brb');
  expect(() => st.setCard('nope' as never)).toThrow();
  st.setCard(null); expect(st.screen().card).toBeNull();
  st.next(); expect(st.screen().upNext).toBe('Generate');
});

test('going live, ffmpeg\'s argv holds only loopback relays with stand-ins, never a key (ps shows argv to every process)', () => {
  const dir = tmp();
  const keys: Record<string, string> = { 'ozo-youtube-stream-key': KEY, 'ozo-twitch-stream-key': 'live_1_secretsecret' };
  const argvs: string[][] = [], relayed: string[] = [];
  let closed = 0;
  const spawn = (argv: string[]) => { argvs.push(argv); return { pid: 1, stdin: { write() {}, end() {} }, stdout: new ReadableStream(), stderr: new ReadableStream(), exited: new Promise<number>(() => {}), kill() {} }; };
  const relay = (t: string) => { relayed.push(t); const n = relayed.length; return { url: `rtmp://127.0.0.1:${4000 + n}/app/ozokeystand${n}`, tcUrl: t.replace(/\/[^/]+$/, ''), close: () => { closed++; } }; };
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: (s) => keys[s] ?? null, ffmpeg: () => '/bin/ffmpeg', spawn, relay });
  st.start({ sink: 'both' });
  const sinks = (st as unknown as { makeSinks(m: string): Sink[] }).makeSinks('video/mp4;codecs=avc1,mp4a');
  expect(sinks.length).toBeGreaterThan(0);
  const all = argvs.map((a) => a.join(' ')).join('\n');
  expect(all).not.toContain(KEY);
  expect(all).not.toContain('live_1_secretsecret');
  expect(all).toContain('127.0.0.1:4001/app/ozokeystand1');
  expect(all).toContain('rtmp_tcurl=');
  expect(relayed.length).toBe(2); // the relays (in this process) are the only holders of the keys
  st.stop('test over');
});

test('YouTube goes over RTMPS: the default, an old station.json upgraded, the key shown as **** and redacted', async () => {
  const { YOUTUBE_RTMPS, YOUTUBE_PLAIN_RTMP, secureIngest, plainRtmp } = await import('./ffmpeg');
  const dir = tmp();
  expect(YOUTUBE_RTMPS).toBe('rtmps://a.rtmps.youtube.com:443/live2');
  expect(readConfig(join(dir, 'none.json')).youtube.url).toBe(YOUTUBE_RTMPS);
  // a station.json that still names the plain address (or with :1935, or a trailing slash) gets the rtmps one
  for (const old of [YOUTUBE_PLAIN_RTMP, 'rtmp://a.rtmp.youtube.com:1935/live2', 'rtmp://a.rtmp.youtube.com/live2/']) {
    writeFileSync(join(dir, 'station.json'), JSON.stringify({ youtube: { url: old } }));
    expect(readConfig(join(dir, 'station.json')).youtube.url).toBe(YOUTUBE_RTMPS);
  }
  // any other address is kept as written; a plain one is warned about, rtmps and this Mac are not
  writeFileSync(join(dir, 'station.json'), JSON.stringify({ youtube: { url: 'rtmp://b.rtmp.youtube.com/live2' } }));
  expect(readConfig(join(dir, 'station.json')).youtube.url).toBe('rtmp://b.rtmp.youtube.com/live2');
  expect(secureIngest('rtmps://x.example/app')).toBe('rtmps://x.example/app');
  expect(plainRtmp('rtmp://b.rtmp.youtube.com/live2')).toContain('unencrypted');
  expect(plainRtmp('rtmp://b.rtmp.youtube.com/live2')).toContain('live2/****');
  expect(plainRtmp(YOUTUBE_RTMPS)).toBeNull(); expect(plainRtmp(TWITCH_RTMPS)).toBeNull(); expect(plainRtmp('rtmp://127.0.0.1:4000/app')).toBeNull();
  // shown and redacted with the port in the address
  const url = rtmpUrl(YOUTUBE_RTMPS, KEY);
  expect(url).toBe(`rtmps://a.rtmps.youtube.com:443/live2/${KEY}`);
  expect(shownUrl(YOUTUBE_RTMPS)).toBe('rtmps://a.rtmps.youtube.com:443/live2/****');
  expect(redact(`[tls] failed to connect to ${url}`)).not.toContain(KEY);
  expect(redact(`[tls] failed to connect to ${url}`)).toContain('a.rtmps.youtube.com:443/live2/****');
  // straight to ffmpeg (no relay), an rtmps target is a live FLV target: no -y, the FLV flags for a live stream
  const a = flvArgs({ input: 'webm', cbr: true }, url);
  expect(a.at(-1)).toBe(url); expect(a).toContain('-flvflags'); expect(a).not.toContain('-y');
});

test('the single station sends YouTube to the rtmps ingest through the relay, and warns about a plain address', () => {
  const dir = tmp();
  const keys: Record<string, string> = { 'ozo-youtube-stream-key': KEY };
  const argvs: string[][] = [], relayed: string[] = [];
  const spawn = (argv: string[]) => { argvs.push(argv); return { pid: 1, stdin: { write() {}, end() {} }, stdout: new ReadableStream(), stderr: new ReadableStream(), exited: new Promise<number>(() => {}), kill() {} }; };
  const relay = (t: string) => { relayed.push(t); return { url: 'rtmp://127.0.0.1:4001/live2/ozokeystand1', tcUrl: t.replace(/\/[^/]+$/, ''), close: () => {} }; };
  const make = (file: string) => new Station({ dataDir: dir, config: () => readConfig(file), feed: null, secret: (s) => keys[s] ?? null, ffmpeg: () => '/bin/ffmpeg', spawn, relay });
  const st = make(join(dir, 'none.json'));
  st.start({ sink: 'youtube' });
  (st as unknown as { makeSinks(m: string): Sink[] }).makeSinks('video/mp4;codecs=avc1,mp4a');
  expect(relayed[0]).toBe(`rtmps://a.rtmps.youtube.com:443/live2/${KEY}`); // the relay, in this process, holds the key
  const argv = argvs[0].join(' ');
  expect(argv).not.toContain(KEY);
  expect(argv).toContain('-rtmp_tcurl rtmps://a.rtmps.youtube.com:443/live2');
  expect(JSON.stringify(st.status())).not.toContain('a.rtmp.youtube.com');
  st.stop('test over');
  writeFileSync(join(dir, 'station.json'), JSON.stringify({ youtube: { url: 'rtmp://b.rtmp.youtube.com/live2' } }));
  const st2 = make(join(dir, 'station.json'));
  st2.start({ sink: 'youtube' });
  (st2 as unknown as { makeSinks(m: string): Sink[] }).makeSinks('video/mp4;codecs=avc1,mp4a');
  expect(readFileSync(join(dir, 'events.jsonl'), 'utf8')).toContain('unencrypted');
  expect(readFileSync(join(dir, 'events.jsonl'), 'utf8')).not.toContain(KEY);
  st2.stop('test over');
});

import { mergeLayout as mergeLayoutDev, OVERLAY_DEFAULTS as OVERLAY_DEFAULTS_DEV } from './layout';
test('the in active development watermark: on by default, kept for old saved layouts, switchable', () => {
  expect(OVERLAY_DEFAULTS_DEV.devMark.on).toBe(true);
  const old = structuredClone(OVERLAY_DEFAULTS_DEV) as Partial<typeof OVERLAY_DEFAULTS_DEV>; delete old.devMark;
  expect(mergeLayoutDev(old as typeof OVERLAY_DEFAULTS_DEV, {}).devMark.on).toBe(true);
  expect(mergeLayoutDev(OVERLAY_DEFAULTS_DEV, { devMark: { on: false } }).devMark.on).toBe(false);
});
