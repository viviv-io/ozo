import { describe, expect, test } from 'bun:test';
import {
  DriftDropouts, FrameStats, LongTasks, browserUnderruns, cpuPercent, fpsTone, loadTone, lufsText, lufsTone, mb,
  overallTone, pct, stripLine, vmStatUsed, type Snapshot,
} from './stats';

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  audio: { load: 0.42, source: 'capacity', drift: 0, dropouts: 1, underruns: 2, contexts: 1, latencyMs: 12 },
  main: { fps: 59.6, worstFrame: 20, longTasks: 0, longest: 0, busy: 0 },
  memory: { used: 120 * 1024 ** 2, limit: 4096 * 1024 ** 2 },
  voices: [{ name: 'wawaw', voices: 3, held: 2 }, { name: 'tabat', voices: 1, held: 1 }],
  lufs: { momentary: -12.04, shortTerm: -14.36 },
  machine: { cpu: 37.2, load: [2, 1.5, 1], memUsed: 8 * 1024 ** 3, memTotal: 16 * 1024 ** 3, gpu: 12, streams: [] },
  ...over,
});

describe('HUD maths', () => {
  test('frame rate over a one-second window, and the worst gap', () => {
    const f = new FrameStats(1000);
    expect(f.fps()).toBeNull();
    for (let t = 0; t <= 1000; t += 1000 / 60) f.push(t);
    expect(Math.round(f.fps()!)).toBe(60);
    f.push(1100);
    expect(Math.round(f.worst())).toBe(Math.round(1100 - 1000));
  });
  test('long tasks slide out of a ten-second window; busy share is capped at 1', () => {
    const l = new LongTasks(10_000);
    l.add(0, 120); l.add(5000, 80); l.add(9000, 400);
    expect(l.summary(9500)).toEqual({ count: 3, totalMs: 600, longest: 400, busy: 0.06 });
    expect(l.summary(12_000).count).toBe(2);
    const big = new LongTasks(100); big.add(0, 500);
    expect(big.summary(50).busy).toBe(1);
  });
  test('dropouts: one per new second the clock loses more than 5 ms; repeats of the same reading are not counted twice', () => {
    const d = new DriftDropouts();
    expect(d.push(0)).toBe(0);
    expect(d.push(-0.02)).toBe(1);
    expect(d.push(-0.02)).toBe(1);
    expect(d.push(-0.003)).toBe(1);
    expect(d.push(-0.011)).toBe(2);
  });
  test('browser underruns from whichever field the browser has', () => {
    expect(browserUnderruns({ underrunEvents: 4 })).toBe(4);
    expect(browserUnderruns({ fallbackFramesEvents: 2 })).toBe(2);
    expect(browserUnderruns(undefined)).toBeNull();
    expect(browserUnderruns({ other: 1 })).toBeNull();
  });
  test('machine CPU from os.cpus deltas, across cores', () => {
    const a = [{ user: 100, nice: 0, sys: 50, idle: 850, irq: 0 }, { user: 0, nice: 0, sys: 0, idle: 1000, irq: 0 }];
    const b = [{ user: 200, nice: 0, sys: 100, idle: 900, irq: 0 }, { user: 50, nice: 0, sys: 0, idle: 1150, irq: 0 }];
    expect(cpuPercent(a, b)).toBe(50);
    expect(cpuPercent([], b)).toBeNull();
  });
  test('vm_stat: active + wired + compressed pages', () => {
    const t = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:  100.\nPages active:  1000.\nPages wired down:  500.\nPages occupied by compressor:  250.\n';
    expect(vmStatUsed(t)).toBe(1750 * 16384);
    expect(vmStatUsed('nothing')).toBeNull();
  });
  test('formatting and tones', () => {
    expect(pct(0.425)).toBe('43%');
    expect(pct(null)).toBe('–');
    expect(mb(1536 * 1024 ** 2)).toBe('1.5 GB');
    expect(mb(5 * 1024 ** 2)).toBe('5 MB');
    expect(lufsText(-Infinity)).toBe('–∞');
    expect(lufsText(-14.36)).toBe('-14.4');
    expect([loadTone(0.5), loadTone(0.75), loadTone(0.95), loadTone(null)]).toEqual(['ok', 'warn', 'bad', 'idle']);
    expect([fpsTone(60), fpsTone(40), fpsTone(20)]).toEqual(['ok', 'warn', 'bad']);
    expect([lufsTone(-14), lufsTone(-8), lufsTone(-3), lufsTone(-70)]).toEqual(['ok', 'warn', 'bad', 'idle']);
  });
  test('the strip line and the overall tone', () => {
    expect(stripLine(snap())).toBe('audio 42% · 3 drop · 60 fps · 120 MB · 4 v · -14.4 LUFS · cpu 37%');
    expect(stripLine(snap({ voices: [], lufs: null, machine: null, memory: { used: null, limit: null } }))).toBe('audio 42% · 3 drop · 60 fps');
    expect(overallTone(snap(), 0)).toBe('ok');
    expect(overallTone(snap(), 1)).toBe('warn');
    expect(overallTone(snap({ audio: { ...snap().audio, load: 0.97 } }), 0)).toBe('bad');
  });
});

import { addHudAction, hudActions } from './slots';
test('HUD header actions: add, replace by id, remove', () => {
  const v0 = hudActions.version();
  const a = () => 'A', b = () => 'B';
  const offA = addHudAction('perf-mode', a);
  addHudAction('perf-mode', b);
  expect(hudActions.all().filter(([id]) => id === 'perf-mode').map(([, r]) => r())).toEqual(['B']);
  offA(); // a stale removal leaves the newer one
  expect(hudActions.all().some(([id]) => id === 'perf-mode')).toBe(true);
  expect(hudActions.version()).toBeGreaterThan(v0);
});
