import { describe, expect, test } from 'bun:test';
import { cleanSettings, DEFAULT_AUTOPILOT, type AutopilotSettings } from './autopilot';
import { Autopilot, pilotRoutes } from './pilot';
import { dwellFor, moveDue, nextStation, poolOf } from './stationTune';
import { SYNCED } from '../ozo-fm/stations';

const MIN = 60_000;
const plan = (p: Partial<AutopilotSettings> = {}): AutopilotSettings => ({ ...DEFAULT_AUTOPILOT, ...p });
const ids = SYNCED.map((s) => s.id);

describe('Auto blend settings, full control', () => {
  test('an old saved everyStops moves into every; every takes any positive number', () => {
    const old = cleanSettings({ on: true, everyStops: 12 });
    expect(old).toMatchObject({ every: 12, everyStops: 12, moveBy: 'sections', hold: false, order: 'neighbour', jump: 'neighbour', pool: [], custom: [], dwell: {} });
    expect(cleanSettings({ every: 0.5, everyStops: 9 }).every).toBe(0.5);
    expect(cleanSettings({ every: 40 }).every).toBe(40);
    expect(cleanSettings({ every: -1 }, old).every).toBe(12);
    expect(cleanSettings({ every: 'x' }).every).toBe(DEFAULT_AUTOPILOT.every);
    const s = cleanSettings({ moveBy: 'minutes', order: 'custom', jump: 'anywhere', hold: true, pool: ['slow-tide', 'slow-tide', 3, 'Bad Id'], custom: ['a', 'b'], dwell: { 'slow-tide': 2, x: -1, y: 'z' } });
    expect(s).toMatchObject({ moveBy: 'minutes', order: 'custom', jump: 'anywhere', hold: true, pool: ['slow-tide'], custom: ['a', 'b'], dwell: { 'slow-tide': 2 } });
    expect(cleanSettings({ moveBy: 'hours', order: 'alphabet' }, s)).toMatchObject({ moveBy: 'minutes', order: 'custom' });
  });
});

describe('the move schedule', () => {
  const secs = (n: number) => () => n;
  test('by sections: every times the dwell', () => {
    const p = plan({ every: 4, dwell: { 'slow-tide': 2 } });
    expect(dwellFor(p, 'slow-tide')).toBe(8);
    expect(moveDue(p, 'garage-nights', 0, 0, secs(3))).toBe(false);
    expect(moveDue(p, 'garage-nights', 0, 0, secs(4))).toBe(true);
    expect(moveDue(p, 'slow-tide', 0, 0, secs(7))).toBe(false);
    expect(moveDue(p, 'slow-tide', 0, 0, secs(8))).toBe(true);
  });
  test('by minutes, fractions too', () => {
    const p = plan({ moveBy: 'minutes', every: 2.5, dwell: { 'slow-tide': 0.5 } });
    expect(moveDue(p, 'garage-nights', 0, 2.4 * MIN)).toBe(false);
    expect(moveDue(p, 'garage-nights', 0, 2.5 * MIN)).toBe(true);
    expect(moveDue(p, 'slow-tide', 0, 1.25 * MIN)).toBe(true);
  });
  test('hold never moves', () => {
    expect(moveDue(plan({ hold: true, every: 1 }), 'garage-nights', 0, 0, secs(999))).toBe(false);
    expect(moveDue(plan({ hold: true, moveBy: 'minutes', every: 1 }), 'garage-nights', 0, 999 * MIN)).toBe(false);
  });
  test('the pool keeps moves inside it (empty: every synced station)', () => {
    expect(poolOf(plan()).map((s) => s.id)).toEqual(ids);
    expect(poolOf(plan({ pool: ['slow-tide', 'ozo-live', 'nope'] })).map((s) => s.id)).toEqual(['slow-tide']);
    const p = plan({ pool: ['slow-tide', 'garage-nights', 'deep-and-dubby'] });
    for (const order of ['neighbour', 'shuffle'] as const) for (const r of [0, 0.4, 0.99]) {
      const n = nextStation({ ...p, order }, 'slow-tide', [], r)!;
      expect(p.pool).toContain(n); expect(n).not.toBe('slow-tide');
    }
    expect(nextStation(plan({ pool: ['slow-tide'] }), 'slow-tide', [], 0)).toBeNull();
  });
  test('custom order runs through the list and wraps; skips stations outside the pool', () => {
    const p = plan({ order: 'custom', custom: ['slow-tide', 'garage-nights', 'neon-dusk'] });
    expect(nextStation(p, 'slow-tide', [], 0)).toBe('garage-nights');
    expect(nextStation(p, 'garage-nights', [], 0)).toBe('neon-dusk');
    expect(nextStation(p, 'neon-dusk', [], 0)).toBe('slow-tide');
    expect(nextStation(p, 'deep-and-dubby', [], 0)).toBe('slow-tide');
    expect(nextStation(p, null, [], 0)).toBe('slow-tide');
    expect(nextStation({ ...p, pool: ['slow-tide', 'neon-dusk'] }, 'slow-tide', [], 0)).toBe('neon-dusk');
    expect(nextStation({ ...p, custom: [] }, 'slow-tide', [], 0)).toBeNull();
  });
  test('shuffle and jump anywhere avoid the recent ones; neighbour stays near', () => {
    const recent = ids.filter((x) => x !== 'neon-dusk' && x !== 'slow-tide');
    expect(nextStation(plan({ order: 'shuffle' }), 'slow-tide', recent, 0.5)).toBe('neon-dusk');
    expect(nextStation(plan({ jump: 'anywhere' }), 'slow-tide', recent, 0.9)).toBe('neon-dusk');
    const near = new Set([0, 0.5, 0.99].map((r) => nextStation(plan(), 'deep-and-dubby', [], r)));
    expect(near.size).toBeLessThanOrEqual(3);
    expect(near.has('deep-and-dubby')).toBe(false);
  });
});

