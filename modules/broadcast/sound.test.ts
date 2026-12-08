import { expect, test } from 'bun:test';
import { defaultSound, fmMix, mergeSound, readSound } from './sound';

test('defaults: fewer instruments, the arps off', () => {
  const s = defaultSound();
  expect(s.layers.arps.on).toBe(false);
  expect(fmMix(s).arps).toBe(0);
  expect(fmMix(s).bass).toBe(1);
  expect(s.murum.on).toBe(false);
});

test('bad JSON falls back to the defaults, values are clamped', () => {
  expect(readSound(null)).toEqual(defaultSound());
  const s = readSound({ layers: { lead: { on: 'x', level: 9 } }, murum: { level: -3, layers: { fire: 2 } }, leadBlocked: ['a', 'a', 3] });
  expect(s.layers.lead).toEqual({ on: true, level: 2 });
  expect(s.murum.level).toBe(0);
  expect(s.murum.layers.fire).toBe(1);
  expect(s.leadBlocked).toEqual(['a']);
});

test('a patch changes only what it names', () => {
  const s = mergeSound(defaultSound(), { layers: { arps: { on: true } }, murum: { on: true, layers: { birds: 0.1 } } });
  expect(s.layers.arps).toEqual({ on: true, level: 0.6 });
  expect(s.layers.lead.level).toBe(0.8);
  expect(s.murum.on).toBe(true);
  expect(s.murum.layers.birds).toBe(0.1);
  expect(s.murum.layers.water).toBe(0.6);
});
