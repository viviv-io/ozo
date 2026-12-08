import { describe, expect, test } from 'bun:test';
import { CALM_S, Headroom, LEVELS } from './headroom';

/** Drive pumps every 25 ms; `gaps` maps a time (s) to a stall (s) at that moment. */
function run(h: Headroom, seconds: number, stall: (t: number) => number = () => 0.025) {
  let t = 0;
  while (t < seconds) { const g = Math.max(0.025, stall(t)); t += g; h.pump(t, g); }
  return t;
}

describe('Headroom', () => {
  test('starts at the base lookahead and stays there on a quiet machine', () => {
    const h = new Headroom();
    run(h, 60);
    expect(h.ahead).toBe(LEVELS[0]);
    expect(h.late).toBe(0); expect(h.steps).toBe(0);
  });
  test('a stall near the lookahead steps it up, enough to cover the stall', () => {
    const h = new Headroom();
    h.pump(10, 0.15); // 150 ms against 200 ms: close to late
    expect(h.ahead).toBeGreaterThan(0.2);
    h.pump(20, 0.5); // a 500 ms stall
    expect(h.ahead * 0.55).toBeGreaterThanOrEqual(0.5 - 1e-9);
  });
  test('late timers are counted', () => {
    const h = new Headroom();
    h.pump(1, 0.3);
    expect(h.late).toBe(1);
  });
  test('steps back down one level at a time after a calm spell, never flapping', () => {
    const h = new Headroom();
    h.pump(1, 0.5);
    const top = h.level;
    expect(top).toBeGreaterThan(0);
    run(h, CALM_S - 5); // not calm long enough
    let t = 2;
    for (let k = 0; k < 400; k++) { t += 0.025; h.pump(t, 0.025); }
    expect(h.level).toBe(top); // 10 s in: still up
    for (let k = 0; k < 4000; k++) { t += 0.025; h.pump(t, 0.025); }
    expect(h.level).toBeLessThan(top);
    const before = h.steps;
    t += 0.025; h.pump(t, 0.025);
    expect(h.steps - before).toBeLessThanOrEqual(1);
  });
  test('steps up are rate limited', () => {
    const h = new Headroom();
    h.pump(1, 0.15); const a = h.level;
    h.pump(1.1, 0.15); // inside the cooldown
    expect(h.level).toBe(a);
  });
  test('low mode never moves; safe mode never goes under 0.7 s', () => {
    const low = new Headroom(); low.setMode('low'); low.pump(1, 0.9);
    expect(low.ahead).toBe(0.2);
    const safe = new Headroom(); safe.setMode('safe');
    expect(safe.ahead).toBe(0.7);
    run(safe, 120);
    expect(safe.ahead).toBe(0.7);
  });
});
