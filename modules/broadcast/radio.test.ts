import { expect, test } from 'bun:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_DEFAULTS, type StationConfig } from './config';
import { flvArgs, HLS_NAMES, hlsArgs, hlsPcmArgs, LOUDNESS, loudnessFilter, pcmDecodeArgs, teeArgs } from './ffmpeg';
import { CACHE, INIT, kindOf, lifecycleRule, listed, objectKey, parseCredentials, pending, PLAYLIST, RadioUploader, SEGMENT_RX, TYPES, uploadPlan, uploadSegments, type Put } from './radio';

const on = (o: Partial<StationConfig['radio']['r2']> = {}): StationConfig => ({ ...CONFIG_DEFAULTS, radio: { enabled: true, dir: null, r2: { enabled: true, bucket: 'ozo-radio', prefix: 'live', ...o } } });
const yes = () => true, no = () => false;

test('radio HLS: AAC 128k, 6 s segments, numbered from the clock, playlist written whole', () => {
  const a = hlsArgs({ input: 'webm', dir: '/r' }).join(' ');
  expect(a).toContain('-b:a 128k'); expect(a).toContain('-hls_time 6');
  expect(a).toContain('-hls_start_number_source epoch'); expect(a).toContain('temp_file');
  const p = hlsPcmArgs({ dir: '/r' }).join(' ');
  expect(p).toContain('-f s16le -ar 48000 -ac 2 -i pipe:0'); expect(p.endsWith('/r/index.m3u8')).toBe(true);
  const d = pcmDecodeArgs('/x/song.wav', -2.345).join(' ');
  expect(d).toContain('-re -i /x/song.wav'); expect(d).toContain('volume=-2.3dB'); expect(d.endsWith('-f s16le pipe:1')).toBe(true);
});

test('upload plan: off, no bucket, no key, then on', () => {
  expect(uploadPlan(CONFIG_DEFAULTS, yes).enabled).toBe(false);
  expect(uploadPlan(on({ bucket: null }), yes).why).toContain('no bucket');
  expect(uploadPlan(on(), no).why).toContain('Keychain');
  expect(uploadPlan(on(), yes).enabled).toBe(true);
});

test('credentials: all three fields or nothing, never echoed', () => {
  expect(parseCredentials(null)).toBeNull();
  expect(parseCredentials('nope')).toBeNull();
  expect(parseCredentials(JSON.stringify({ accountId: 'zz', accessKeyId: 'a', secretAccessKey: 'b' }))).toBeNull();
  expect(parseCredentials(JSON.stringify({ accountId: 'abcdef0123456789abcdef0123456789', accessKeyId: 'a', secretAccessKey: 'b' }))?.accessKeyId).toBe('a');
});

test('keys and the lifecycle rule', () => {
  expect(objectKey('live', 'void-token', 'seg-1.m4s')).toBe('live/void-token/seg-1.m4s');
  expect(objectKey('/live/', 'ozo-live', PLAYLIST)).toBe('live/ozo-live/index.m3u8');
  expect(objectKey(null, 'ozo-live', PLAYLIST)).toBe('ozo-live/index.m3u8');
  const r = lifecycleRule('live').Rules[0];
  expect(r.Filter.Prefix).toBe('live/'); expect(r.Expiration.Days).toBe(1); expect(r.Status).toBe('Enabled');
});

test('pending: segments oldest first, the playlist last and only when every segment it names is up', () => {
  const f = (name: string, m = 1) => ({ name, mtimeMs: m });
  const pl = '#EXTM3U\n#EXTINF:6,\nseg-1765000001.m4s\n#EXTINF:6,\nseg-1765000002.m4s\n';
  expect(pending([f(PLAYLIST), f('seg-1765000002.m4s'), f('seg-1765000001.m4s'), f('x.tmp')], new Map(), pl)).toEqual(['seg-1765000001.m4s', 'seg-1765000002.m4s', PLAYLIST]);
  // a segment the playlist names is missing: hold the playlist back
  expect(pending([f(PLAYLIST), f('seg-1765000002.m4s')], new Map(), pl)).toEqual(['seg-1765000002.m4s']);
  // nothing changed: nothing to do; the playlist rewritten: only it
  const done = new Map([[PLAYLIST, 1], ['seg-1765000001.m4s', 1], ['seg-1765000002.m4s', 1]]);
  expect(pending([f(PLAYLIST), f('seg-1765000001.m4s'), f('seg-1765000002.m4s')], done, pl)).toEqual([]);
  expect(pending([f(PLAYLIST, 2), f('seg-1765000001.m4s'), f('seg-1765000002.m4s')], done, pl)).toEqual([PLAYLIST]);
});

