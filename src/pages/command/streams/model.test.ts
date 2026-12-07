import { describe, expect, test } from 'bun:test';
import type { StreamStatus } from '../../../../station-virtual/core/types';
import { audioShare, capInfo, fmtUptime, phraseOk, pictureInfo } from './model';

const st = (o: Partial<StreamStatus>): StreamStatus => ({ id: 'a', dest: 'file', theme: 'D', lockup: 'L3', genre: null, mode: 'test', state: 'recording', target: 'file', error: null, kbps: 0, outKbps: null, pageFps: 30, encFps: null, speed: null, drops: 0, audioDb: null, silentFor: 0, cpu: 0, rssMB: 0, look: null, holoLuma: null, holoSpread: null, swapped: [], ...o });

describe('Streams page read-outs', () => {
  test('bitrate against the 6000 kbps cap', () => {
    expect(capInfo(st({})).kbps).toBe(null);
    expect(capInfo(st({ outKbps: 5960, mode: 'live' }))).toMatchObject({ tone: 'ok', share: 5960 / 6000 });
    expect(capInfo(st({ outKbps: 7400, mode: 'live' })).tone).toBe('error');
    expect(capInfo(st({ kbps: 7400 })).tone).toBe('neutral'); // a test copy over the cap is expected
    expect(capInfo(st({ kbps: 7400 })).text).toContain('live re-encodes');
  });
  test('audio and picture', () => {
    expect(audioShare(null)).toBe(0); expect(audioShare(-60)).toBe(0); expect(audioShare(0)).toBe(1); expect(audioShare(-30)).toBe(0.5);
    expect(pictureInfo(st({ holoLuma: 2, holoSpread: 1 })).tone).toBe('warn');
    expect(pictureInfo(st({ holoLuma: 30, holoSpread: 20 })).tone).toBe('ok');
  });
  test('the Go live phrase', () => {
    expect(phraseOk(' live  abc1234 ', 'live abc1234')).toBe(true);
    expect(phraseOk('live', 'live abc1234')).toBe(false);
    expect(fmtUptime(42)).toBe('42 s'); expect(fmtUptime(3700)).toBe('1 h 1 min');
  });
});
