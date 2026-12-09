import { describe, expect, test } from 'bun:test';
import type { StreamStatus } from '../../../../station-virtual/core/types';
import { DEFAULT_KEY, DESTS as CONFIG_DESTS, NEEDS_URL } from '../../../../station-virtual/config';
import { ownerCommands } from '../../../../modules/broadcast/chat/registry';
import { audioShare, capInfo, commandNeedsGenerate, DESTS, destInfo, fmtUptime, ingestUrlProblem, keychainCommand, lastOwnerLines, livePlatforms, logNeedsGenerate, moreOwnerPills, ownerCheatSheet, ownerHead, ownerTypeaheadOptions, phraseOk, pictureInfo, platformControl, QUICK } from './model';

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
    expect(platformControl('youtube')?.url).toContain('studio.youtube.com/video/XwlL7RN68jw/livestreaming');
    expect(platformControl('file')).toBeNull();
    expect(keychainCommand('ozo-kick-stream-key')).toBe('security add-generic-password -a "$USER" -s ozo-kick-stream-key -w');
    expect(ingestUrlProblem('')).toContain('Stream URL');
    expect(ingestUrlProblem('rtmps://<your kick ingest>/app')).not.toBeNull();
    expect(ingestUrlProblem('https://kick.com/app')).not.toBeNull();
    expect(ingestUrlProblem('rtmps://abc.global-contribute.live-video.net/app/sk_us-west-2_FAKE')).toContain('stream key');
    expect(ingestUrlProblem('rtmps://abc.global-contribute.live-video.net/app/')).toBeNull();
    expect(livePlatforms({ dest: 'twitch', also: [{ dest: 'kick', key: 'k' }, { dest: 'youtube', key: 'y' }] })).toEqual(['twitch', 'kick', 'youtube']);
    expect(livePlatforms({ dest: 'file' })).toEqual([]);
  });
  test('owner command catalog: pills, typeahead and cheat sheet stay on the registry', () => {
    expect(ownerHead('!genre jungle')).toBe('genre');
    expect(ownerHead('drop')).toBe('');
    expect(commandNeedsGenerate('!drop')).toBe(true);
    expect(commandNeedsGenerate('!confetti')).toBe(false);
    expect(commandNeedsGenerate('!skip')).toBe(false);
    const more = moreOwnerPills();
    expect(more.length).toBeGreaterThan(5);
    expect(more.every((p) => p.startsWith('!') && !QUICK.includes(p as typeof QUICK[number]))).toBe(true);
    const opts = ownerTypeaheadOptions();
    expect(opts.length).toBe(ownerCommands().length);
    expect(opts.some((o) => o.label === '!drop' && o.value.startsWith('!'))).toBe(true);
    expect(opts.some((o) => o.label.startsWith('!genre'))).toBe(true);
    const sheet = ownerCheatSheet();
    expect(sheet.map((g) => g.group)).toEqual(['Music', 'Visuals', 'Station']);
    expect(sheet.reduce((n, g) => n + g.rows.length, 0)).toBe(ownerCommands().length);
    expect(lastOwnerLines(['04:01:00 page connected', '04:01:02 owner !drop', '04:01:02 applied !drop'], 2)).toEqual(['04:01:02 owner !drop', '04:01:02 applied !drop']);
    expect(logNeedsGenerate(['04:01:02 !keygen music needs Generate playing (its voices layer)'], '!keygen')).toBe(true);
    expect(logNeedsGenerate(['04:01:02 Drop from the next bar.'], '!drop')).toBe(false);
  });
});
