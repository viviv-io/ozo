// Silent on this Mac: every station browser (each headless stream, the privacy rehearsal, the look scan and the
// station's own window) starts with --mute-audio --disable-audio-output unless station.json says "localAudio": "on". The page's recorder
// still carries the sound into the stream (checked by the privacy check's volumedetect on what went out). Fails if
// any launch path starts a station browser unmuted by default.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioFlags, MUTE_AUDIO, NO_AUDIO_OUTPUT, readConfig } from '../modules/broadcast/config';
import { browserArgs, parseConfig } from './config';
import { ozoAdapter } from './ozo';

const URL_ = 'http://127.0.0.1:5847/#/broadcast';

test('a stream browser starts muted by default, headless or not; only "on" lets it play here', () => {
  expect(MUTE_AUDIO).toBe('--mute-audio');
  expect(browserArgs(URL_, '/tmp/p')).toContain(MUTE_AUDIO);
  expect(browserArgs(URL_, '/tmp/p', true)).toContain(MUTE_AUDIO);
  expect(browserArgs(URL_, '/tmp/p', false, 'muted')).toContain(MUTE_AUDIO);
  expect(browserArgs(URL_, '/tmp/p', false, 'on')).not.toContain(MUTE_AUDIO);
  expect(browserArgs(URL_, '/tmp/p')).toContain(NO_AUDIO_OUTPUT);
  expect(browserArgs(URL_, '/tmp/p', false, 'on')).not.toContain(NO_AUDIO_OUTPUT);
  expect(audioFlags()).toEqual([MUTE_AUDIO, NO_AUDIO_OUTPUT]);
  expect(audioFlags('on')).toEqual([]);
});

test('station.json: localAudio is muted unless it says exactly "on"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ozo-mute-'));
  const at = (body: string) => { const f = join(dir, `${Math.random()}.json`); writeFileSync(f, body); return readConfig(f).localAudio; };
  expect(readConfig(join(dir, 'none.json')).localAudio).toBe('muted');
  expect(at('{}')).toBe('muted');
  expect(at('{"localAudio": "loud"}')).toBe('muted');
  expect(at('{"localAudio": true}')).toBe('muted');
  expect(at('not json')).toBe('muted');
  expect(at('{"localAudio": "on"}')).toBe('on');
});

test('the stream adapter (every test, live, scan and rehearsal run) launches muted from station.json', () => {
  const ffmpeg = Bun.which('ffmpeg');
  if (!ffmpeg) return; // the adapter needs ffmpeg on this machine; the source check below still runs
  const dir = mkdtempSync(join(tmpdir(), 'ozo-mute-'));
  const before = process.env.OZO_STATION_CONFIG;
  try {
    const { config } = parseConfig({ browser: '/bin/sh', streams: [] });
    process.env.OZO_STATION_CONFIG = join(dir, 'absent.json');
    expect(ozoAdapter(config).adapter!.browserArgs(URL_, '/tmp/p', false)).toContain(MUTE_AUDIO);
    expect(ozoAdapter(config).adapter!.browserArgs(URL_, '/tmp/p', true)).toContain(MUTE_AUDIO);
    writeFileSync(join(dir, 'on.json'), '{"localAudio": "on"}');
    process.env.OZO_STATION_CONFIG = join(dir, 'on.json');
    expect(ozoAdapter(config).adapter!.browserArgs(URL_, '/tmp/p', false)).not.toContain(MUTE_AUDIO);
  } finally {
    if (before === undefined) delete process.env.OZO_STATION_CONFIG; else process.env.OZO_STATION_CONFIG = before;
  }
});

test('the station window and the adapter both go through the setting (no browser launch skips it)', () => {
  const station = readFileSync(join(import.meta.dir, '..', 'tools', 'station.ts'), 'utf8');
  const launches = station.split('\n').filter((l) => /Bun\.spawn\(\[bin\b/.test(l));
  expect(launches.length).toBeGreaterThan(0);
  for (const l of launches) expect(l).toContain('...audioFlags(cfg.localAudio)');
  const adapter = readFileSync(join(import.meta.dir, 'ozo.ts'), 'utf8');
  expect(adapter).toMatch(/browserArgs: \(url, profile, headful\) => browserArgs\(url, profile, headful, readStationConfig\(\)\.localAudio\)/);
  const core = readFileSync(join(import.meta.dir, 'core', 'stream.ts'), 'utf8');
  for (const l of core.split('\n').filter((x) => /Bun\.spawn\(\[this\.a\.browser/.test(x))) expect(l).toContain('this.a.browserArgs(');
});
