// starfield sky: the pure parts (scheduling and frequency, the snooze, ranking to target, moods, where items open,
// the state JSON round trip, the event timeline, the gravity sim and the bridge's message reading).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleared, eventGapMs, eventsActive, hash, kindFor, loadEvents, moodFor, normalize, openUrl, pickTarget, placeFor, saveEvents, shortTitle, snoozeEnd, snoozed, DEFAULT_EVENTS, type AttentionItem } from './director';
import { DEFAULT_LOOK, MOOD_PULL, SKY_MASKS, moodLook, parseSkyState, readLook, skyMaskImage, stateJson, emotionState } from './look';
import { ARRIVE, CELEBRATE, HOLD, LEAVE, endsAt, eventFrame, isOver, type SkyEvent } from './events';
import { GravitySim, PACK_SIZE } from './classic/gravity';
import { readEventMessage, sameRect } from './bridge';
import { MELD_PERIOD, meldBodies, meldCloseness } from './meld';
import { WORMHOLE_DEFAULT, wormholePresets } from './look';
import { emotionById } from './iris/emotions';

const item = (id: string, weight = 2, ageDays = 1): AttentionItem => ({ id, source: 'waiting', title: `Item ${id}`, ageDays, weight, open: { kind: 'page', port: 1112, path: '/docs/x' } });
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe('scheduling and frequency', () => {
  test('calm when nothing waits', () => expect(eventGapMs(0, 10, 'normal', 0.5)).toBeNull());
  test('more waiting comes sooner', () => expect(eventGapMs(40, 1, 'normal', 0.5)!).toBeLessThan(eventGapMs(1, 1, 'normal', 0.5)!));
  test('older waits come sooner', () => expect(eventGapMs(3, 30, 'normal', 0.5)!).toBeLessThan(eventGapMs(3, 0, 'normal', 0.5)!));
  test('frequency setting scales it', () => {
    expect(eventGapMs(3, 1, 'lively', 0.5)!).toBeLessThan(eventGapMs(3, 1, 'normal', 0.5)!);
    expect(eventGapMs(3, 1, 'calm', 0.5)!).toBeGreaterThan(eventGapMs(3, 1, 'normal', 0.5)!);
  });
  test('every few minutes: within 1.5..20 min before jitter, irregular with jitter', () => {
    for (const n of [1, 5, 116, 10_000]) for (const f of ['calm', 'normal', 'lively'] as const) {
      const g = eventGapMs(n, 400, f, 0.5)! / 60_000;
      expect(g).toBeGreaterThanOrEqual(1.5 * 0.99); expect(g).toBeLessThanOrEqual(20 * 1.01);
    }
    expect(eventGapMs(5, 1, 'normal', 0)).not.toBe(eventGapMs(5, 1, 'normal', 1));
  });
});

describe('ranking to target', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => item(id));
  test('empty list, no target', () => expect(pickTarget([], [], 0.5)).toBeNull());
  test('the most important comes up most often', () => {
    const n: Record<string, number> = {};
    for (let i = 0; i < 1000; i++) { const t = pickTarget(items, [], i / 1000)!; n[t.id] = (n[t.id] ?? 0) + 1; }
    expect(n.a!).toBeGreaterThan(n.b!); expect(n.b!).toBeGreaterThan(n.c!); expect(n.e!).toBeGreaterThan(0);
  });
  test('recently shown are skipped unless nothing else is left', () => {
    expect(pickTarget(items, ['a'], 0)!.id).toBe('b');
    expect(pickTarget([item('a')], ['a'], 0.3)!.id).toBe('a');
  });
  test('kinds rotate and places stay in the upper middle', () => {
    expect(new Set([0, 1, 2].map((n) => kindFor('x', n))).size).toBe(3);
    for (const id of ['a', 'pass-halo', 'waiting-3']) { const p = placeFor(id); expect(p.x).toBeGreaterThanOrEqual(0.1); expect(p.x).toBeLessThanOrEqual(0.28); expect(p.y).toBeGreaterThanOrEqual(0.2); expect(p.y).toBeLessThanOrEqual(0.52); }
    expect(hash('abc')).toBe(hash('abc'));
  });
  test('titles are short enough to read across the room', () => {
    expect(shortTitle('Short one')).toBe('Short one');
    const t = shortTitle('Quitting Live: Don\'t Save Patch Library.als because it has a test change');
    expect(t.length).toBeLessThanOrEqual(34); expect(t.endsWith('…')).toBe(true);
  });
  test('the API answer is read tolerantly', () => {
    expect(normalize(null)).toEqual({ count: 0, bySource: {}, items: [] });
    expect(normalize({ items: [item('a'), { bad: 1 }] }).items.length).toBe(1);
  });
});

