import { describe, expect, test } from 'bun:test';
import {
  CAPTURE_STARFIELD_DASHBOARD,
  DASHBOARD_REGION,
  dashboardCaptureView,
  parseCapture,
} from './dashboardCapture';

describe('dashboard capture region', () => {
  test('named source and fixed region stay inside 1080p title-safe right rail', () => {
    expect(parseCapture('starfield-dashboard')).toBe(CAPTURE_STARFIELD_DASHBOARD);
    expect(parseCapture('fullscreen')).toBeNull();
    expect(parseCapture(null)).toBeNull();
    const { x, y, w, h } = DASHBOARD_REGION;
    expect(x + w).toBeLessThanOrEqual(1920 - 48);
    expect(y + h).toBeLessThanOrEqual(1080 - 48);
    expect(w * h).toBeLessThan(1920 * 1080); // never full frame
  });

  test('view strips targets/keys and ignores SIM totals', () => {
    const v = dashboardCaptureView({
      rows: [{
        spec: {
          id: 'ozo-d',
          dest: 'twitch',
          also: [{ dest: 'kick' }, { dest: 'youtube' }],
          // @ts-expect-error intentional junk that must never appear in the panel
          key: 'SHOULD_NOT_LEAK',
          url: 'rtmps://evil.example/app/SECRETKEY',
        },
        status: { mode: 'live', state: 'recording' },
      }],
      viewers: { total: 9, sim: false, twitch: { n: 4 }, kick: { n: 2 }, youtube: { n: 3 } },
    });
    expect(v.rows[0]).toEqual({
      id: 'ozo-d',
      platforms: ['twitch', 'kick', 'youtube'],
      mode: 'live',
      state: 'recording',
    });
    expect(JSON.stringify(v)).not.toMatch(/SECRET|rtmps|SHOULD_NOT|key/i);
    expect(v.viewers.total).toBe(9);

    const sim = dashboardCaptureView({ viewers: { total: 99, sim: true, twitch: { n: 99 } } });
    expect(sim.viewers.total).toBeNull();
    expect(sim.viewers.twitch).toBeNull();
  });
});
