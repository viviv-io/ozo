import { describe, expect, test } from 'bun:test';
import { MAX_STEP, maxStep, renderEvents } from './laws';
import { FLOOR, SILENT_FRAME, follow, levelFromMeter, stepLevel, type LevelFrame } from './level';
import { BASE, HP_OPEN, LP_OPEN, Lane, TapeDeck, barGrid, logSweep, nowPlayable, registerPlayable } from './playable';
import { FakeContext, type FakeParam } from './testkit';
import { insertTypes } from './inserts';

const SR = 48000;
const deck = () => { const c = new FakeContext(); return { c, d: new TapeDeck(c as unknown as BaseAudioContext) }; };
const render = (l: Lane, seconds: number, start: number) => renderEvents(start, (l.p as unknown as FakeParam).events, SR, seconds);
const START = { dry: 1, wet: 0, delay: BASE, lp: LP_OPEN, hp: HP_OPEN, gate: 1 } as const;

/** Render every lane and check: gains never step more than MAX_STEP a sample; where the delay line is audible its
 *  read point moves smoothly (no jump: a tape speed within limits); and it ends back at idle. */
function checkClean(d: TapeDeck, seconds: number) {
  const r = Object.fromEntries(Object.entries(d.lanes).map(([k, l]) => [k, render(l, seconds, START[k as keyof typeof START])])) as Record<keyof typeof START, Float32Array>;
  expect(maxStep(r.dry)).toBeLessThanOrEqual(MAX_STEP);
  expect(maxStep(r.wet)).toBeLessThanOrEqual(MAX_STEP);
  expect(maxStep(r.gate)).toBeLessThanOrEqual(MAX_STEP);
  let worst = 0;
  for (let i = 1; i < r.delay.length; i++) {
    const audible = r.wet[i]! * r.gate[i]!;
    if (audible > 0.01) worst = Math.max(worst, Math.abs(r.delay[i]! - r.delay[i - 1]!));
  }
  expect(worst * SR).toBeLessThan(4.6); // |1 - speed| under 4.6: never a jump on an audible path
  const n = r.dry.length - 1;
  expect(r.dry[n]).toBeCloseTo(1, 5); expect(r.wet[n]).toBeCloseTo(0, 5); expect(r.gate[n]).toBeCloseTo(1, 5);
  expect(r.delay[n]).toBeCloseTo(BASE, 5); expect(r.lp[n]).toBeCloseTo(LP_OPEN, 0); expect(r.hp[n]).toBeCloseTo(HP_OPEN, 0);
  return r;
}

describe('level store maths', () => {
  test('follow: fast attack, slow release, exact at zero time constants', () => {
    expect(follow(0, 1, 0.03, 0.03, 0.35)).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(follow(1, 0, 0.03, 0.03, 0.35)).toBeGreaterThan(0.9);
    expect(follow(0.2, 0.7, 0.01, 0, 1)).toBe(0.7);
  });
  test('a hit decays in about 120 ms; peak holds then falls; silence stops playing', () => {
    let f: LevelFrame = { ...SILENT_FRAME };
    f = stepLevel(f, { playing: true, level: 0.6, low: 0.8, mid: 0.4, high: 0.3, onset: 1 }, 1 / 60, 140);
    expect(f.onset).toBe(1); expect(f.peak).toBe(0.6); expect(f.tempo).toBe(140);
    for (let i = 0; i < 7; i++) f = stepLevel(f, { playing: true, level: 0.6, low: 0.8, mid: 0.4, high: 0.3, onset: 0 }, 1 / 60, 140);
    expect(f.onset).toBeLessThan(0.4);
    expect(f.playing).toBe(true);
    for (let i = 0; i < 180; i++) f = stepLevel(f, null, 1 / 60);
    expect(f.playing).toBe(false); expect(f.rms).toBeLessThan(FLOOR); expect(f.tempo).toBeNull();
  });
  test('bass counts as low; junk input reads as 0', () => {
    const f = stepLevel({ ...SILENT_FRAME }, { playing: true, level: NaN, bass: 1, low: 0.2, mid: -1, high: 9, onset: 0 }, 1);
    expect(f.rms).toBe(0); expect(f.low).toBeGreaterThan(0.9); expect(f.mid).toBe(0); expect(f.high).toBeLessThanOrEqual(1);
  });
  test('a bus meter as a source: level, bands and an onset on a jump', () => {
    let v = { rms: 0.01, peak: 0.02 };
    const src = levelFromMeter(() => v);
    src();
    v = { rms: 0.2, peak: 0.5 };
    const s = src()!;
    expect(s.playing).toBe(true); expect(s.level).toBeCloseTo(0.6); expect(s.onset).toBeGreaterThan(0);
  });
});