describe('moods', () => {
  const now = 1000;
  test('one at a time, in order', () => {
    expect(moodFor({ count: 0, typingUntil: 0, doneUntil: 0, now })).toBe('idle');
    expect(moodFor({ count: 3, typingUntil: 0, doneUntil: 0, now })).toBe('waiting');
    expect(moodFor({ count: 3, typingUntil: 0, doneUntil: 2000, now })).toBe('done');
    expect(moodFor({ count: 3, typingUntil: 2000, doneUntil: 2000, now })).toBe('listening');
  });
  test('an item clears when the count drops, not on the first fetch', () => {
    expect(cleared(null, 3)).toBe(false); expect(cleared(4, 3)).toBe(true); expect(cleared(3, 4)).toBe(false);
  });
  test('waiting warms the colour; idle leaves the look alone', () => {
    const base = parseSkyState(JSON.parse(readFileSync(join(import.meta.dir, 'states/violet-hour.json'), 'utf8'))).look;
    expect(moodLook(base, 'idle')).toBe(base);
    const warm = moodLook(base, 'waiting');
    const red = (h: string) => parseInt(h.slice(1, 3), 16), blue = (h: string) => parseInt(h.slice(5, 7), 16);
    expect(red(warm.palette[0]) - blue(warm.palette[0])).toBeGreaterThan(red(base.palette[0]) - blue(base.palette[0]));
    expect(MOOD_PULL.done).toBeGreaterThan(MOOD_PULL.waiting);
  });
});

describe('snooze and settings', () => {
  test('an hour, or tomorrow at 07:00', () => {
    const now = new Date(2026, 11, 6, 22, 15);
    expect(snoozeEnd('hour', now)).toBe(now.getTime() + 3_600_000);
    const t = new Date(snoozeEnd('tomorrow', now));
    expect([t.getDate(), t.getHours(), t.getMinutes()]).toEqual([7, 7, 0]);
  });
  test('events stop while snoozed or switched off', () => {
    expect(eventsActive({ ...DEFAULT_EVENTS }, 5)).toBe(true);
    expect(eventsActive({ ...DEFAULT_EVENTS, snoozeUntil: 10 }, 5)).toBe(false);
    expect(snoozed({ ...DEFAULT_EVENTS, snoozeUntil: 10 }, 11)).toBe(false);
    expect(eventsActive({ ...DEFAULT_EVENTS, enabled: false }, 5)).toBe(false);
  });
  test('saved and loaded through storage; junk falls back', () => {
    const s = mem();
    expect(loadEvents(s)).toEqual(DEFAULT_EVENTS);
    saveEvents({ enabled: false, frequency: 'lively', snoozeUntil: 99 }, s);
    expect(loadEvents(s)).toEqual({ enabled: false, frequency: 'lively', snoozeUntil: 99 });
    s.setItem('starfield.sky.events.v1', '{nope'); expect(loadEvents(s)).toEqual(DEFAULT_EVENTS);
  });
});

describe('where an item opens', () => {
  const mac = { protocol: 'http:', hostname: '127.0.0.1' }, phone = { protocol: 'https:', hostname: 'mac.tail0.ts.net' };
  test('a pass opens the Designs inbox', () => {
    expect(openUrl({ kind: 'pass', pass: 'halo-swarm' }, mac)).toBe('http://127.0.0.1:4377/p/halo-swarm/');
    expect(openUrl({ kind: 'pass', pass: 'halo-swarm' }, phone)).toBe('https://mac.tail0.ts.net:4377/p/halo-swarm/');
  });
  test('a page opens on its port, same host scheme', () => {
    expect(openUrl({ kind: 'page', port: 1112, path: '/docs/parcels/waiting-on-you' }, { protocol: 'http:', hostname: 'localhost' })).toBe('http://127.0.0.1:1112/docs/parcels/waiting-on-you');
    expect(openUrl({ kind: 'page', port: 5847, path: '/#/review' }, phone)).toBe('https://mac.tail0.ts.net:5847/#/review');
  });
});

