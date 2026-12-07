import { describe, expect, test } from 'bun:test';
import type { StreamStatus } from '../../../../station-virtual/core/types';
import { DEFAULT_KEY, DESTS as CONFIG_DESTS, NEEDS_URL } from '../../../../station-virtual/config';
import { audioShare, capInfo, DESTS, destInfo, fmtUptime, ingestUrlProblem, keychainCommand, phraseOk, pictureInfo } from './model';

const st = (o: Partial<StreamStatus>): StreamStatus => ({ id: 'a', dest: 'file', theme: 'D', lockup: 'L3', genre: null, mode: 'test', state: 'recording', target: 'file', error: null, kbps: 0, outKbps: null, pageFps: 30, encFps: null, speed: null, drops: 0, audioDb: null, silentFor: 0, cpu: 0, rssMB: 0, look: null, holoLuma: null, holoSpread: null, swapped: [], ...o });

describe('Streams page read-outs', () => {
  test('bitrate against the 6000 kbps cap', () => {
    expect(capInfo(st({})).kbps).toBe(null);
    expect(capInfo(st({ outKbps: 5960, mode: 'live' }))).toMatchObject({ tone: 'ok', share: 5960 / 6000 });
    expect(capInfo(st({ outKbps: 7400, mode: 'live' })).tone).toBe('error');
    expect(capInfo(st({ kbps: 7400 })).tone).toBe('neutral'); // a test copy over the cap is expected
    expect(capInfo(st({ kbps: 7400 })).text).toContain('live re-encodes');
    expect(capInfo(st({ outKbps: 6000 }))).toMatchObject({ value: '6.0 Mb/s', note: 'of 6 Mb/s' });
    expect(capInfo(st({ kbps: 7400 })).note).toBe('of 6 Mb/s · test copy: live re-encodes under the cap');
  });
  test('audio and picture', () => {
    expect(audioShare(null)).toBe(0); expect(audioShare(-60)).toBe(0); expect(audioShare(0)).toBe(1); expect(audioShare(-30)).toBe(0.5);
    expect(pictureInfo(st({ holoLuma: 2, holoSpread: 1 })).tone).toBe('warn');
    expect(pictureInfo(st({ holoLuma: 30, holoSpread: 20 }))).toMatchObject({ tone: 'ok', value: 'ok', note: 'luma 30 ±20' });
  });
  test('the Go live phrase', () => {
    expect(phraseOk(' live  abc1234 ', 'live abc1234')).toBe(true);
    expect(phraseOk('live', 'live abc1234')).toBe(false);
    expect(fmtUptime(42)).toBe('42 s'); expect(fmtUptime(3700)).toBe('1 h 1 min');
  });
  test('destinations: Kick offered with its Stream URL and Keychain item, the same as the config', () => {
    expect(DESTS.map((d) => d.value).sort()).toEqual([...CONFIG_DESTS].sort());
    for (const d of DESTS) { expect(d.key).toBe(DEFAULT_KEY[d.value]); expect(d.needsUrl).toBe(NEEDS_URL.includes(d.value)); }
    expect(destInfo('kick')).toMatchObject({ label: 'Kick', key: 'ozo-kick-stream-key', needsUrl: true });
    expect(destInfo('nope').value).toBe('file');
    expect(keychainCommand('ozo-kick-stream-key')).toBe('security add-generic-password -a "$USER" -s ozo-kick-stream-key -w');
    expect(ingestUrlProblem('')).toContain('Stream URL');
    expect(ingestUrlProblem('rtmps://<your kick ingest>/app')).not.toBeNull();
    expect(ingestUrlProblem('https://kick.com/app')).not.toBeNull();
    expect(ingestUrlProblem('rtmps://abc.global-contribute.live-video.net/app/sk_us-west-2_FAKE')).toContain('stream key');
    expect(ingestUrlProblem('rtmps://abc.global-contribute.live-video.net/app/')).toBeNull();
  });
});