describe('playable deck', () => {
  test('idle it is transparent: dry 1, wet 0, filters open, gate 1', () => {
    const { d } = deck();
    expect(d.lanes.dry.valueAt(0)).toBe(1); expect(d.lanes.wet.valueAt(0)).toBe(0);
    expect(d.lanes.lp.valueAt(0)).toBe(LP_OPEN); expect(d.lanes.hp.valueAt(0)).toBe(HP_OPEN); expect(d.free).toBe(true);
  });
  test('lane holds the exact value mid-ramp when interrupted', () => {
    const { d } = deck();
    d.lanes.dry.ramp(0, 1);
    expect(d.lanes.dry.hold(0.25)).toBeCloseTo(0.75, 6);
    expect(d.lanes.dry.valueAt(0.9)).toBeCloseTo(0.75, 6);
  });
  test('spark: a stutter on the grid with clean edges, back to idle', () => {
    const { c, d } = deck();
    c.currentTime = 0.1;
    d.spark(0.25, 0.107, 3);
    const r = checkClean(d, 1.2);
    // the line reads slice k behind during repeat k
    expect(r.delay[Math.round((0.25 + 0.107 * 2 + 0.05) * SR)]).toBeCloseTo(BASE + 2 * 0.107, 5);
    expect(d.free).toBe(false);
    c.currentTime = 1;
    expect(d.free).toBe(true);
  });
  test('scratch: the read point follows the hand, springs back on release', () => {
    const { c, d } = deck();
    for (let i = 0; i < 30; i++) { c.currentTime = 0.1 + i / 60; d.scratch(i < 15 ? -1 : 2, 1 / 60); }
    c.currentTime = 0.1 + 30 / 60;
    expect(d.lanes.delay.valueAt(c.currentTime)).toBeGreaterThan(BASE); // went backwards more than forwards
    d.scratchEnd();
    checkClean(d, 1.2);
  });
  test('freeze: tape stop to silence, then spin up', () => {
    const { c, d } = deck();
    c.currentTime = 0.05;
    d.tapeStop(0.9);
    expect(d.state).toBe('stopped'); expect(d.free).toBe(false);
    expect(d.lanes.wet.valueAt(1.0)).toBe(0); expect(d.lanes.dry.valueAt(1.0)).toBe(0);
    c.currentTime = 1.5;
    d.spinUp(0.35);
    checkClean(d, 2.5);
  });
  test('rewind: a backwards spin, back in on the beat', () => {
    const { c, d } = deck();
    c.currentTime = 0.1;
    d.spinBack(1.0, 0.6);
    const r = checkClean(d, 1.6);
    expect(r.dry[Math.round(0.98 * SR)]).toBeCloseTo(0, 5);
    expect(r.dry[Math.round(1.03 * SR)]).toBeCloseTo(1, 5);
  });
  test('warp ends exactly in time (the line comes back to BASE)', () => {
    const { c, d } = deck();
    c.currentTime = 0.2;
    d.warp(0.86, 0.28);
    checkClean(d, 1.6);
  });
  test('charge and drop on the beat', () => {
    const { c, d } = deck();
    c.currentTime = 0.1;
    d.charge(4);
    c.currentTime = 2.1;
    expect(d.charged()).toBeCloseTo(2, 5);
    expect(d.lanes.hp.valueAt(2.1)).toBeGreaterThan(200);
    d.drop(2.5);
    const r = checkClean(d, 3);
    expect(r.hp[Math.round(2.45 * SR)]).toBeGreaterThan(200);
  });
  test('sweep and back to open', () => {
    const { c, d } = deck();
    c.currentTime = 0.1; d.sweep(-1);
    expect(d.lanes.lp.valueAt(0.3)).toBeCloseTo(280, 0);
    c.currentTime = 0.4; d.sweep(1);
    expect(d.lanes.hp.valueAt(0.6)).toBeCloseTo(1800, 0);
    c.currentTime = 0.8; d.sweep(0, 0.6);
    checkClean(d, 2);
  });
  test('powers interrupting each other stay click-free and end at idle', () => {
    const { c, d } = deck();
    c.currentTime = 0.1; d.spark(0.15, 0.1, 3);
    c.currentTime = 0.2; d.warp(1);
    c.currentTime = 0.5; d.tapeStop(0.6);
    c.currentTime = 0.8; d.spinUp();
    c.currentTime = 1.0; d.spinBack(1.8);
    c.currentTime = 1.2; d.reset();
    checkClean(d, 2.5);
  });
  test('logSweep and the beat grid', () => {
    expect(logSweep(100, 1600, 0.5)).toBeCloseTo(400, 6);
    const g = barGrid(10, 2); // 120 bpm: a beat is 0.5 s
    expect(g.secPerBeat).toBe(0.5);
    expect(g.next(10.01, 1)).toBeCloseTo(10.5); expect(g.next(10.5, 1)).toBeCloseTo(10.5); expect(g.next(10.6, 0.25)).toBeCloseTo(10.625);
  });
  test('registry: the newest playing engine wins; none playing is null; registered as an insert type', () => {
    let aOn = true, bOn = false;
    const offA = registerPlayable({ id: 'a', label: 'A', deck: null, playing: () => aOn });
    const offB = registerPlayable({ id: 'b', label: 'B', deck: null, playing: () => bOn });
    expect(nowPlayable()?.id).toBe('a');
    bOn = true; expect(nowPlayable()?.id).toBe('b');
    aOn = bOn = false; expect(nowPlayable()).toBeNull();
    offA(); offB();
    expect(insertTypes().some((t) => t.type === 'playable')).toBe(true);
  });
});