describe('state JSON', () => {
  const dir = join(import.meta.dir, 'states');
  test('every state file parses and round-trips', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files).toEqual(expect.arrayContaining(['nebula-glass.json', 'violet-hour.json', 'undertow.json', 'orchid-meld.json', 'iris-eye.json']));
    for (const f of files) {
      const s = parseSkyState(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      expect(parseSkyState(JSON.parse(stateJson(s)))).toEqual(s);
    }
  });
  test('the purple melds run from violet into magenta and indigo', () => {
    for (const f of ['violet-hour', 'undertow', 'orchid-meld']) {
      const p = parseSkyState(JSON.parse(readFileSync(join(dir, `${f}.json`), 'utf8'))).look.palette.map((c) => c.toLowerCase());
      expect(p.includes('#a99bff')).toBe(true);
      for (const c of p) expect(parseInt(c.slice(5, 7), 16)).toBeGreaterThan(parseInt(c.slice(3, 5), 16)); // blue over green: purple family
    }
  });
  test('starfield shapes survive the round trip and draw a mask', () => {
    for (const mask of SKY_MASKS) {
      const s = { ...emotionState('idle'), name: `Shape ${mask}`, shape: { ...emotionState('idle').shape, mask }, sky: { hue: 0.3, tint: 0.1 } };
      const back = parseSkyState(JSON.parse(stateJson(parseSkyState(s))));
      expect(back.shape.mask).toBe(mask);
      expect(back.sky!.tint).toBe(0.35); // the glass never goes below 0.35
      expect(skyMaskImage(back.shape).startsWith(mask === 'none' ? 'none' : 'url(')).toBe(true);
    }
  });
  test('bad states are refused', () => {
    expect(() => parseSkyState({ version: 2 })).toThrow();
    expect(() => parseSkyState({ ...emotionState('idle'), shape: { ...emotionState('idle').shape, mask: 'cube' } })).toThrow();
  });
  test('looks are clamped and unknown fields dropped', () => {
    const l = readLook({ tint: 0, speed: 9, overlay: 'nope', mood: 'waiting', extra: 1 });
    expect(l.tint).toBe(0.35); expect(l.speed).toBe(2); expect(l.overlay).toBe(DEFAULT_LOOK.overlay); expect(l.mood).toBe('waiting');
    expect('extra' in l).toBe(false);
    expect(emotionById(readLook({ mood: 'idle' }).mood)).toBeTruthy();
  });
});

describe('Nebula Glass, the default', () => {
  test('captures the code defaults: Violet Hour, the default sky look, the glass, and the live mood', () => {
    const dir = join(import.meta.dir, 'states');
    const ng = parseSkyState(JSON.parse(readFileSync(join(dir, 'nebula-glass.json'), 'utf8')));
    const vh = parseSkyState(JSON.parse(readFileSync(join(dir, 'violet-hour.json'), 'utf8')));
    expect(ng.look).toEqual(vh.look); expect(ng.signal).toEqual(vh.signal);
    expect(readLook(ng.sky)).toEqual(DEFAULT_LOOK);
    expect(ng.live!.mood).toBe('waiting');
    const live = moodLook(vh.look, 'waiting');
    ng.live!.look.palette.forEach((c, i) => expect(c).toBe(live.palette[i]!));
    expect(ng.live!.look.swirl).toBeCloseTo(live.swirl, 4);
    expect((ng.glass as { cards: { radius: string } }).cards.radius).toBe('22px');
    expect(ng.candidate).toContain('ozo background');
  });
});

describe('the event timeline', () => {
  const e: SkyEvent = { id: 'waiting-3@1', itemId: 'waiting-3', kind: 'comet', title: 'Hello', url: 'x', x: 0.5, y: 0.3, start: 0, hold: HOLD };
  test('arrives, holds, leaves', () => {
    expect(eventFrame(e, 0).ev[3]).toBe(0);
    const held = eventFrame(e, ARRIVE.comet + 5000);
    expect(held.ev[3]).toBe(1); expect(held.label.a).toBe(1); expect(held.helper.mood).not.toBe('fly');
    expect(Math.hypot(held.ev[1] - 0.5, held.ev[2] - 0.3)).toBeLessThan(0.01); // the comet has slowed to its place
    expect(isOver(e, endsAt(e))).toBe(true); expect(endsAt(e)).toBe(ARRIVE.comet + HOLD + LEAVE);
  });
  test('a cleared item celebrates, then goes', () => {
    const c = { ...e, clearedAt: 20_000 };
    expect(eventFrame(c, 21_000).helper.mood).toBe('celebrate');
    expect(endsAt(c)).toBe(20_000 + CELEBRATE + LEAVE);
  });
  test('the wormhole spits out a quasar carrying the name; still frames are fully shown', () => {
    const w = { ...e, kind: 'wormhole' as const };
    const f = eventFrame(w, ARRIVE.wormhole + 1000);
    expect(f.ev3[2]).toBeGreaterThan(0.9); expect(f.label.x).toBeCloseTo(f.ev3[0] as number, 5);
    const s = eventFrame(w, 0, true);
    expect(s.ev[3]).toBe(1); expect(s.label.a).toBe(1); expect(s.helper.a).toBe(1);
  });
  test('calm: nothing changes faster than a slow ease', () => {
    let worst = 0;
    for (let t = 0; t < endsAt(e); t += 100) worst = Math.max(worst, Math.abs(eventFrame(e, t + 100).label.a - eventFrame(e, t).label.a));
    expect(worst).toBeLessThan(0.1); // under a tenth of the range per 100 ms: no flashing
  });
});

