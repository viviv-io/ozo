import { expect, test } from 'bun:test';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_DEFAULTS, type StationConfig } from './config';
import { hlsArgs, hlsPcmArgs, pcmDecodeArgs } from './ffmpeg';
import { CACHE, lifecycleRule, objectKey, parseCredentials, pending, PLAYLIST, RadioUploader, uploadPlan, uploadSegments, type Put } from './radio';

const on = (o: Partial<StationConfig['radio']['r2']> = {}): StationConfig => ({ ...CONFIG_DEFAULTS, radio: { enabled: true, dir: null, r2: { enabled: true, bucket: 'ozo-radio', prefix: 'live', ...o } } });
const yes = () => true, no = () => false;

test('radio HLS: AAC 128k, 6 s segments, numbered from the clock, playlist written whole', () => {
  const a = hlsArgs({ input: 'webm', dir: '/r' }).join(' ');
  expect(a).toContain('-b:a 128k'); expect(a).toContain('-hls_time 6');
  expect(a).toContain('-hls_start_number_source epoch'); expect(a).toContain('temp_file');
  const p = hlsPcmArgs({ dir: '/r' }).join(' ');
  expect(p).toContain('-f s16le -ar 48000 -ac 2 -i pipe:0'); expect(p.endsWith('/r/live.m3u8')).toBe(true);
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
  expect(objectKey('live', 'void-token', 'seg-1.ts')).toBe('live/void-token/seg-1.ts');
  expect(objectKey('/live/', 'ozo-live', PLAYLIST)).toBe('live/ozo-live/live.m3u8');
  expect(objectKey(null, 'ozo-live', PLAYLIST)).toBe('ozo-live/live.m3u8');
  const r = lifecycleRule('live').Rules[0];
  expect(r.Filter.Prefix).toBe('live/'); expect(r.Expiration.Days).toBe(1); expect(r.Status).toBe('Enabled');
});

test('pending: segments oldest first, the playlist last and only when every segment it names is up', () => {
  const f = (name: string, m = 1) => ({ name, mtimeMs: m });
  const pl = '#EXTM3U\n#EXTINF:6,\nseg-1765000001.ts\n#EXTINF:6,\nseg-1765000002.ts\n';
  expect(pending([f(PLAYLIST), f('seg-1765000002.ts'), f('seg-1765000001.ts'), f('x.tmp')], new Map(), pl)).toEqual(['seg-1765000001.ts', 'seg-1765000002.ts', PLAYLIST]);
  // a segment the playlist names is missing: hold the playlist back
  expect(pending([f(PLAYLIST), f('seg-1765000002.ts')], new Map(), pl)).toEqual(['seg-1765000002.ts']);
  // nothing changed: nothing to do; the playlist rewritten: only it
  const done = new Map([[PLAYLIST, 1], ['seg-1765000001.ts', 1], ['seg-1765000002.ts', 1]]);
  expect(pending([f(PLAYLIST), f('seg-1765000001.ts'), f('seg-1765000002.ts')], done, pl)).toEqual([]);
  expect(pending([f(PLAYLIST, 2), f('seg-1765000001.ts'), f('seg-1765000002.ts')], done, pl)).toEqual([PLAYLIST]);
});

test('uploadSegments: order, headers, keys; refuses when off; forgets deleted files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-radio-'));
  writeFileSync(join(dir, 'seg-1765000001.ts'), 'a'); writeFileSync(join(dir, 'seg-1765000002.ts'), 'b');
  writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000001.ts\nseg-1765000002.ts\n');
  const puts: [string, string][] = [];
  const put: Put = async (key, _file, o) => { puts.push([key, o.cacheControl]); };
  await expect(uploadSegments(CONFIG_DEFAULTS, dir, { station: 'void-token', put, hasKey: yes })).rejects.toThrow('off');
  await expect(uploadSegments(on(), dir, { station: 'Bad Name', put, hasKey: yes })).rejects.toThrow('slug');
  const done = new Map<string, number>();
  const r = await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes });
  expect(r.uploaded).toEqual(['seg-1765000001.ts', 'seg-1765000002.ts', PLAYLIST]);
  expect(puts.map((p) => p[0])).toEqual(['live/void-token/seg-1765000001.ts', 'live/void-token/seg-1765000002.ts', 'live/void-token/live.m3u8']);
  expect(puts[0][1]).toBe(CACHE.segment); expect(puts[2][1]).toBe(CACHE.playlist);
  expect((await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes })).uploaded).toEqual([]);
  // ffmpeg rolls on: a new segment, the old one deleted, the playlist rewritten
  const { rmSync } = await import('node:fs');
  rmSync(join(dir, 'seg-1765000001.ts')); writeFileSync(join(dir, 'seg-1765000003.ts'), 'c');
  writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000002.ts\nseg-1765000003.ts\n'); utimesSync(join(dir, PLAYLIST), new Date(), new Date(Date.now() + 5000));
  expect((await uploadSegments(on(), dir, { station: 'void-token', put, done, hasKey: yes })).uploaded).toEqual(['seg-1765000003.ts', PLAYLIST]);
  expect(done.has('seg-1765000001.ts')).toBe(false);
});

test('the uploader keeps going after a failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-radio-'));
  writeFileSync(join(dir, 'seg-1765000001.ts'), 'a'); writeFileSync(join(dir, PLAYLIST), '#EXTM3U\nseg-1765000001.ts\n');
  let calls = 0; const logs: string[] = [];
  const put: Put = async () => { if (++calls === 1) throw new Error('R2 refused seg-1765000001.ts: HTTP 503'); };
  const u = new RadioUploader(on(), dir, 'ozo-live', { put, hasKey: yes, log: (l) => logs.push(l) }).start();
  await Bun.sleep(2600); u.stop();
  expect(u.uploaded).toBe(2); expect(u.lastError).toBeNull();
  expect(logs[0]).toContain('HTTP 503'); expect(logs.join(' ')).not.toContain(dir);
});