test('uploadSegments: order, headers, keys; refuses when off; forgets deleted files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-radio-'));
  writeFileSync(join(dir, 'seg-1765000001.m4s'), 'a'); writeFileSync(join(dir, 'seg-1765000002.m4s'), 'b');
  writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000001.m4s\nseg-1765000002.m4s\n');
  const puts: [string, string][] = [];
  const put: Put = async (key, _file, o) => { puts.push([key, o.cacheControl]); };
  await expect(uploadSegments(CONFIG_DEFAULTS, dir, { station: 'void-token', put, hasKey: yes })).rejects.toThrow('off');
  await expect(uploadSegments(on(), dir, { station: 'Bad Name', put, hasKey: yes })).rejects.toThrow('slug');
  const done = new Map<string, number>();
  const r = await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes });
  expect(r.uploaded).toEqual(['seg-1765000001.m4s', 'seg-1765000002.m4s', PLAYLIST]);
  expect(puts.map((p) => p[0])).toEqual(['live/void-token/seg-1765000001.m4s', 'live/void-token/seg-1765000002.m4s', 'live/void-token/index.m3u8']);
  expect(puts[0][1]).toBe(CACHE.segment); expect(puts[2][1]).toBe(CACHE.playlist);
  expect((await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes })).uploaded).toEqual([]);
  // ffmpeg rolls on: a new segment, the old one deleted, the playlist rewritten
  const { rmSync } = await import('node:fs');
  rmSync(join(dir, 'seg-1765000001.m4s')); writeFileSync(join(dir, 'seg-1765000003.m4s'), 'c');
  writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000002.m4s\nseg-1765000003.m4s\n'); utimesSync(join(dir, PLAYLIST), new Date(), new Date(Date.now() + 5000));
  expect((await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes })).uploaded).toEqual(['seg-1765000003.m4s', PLAYLIST]);
  expect(done.has('seg-1765000001.m4s')).toBe(false);
});

test('the uploader keeps going after a failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-radio-'));
  writeFileSync(join(dir, 'seg-1765000001.m4s'), 'a'); writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000001.m4s\n');
  let calls = 0; const logs: string[] = [];
  const put: Put = async () => { if (++calls === 1) throw new Error('R2 refused seg-1765000001.m4s: HTTP 503'); };
  const u = new RadioUploader(on(), dir, 'ozo-live', { put, hasKey: yes, log: (l) => logs.push(l) }).start();
  await Bun.sleep(2600); u.stop();
  expect(u.uploaded).toBe(2); expect(u.lastError).toBeNull();
  expect(logs[0]).toContain('HTTP 503'); expect(logs.join(' ')).not.toContain(dir);
});

