import { describe, expect, test } from 'bun:test';
import { cleanSettings, DEFAULT_AUTOPILOT, rideBack, rideHold, rideStart, steeredBlend, steering } from './autopilot';
import { Autopilot, pilotRoutes } from './pilot';

const MIN = 60_000;
const view = (on: boolean) => ({ settings: { on, engine: 'fm', minBars: 16, maxBars: 64, weights: { house: 1 } }, effective: { house: 1 } });

describe('autopilot: who steers', () => {
  test('you steer until nothing is touched for afterMin, then the autopilot, since the moment it took over', () => {
    const s = DEFAULT_AUTOPILOT;
    expect(steering(s, 0, null, 1.9 * MIN)).toMatchObject({ who: 'you', since: 0, takesOverAt: 2 * MIN });
    expect(steering(s, 0, 'blend', 2 * MIN)).toMatchObject({ who: 'autopilot', since: 2 * MIN, takesOverAt: null, lastFrom: 'blend' });
    expect(steering({ ...s, afterMin: 5 }, 0, null, 4 * MIN).who).toBe('you');
  });
  test('off never takes over', () => expect(steering({ ...DEFAULT_AUTOPILOT, on: false }, 0, null, 99 * MIN)).toMatchObject({ who: 'you', takesOverAt: null }));
  test('settings are checked: half minutes from 0.5 to 60, booleans only', () => {
    expect(cleanSettings({ afterMin: 0.1 }).afterMin).toBe(0.5);
    expect(cleanSettings({ afterMin: 99 }).afterMin).toBe(60);
    expect(cleanSettings({ afterMin: 2.3 }).afterMin).toBe(2.5);
    expect(cleanSettings({ on: 'yes', folof: false, nope: 1 })).toEqual({ ...DEFAULT_AUTOPILOT, folof: false });
    expect(cleanSettings(null)).toEqual(DEFAULT_AUTOPILOT);
  });
});

describe('autopilot: what it plays and rides', () => {
  test('the blend plays while it steers, half as quick, on Generate when it was off', () => {
    expect(steeredBlend(view(false), DEFAULT_AUTOPILOT, 'you').settings.on).toBe(false);
    expect(steeredBlend(view(false), DEFAULT_AUTOPILOT, 'autopilot').settings).toMatchObject({ on: true, engine: 'generate', minBars: 24, maxBars: 96 });
    expect(steeredBlend(view(true), DEFAULT_AUTOPILOT, 'autopilot').settings).toMatchObject({ engine: 'fm', minBars: 16 });
    expect(steeredBlend(view(false), { ...DEFAULT_AUTOPILOT, blend: false }, 'autopilot').settings.on).toBe(false);
  });
  test('folof holds longer when quiet, shorter when busy', () => {
    expect(rideHold(0)).toBe(120); expect(rideHold(1)).toBe(45); expect(rideHold(9)).toBe(45); expect(rideHold(0.5)).toBe(83);
  });
  test('it takes the drift following the music, and puts it back as it was', () => {
    const off = { on: false, looks: [], follow: false, hold: 90 };
    expect(rideStart(off, ['a', 'b'])).toEqual({ on: true, follow: true, replace: true, weights: { a: 1, b: 1 } });
    expect(rideStart({ ...off, looks: [{ id: 'x', weight: 2 }] }, ['a'])).toEqual({ on: true, follow: true });
    expect(rideStart({ ...off, on: true }, ['a'])).toEqual({ follow: true });
    expect(rideBack({ on: false, looks: [{ id: 'x', weight: 2 }], follow: false, hold: 60 })).toEqual({ on: false, follow: false, hold: 60, replace: true, weights: { x: 2 } });
  });
});

describe('autopilot: the server half', () => {
  const at = { t: 0 }, now = () => at.t;
  test('a touch hands control back; turning it off while it steers does too', () => {
    at.t = 0; const a = new Autopilot(null, now);
    at.t = 3 * MIN; expect(a.steering().who).toBe('autopilot');
    a.touch('folof dashboard'); expect(a.steering()).toMatchObject({ who: 'you', since: 3 * MIN, lastFrom: 'folof dashboard' });
    a.touch('<script>'); expect(a.lastFrom).toBe('a control');
    at.t = 6 * MIN; expect(a.steering().who).toBe('autopilot');
    a.set({ on: false }); expect(a.steering()).toMatchObject({ who: 'you', since: 6 * MIN });
  });
  const req = (m: string, p: string, b?: unknown, origin?: string) => ({ m, p, req: new Request(`http://127.0.0.1:47137${p}`, { method: m, headers: { ...(b ? { 'content-type': 'application/json' } : {}), ...(origin ? { origin } : {}) }, body: b ? JSON.stringify(b) : undefined }) });
  test('routes: read, set, touch; loopback pages only, JSON writes only', async () => {
    at.t = 0; const a = new Autopilot(null, now);
    const g = await pilotRoutes(req('GET', '/api/broadcast/autopilot', undefined, 'http://127.0.0.1:5847'), a);
    expect(g!.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5847');
    expect((await g!.json()).steering.who).toBe('you');
    expect((await pilotRoutes(req('GET', '/api/broadcast/autopilot', undefined, 'https://evil.example'), a))!.status).toBe(403);
    expect((await pilotRoutes(req('POST', '/api/broadcast/autopilot/touch'), a))!.status).toBe(415);
    expect((await (await pilotRoutes(req('POST', '/api/broadcast/autopilot', { afterMin: 5 }), a))!.json()).settings.afterMin).toBe(5);
    at.t = 9 * MIN; expect(a.steering().who).toBe('autopilot');
    await pilotRoutes(req('POST', '/api/broadcast/autopilot/touch', { from: 'midi' }), a);
    expect(a.steering()).toMatchObject({ who: 'you', lastFrom: 'midi' });
    expect(await pilotRoutes(req('GET', '/api/broadcast/other'), a)).toBeNull();
  });
});