describe('gravity', () => {
  const look = { bodies: 2, gravity: 1, mergeRate: 2, quasars: 0.4 };
  const seeded = (s: number) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
  test('spawns a pair, fades it in, and melds it with a flare', () => {
    const sim = new GravitySim(seeded(7));
    let out = sim.step(0, look);
    out = sim.step(0.05, look);
    expect(out.length).toBe(PACK_SIZE); expect(out[0]).toBe(2);
    let flared = false;
    for (let t = 0.1; t < 240 && !flared; t += 0.1) { out = sim.step(t, look); if (out[3]! > 0.5) flared = true; }
    expect(flared).toBe(true);
  });
  test('the same seed gives the same sky', () => {
    const a = new GravitySim(seeded(3)), b = new GravitySim(seeded(3));
    for (let t = 0; t < 5; t += 0.1) { a.step(t, look); b.step(t, look); }
    expect(Array.from(a.out)).toEqual(Array.from(b.out));
  });
});

describe('the wormhole options', () => {
  test('meld: apart, one, apart again over a long cycle, smoothly', () => {
    expect(meldCloseness(0)).toBe(0); expect(meldCloseness(MELD_PERIOD / 2)).toBe(1); expect(meldCloseness(MELD_PERIOD)).toBeCloseTo(0, 6);
    let worst = 0, flare = 0;
    for (let t = 0; t < MELD_PERIOD; t += 0.1) {
      const a = meldBodies(t).bodies, b = meldBodies(t + 0.1).bodies;
      worst = Math.max(worst, Math.abs(b[3]! - a[3]!), Math.abs(b[13]! - a[13]!), Math.hypot(b[4]! - a[4]!, b[5]! - a[5]!));
      flare = Math.max(flare, a[3]!);
    }
    expect(worst).toBeLessThan(0.05); // no jumps, no flashes (100 ms steps)
    expect(flare).toBeGreaterThan(0.4); expect(flare).toBeLessThan(0.6);
    const one = meldBodies(MELD_PERIOD / 2).bodies;
    expect(one[13]).toBeCloseTo(0, 3); expect(one[6]!).toBeGreaterThan(0.06); // the second fades as the first grows
  });
  test('four options, one default, all wormhole-only; the meld ones bring the purple meld iris', () => {
    const files = readdirSync(join(import.meta.dir, 'states')).map((f) => parseSkyState(JSON.parse(readFileSync(join(import.meta.dir, 'states', f), 'utf8'))));
    const WORMHOLE_PRESETS = wormholePresets(files);
    expect(WORMHOLE_PRESETS.map((p) => p.id)).toEqual(['spiral-ripple', 'meld', 'kaleidoscope', 'wormhole-dream']);
    expect(WORMHOLE_DEFAULT).toBe('spiral-ripple');
    for (const p of WORMHOLE_PRESETS) {
      const l = readLook({ ...DEFAULT_LOOK, ...p.look });
      expect(l.kaleido === 0 || (l.kaleido >= 6 && l.kaleido <= 12)).toBe(true);
    }
    expect(WORMHOLE_PRESETS.find((p) => p.id === 'meld')!.state?.name).toBe('Orchid Meld');
    expect(readLook({}).spiral + readLook({}).meld + readLook({}).kaleido).toBe(0); // off by default: Nebula Glass unchanged
  });
});

describe('the bridge', () => {
  const e = { id: 'x@1', itemId: 'x', kind: 'flare', title: 'T', url: 'u', x: 0.4, y: 0.3, start: 1, hold: 10 };
  test('reads the posted shape, a bare event, JSON text and junk', () => {
    expect(readEventMessage({ type: 'event', event: e, mood: 'waiting' })).toEqual({ event: e as SkyEvent, mood: 'waiting' });
    expect(readEventMessage(e).event?.id).toBe('x@1');
    expect(readEventMessage(JSON.stringify({ type: 'event', event: null, mood: 'idle' }))).toEqual({ event: null, mood: 'idle' });
    expect(readEventMessage({ kind: 'nope' }).event).toBeNull();
  });
  test('hit rects within 2 px are the same', () => {
    expect(sameRect([0, 0, 10, 10], [1, 1, 10, 11])).toBe(true);
    expect(sameRect(null, null)).toBe(true); expect(sameRect(null, [0, 0, 1, 1])).toBe(false);
  });
});
