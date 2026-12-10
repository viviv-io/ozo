// "Hear it here": on by default, a saved choice wins, the station window can start it off, and the switch ramps the
// monitor gain (never a jump) and syncs through the station.
import { expect, test } from 'bun:test';
import { applyMonitor, MONITOR_LEVEL, MONITOR_RAMP, MONITOR_RAMP_OFF, monitorDefault } from './monitor';
import { Station } from '../../../modules/broadcast/station';
import { readConfig } from '../../../modules/broadcast/config';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the monitor is on by default; a saved choice wins over the window default', () => {
  expect(monitorDefault('', null)).toBe(true);
  expect(monitorDefault('monitor=0', null)).toBe(false);
  expect(monitorDefault('monitor=1', null)).toBe(true);
  expect(monitorDefault('monitor=0', '1')).toBe(true);
  expect(monitorDefault('mime=mp4', '0')).toBe(false);
  expect(monitorDefault('monitor=junk', 'junk')).toBe(true);
});
test('the switch ramps the gain to the monitor level or to silence, click-free (MixGraph τ)', () => {
  const calls: [number, number, number][] = [];
  const gain = { setTargetAtTime: (v: number, t: number, k: number) => { calls.push([v, t, k]); return gain as unknown as AudioParam; } };
  applyMonitor(gain, 12.5, true); applyMonitor(gain, 13, false);
  expect(calls).toEqual([[MONITOR_LEVEL, 12.5, MONITOR_RAMP], [0, 13, MONITOR_RAMP_OFF]]);
  expect(MONITOR_RAMP).toBe(0.02);
  expect(MONITOR_RAMP_OFF).toBe(0.01);
});
test('the station relays the switch between the page and the dashboard, counting each change', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mon-'));
  const st = new Station({ dataDir: dir, config: () => readConfig(join(dir, 'none.json')), feed: null, secret: () => null, ffmpeg: () => null });
  expect(st.screen()).toMatchObject({ monitor: null, monitorSeq: 0 });
  st.setMonitor(true); expect(st.screen()).toMatchObject({ monitor: true, monitorSeq: 1 });
  st.setMonitor(false); expect(st.screen()).toMatchObject({ monitor: false, monitorSeq: 2 });
  expect(st.status().monitor).toBe(false);
  expect(readConfig(join(dir, 'none.json')).monitor).toBe(false);
});