test('fm player names: index.m3u8, an fMP4 init segment and .m4s segments', () => {
  // modules/ozo-fm/live.ts reads <base>/<station>/index.m3u8; hlsAudio.ts needs #EXT-X-MAP (fMP4) outside Safari
  expect(PLAYLIST).toBe('index.m3u8'); expect(INIT).toBe('init.mp4'); expect(HLS_NAMES.segment).toBe('seg-%06d.m4s');
  for (const a of [hlsArgs({ input: 'mp4', dir: '/r' }), hlsPcmArgs({ dir: '/r' })]) {
    const j = a.join(' ');
    expect(j).toContain('-hls_segment_type fmp4'); expect(j).toContain('-hls_fmp4_init_filename init.mp4');
    expect(j).toContain('-hls_segment_filename /r/seg-%06d.m4s'); expect(j).toContain('-c:a aac -b:a 128k -ar 48000 -ac 2');
    expect(j).toContain('-hls_time 6'); expect(j).toContain('-hls_list_size 10'); expect(j).toContain('delete_segments');
    expect(j).not.toContain('mpegts'); expect(j).not.toContain('live.m3u8');
  }
  expect(SEGMENT_RX.test('seg-1796663261.m4s')).toBe(true); expect(SEGMENT_RX.test('seg-1796663261.ts')).toBe(false);
  expect(kindOf('index.m3u8')).toBe('playlist'); expect(kindOf('init.mp4')).toBe('init'); expect(kindOf('seg-1.m4s')).toBe('segment');
  expect(kindOf('live.m3u8')).toBeNull(); expect(kindOf('index.m3u8.tmp')).toBeNull();
  expect(TYPES.init).toBe('audio/mp4'); expect(CACHE.init).toContain('max-age=1');
  expect(listed('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-1.m4s\n')).toEqual(['init.mp4', 'seg-1.m4s']);
});

test('loudness: page audio through loudnorm (live single pass) on every stream path; songs-only stations stay at their gain', () => {
  expect(LOUDNESS.targetLufs).toBe(-14); expect(LOUDNESS.truePeakDb).toBeLessThanOrEqual(-1);
  const f = loudnessFilter();
  expect(f).toBe('loudnorm=I=-15:TP=-3:LRA=11,aresample=48000');
  expect(f).not.toContain('linear=true'); // that needs a first pass; a live stream has none
  for (const a of [flvArgs({ input: 'webm' }, 'rtmp://x/app/k'), flvArgs({ input: 'mp4', copyVideo: true }, '/x.flv'), teeArgs({ input: 'mp4' }, ['rtmp://a/b/c', 'rtmp://d/e/f']), hlsArgs({ input: 'webm', dir: '/r' })]) {
    const i = a.indexOf('-af'); expect(i).toBeGreaterThan(0); expect(a[i + 1]).toBe(f); expect(a.indexOf('-c:a')).toBeGreaterThan(i);
  }
  expect(hlsPcmArgs({ dir: '/r' })).not.toContain('-af');
});

test('pending with the init segment: init first, the playlist held until its init is up', () => {
  const f = (name: string, m = 1) => ({ name, mtimeMs: m });
  const pl = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-1765000001.m4s\n';
  expect(pending([f(PLAYLIST), f('seg-1765000001.m4s'), f(INIT)], new Map(), pl)).toEqual([INIT, 'seg-1765000001.m4s', PLAYLIST]);
  expect(pending([f(PLAYLIST), f('seg-1765000001.m4s')], new Map(), pl)).toEqual(['seg-1765000001.m4s']);
  // the encoder restarted: a new init under the same name goes up again, before the playlist
  const done = new Map([[PLAYLIST, 1], [INIT, 1], ['seg-1765000001.m4s', 1]]);
  expect(pending([f(PLAYLIST, 2), f(INIT, 2), f('seg-1765000001.m4s')], done, pl)).toEqual([INIT, PLAYLIST]);
  // old MPEG-TS leftovers in the folder are never uploaded
  expect(pending([f('live.m3u8'), f('seg-000054.ts')], new Map(), null)).toEqual([]);
});

test('uploadSegments: the init segment goes up first, as audio/mp4 with a short cache', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-radio-'));
  writeFileSync(join(dir, INIT), 'i'); writeFileSync(join(dir, 'seg-1765000001.m4s'), 'a');
  writeFileSync(join(dir, PLAYLIST), '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-1765000001.m4s\n');
  const puts: [string, string, string][] = [];
  const put: Put = async (key, _file, o) => { puts.push([key, o.type, o.cacheControl]); };
  await uploadSegments(on(), dir, { station: 'ozo-live', put, hasKey: yes });
  expect(puts).toEqual([
    ['live/ozo-live/init.mp4', 'audio/mp4', CACHE.init],
    ['live/ozo-live/seg-1765000001.m4s', 'video/iso.segment', CACHE.segment],
    ['live/ozo-live/index.m3u8', 'application/vnd.apple.mpegurl', CACHE.playlist],
  ]);
});