describe('the server: next, previous and the schedule', () => {
  test('ticks by minutes with dwell; hold stops it; next and previous walk the history', async () => {
    const at = { t: Date.UTC(2026, 11, 8, 20) }, a = new Autopilot(null, () => at.t);
    a.rand = () => 0;
    a.set({ moveBy: 'minutes', every: 5, order: 'custom', custom: ['slow-tide', 'garage-nights', 'neon-dusk'], dwell: { 'garage-nights': 2 } });
    a.tune('slow-tide', 'you'); a.engage();
    at.t += 4 * MIN; expect(a.tick()).toBeNull();
    at.t += 1 * MIN; expect(a.tick()).toBe('garage-nights');
    at.t += 9 * MIN; expect(a.tick()).toBeNull(); // dwell 2: ten minutes here
    at.t += 1 * MIN; expect(a.tick()).toBe('neon-dusk');
    a.set({ hold: true }); at.t += 60 * MIN; expect(a.tick()).toBeNull();
    expect(a.next()).toBe('slow-tide'); // Next works while held
    expect(a.steering().who).toBe('autopilot'); // and is not a touch
    expect(a.prev()).toBe('neon-dusk');
    expect(a.prev()).toBe('garage-nights');
    expect(a.prev()).toBe('slow-tide');
    expect(a.prev()).toBeNull();
    const post = (p: string) => ({ m: 'POST', p, req: new Request(`http://127.0.0.1:47137${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }) });
    expect((await pilotRoutes(post('/api/broadcast/autopilot/next'), a))!.status).toBe(200);
    expect(a.tuned?.id).toBe('garage-nights');
    expect((await pilotRoutes(post('/api/broadcast/autopilot/prev'), a))!.status).toBe(200);
    expect(a.tuned?.id).toBe('slow-tide');
    expect((await pilotRoutes(post('/api/broadcast/autopilot/prev'), a))!.status).toBe(409);
  });
  test('by sections, with the clock counted by the station', () => {
    const at = { t: 0 }, a = new Autopilot(null, () => at.t);
    let n = 0; a.sections = () => n;
    a.set({ every: 3, order: 'custom', custom: ['slow-tide', 'garage-nights'] });
    a.tune('slow-tide', 'you'); a.engage();
    n = 2; expect(a.tick()).toBeNull();
    n = 3; expect(a.tick()).toBe('garage-nights');
  });
});
