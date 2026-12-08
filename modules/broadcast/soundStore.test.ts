import { describe, expect, test } from 'bun:test';
import { defaultSound, fmEngineLevels, murumParams, stationTune, mergeSound } from './sound';
import { LIKES_MAX, METERS_STALE_MS, SoundStore } from './soundStore';
import { murumPlan } from '../../src/pages/broadcast/murum';
import { PRESETS } from '../synths/nature/params';
import { cleanMeters } from './meterTap';

describe('live strip meters', () => {
  test('cleanMeters keeps finite 0..1 levels', () => {
    expect(cleanMeters({ pipip: { rms: 0.2, peak: 0.5 }, bad: { rms: 'x' }, nope: null })).toEqual({ pipip: { rms: 0.2, peak: 0.5 } });
    expect(cleanMeters({})).toEqual({});
    expect(cleanMeters(null)).toBeNull();
  });
  test('SoundStore holds meters until they go stale', () => {
    let t = 1_000;
    const st = new SoundStore(null, null, () => {}, () => {}, () => t);
    expect(st.meters()).toBeNull();
    st.setMeters({ tumut: { rms: 0.4, peak: 0.8 } });
    expect(st.meters()).toEqual({ tumut: { rms: 0.4, peak: 0.8 } });
    t += METERS_STALE_MS + 1;
    expect(st.meters()).toBeNull();
  });
});

describe('the stream sound on the server', () => {
  test('GET falls back to the defaults; POST merges, saves and counts', () => {
    const saved: unknown[] = [];
    const st = new SoundStore(null, null, (s) => saved.push(s));
    expect(st.get()).toEqual(defaultSound());
    const s = st.set({ layers: { arps: { on: true } }, murum: { on: true } });
    expect(s.layers.arps.on).toBe(true);
    expect(s.murum.on).toBe(true);
    expect(st.seq).toBe(1);
    expect(saved.length).toBe(1);
    expect(new SoundStore(saved[0], null).get()).toEqual(s);
  });
  test('likes: kept with their context, newest first, capped, removable', () => {
    let t = Date.UTC(2026, 11, 8);
    const kept: unknown[][] = [];
    const st = new SoundStore(null, null, () => {}, (l) => kept.push(l), () => (t += 1000));
    const a = st.like({ station: 'garage-nights', genre: 'uk-garage', engine: 'fm', look: 'x', stream: 'station' }, 'nice');
    st.set({ murum: { on: true } });
    const b = st.like({ station: null }, 42);
    expect(st.likes().map((l) => l.id)).toEqual([b.id, a.id]);
    expect(a.context).toEqual({ station: 'garage-nights', genre: 'uk-garage', engine: 'fm', look: 'x', stream: 'station' });
    expect(a.sound.murum.on).toBe(false);
    expect(b.sound.murum.on).toBe(true);
    expect(b.note).toBe('');
    expect(st.unlike(a.id)).toBe(true);
    expect(st.unlike('nope')).toBe(false);
    expect(st.likes().length).toBe(1);
    for (let i = 0; i < LIKES_MAX + 20; i++) st.like({}, '');
    expect(st.likes().length).toBe(LIKES_MAX);
    // read back defensively
    const back = new SoundStore(null, [...(kept.at(-1) as unknown[]), { junk: true }]);
    expect(back.likes().length).toBe(LIKES_MAX);
  });
});

describe('sound to engines', () => {
  test('stationTune: off layers are 0, a blocked forced lead is let go, blocked voices dropped', () => {
    const s = mergeSound(defaultSound(), { lead: 'ziriz-tine', leadBlocked: ['ziriz-tine', 'pipip'] });
    const t = stationTune(s);
    expect(t.mix.arps).toBe(0);
    expect(t.mix.lead).toBe(0.8);
    expect(t.lead).toBeNull();
    expect(t.voices['ziriz-tine']!.verdict).toBe('drop');
    expect(t.voices.pipip!.verdict).toBe('drop');
    expect(stationTune(mergeSound(defaultSound(), { lead: 'tabat-keys' })).lead).toBe('tabat-keys');
  });
  test('fmEngineLevels: one gain per fm engine, 0 when off', () => {
    const l = fmEngineLevels(mergeSound(defaultSound(), { engines: { pipip: { on: false }, wubuw: { level: 1.5 } } }));
    expect(l.pipip).toBe(0);
    expect(l.wubuw).toBe(1.5);
    expect(l.tumut).toBe(1);
    expect(Object.keys(l)).not.toContain('murum');
  });
  test('murum: a scene is its preset, else the pad and layers; out.level is the fader', () => {
    const d = defaultSound().murum;
    const p = murumParams({ ...d, level: 0.4 });
    expect(p['scene.time']).toBe(d.time);
    expect(p['water.level']).toBe(d.layers.water);
    expect(p['out.level']).toBe(0.4);
    const sc = murumParams({ ...d, scene: 'Campfire', level: 0.3 });
    expect(sc).toEqual({ ...PRESETS.find((x) => x.name === 'Campfire')!.values, 'out.level': 0.3 });
    expect(murumParams({ ...d, scene: 'no such' })['scene.time']).toBe(d.time);
  });
  test('murum on the stream: off (or its strip off) is gain 0; on is its strip', () => {
    expect(murumPlan(defaultSound()).gain).toBe(0);
    expect(murumPlan(mergeSound(defaultSound(), { murum: { on: true } })).gain).toBe(1);
    expect(murumPlan(mergeSound(defaultSound(), { murum: { on: true }, engines: { murum: { level: 0.5 } } })).gain).toBe(0.5);
    expect(murumPlan(mergeSound(defaultSound(), { murum: { on: true }, engines: { murum: { on: false } } })).gain).toBe(0);
  });
});
