// starfield classic: settings and the shader text (the sim is tested in ../sky.test.ts).
import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CLASSIC_DEFAULT, readClassic } from './classic';
import { CLASSIC_FRAG, COMMON } from './shader';
import json from './classic.json';

test('the default is classic.json, the native Gravity preset', () => {
  expect(CLASSIC_DEFAULT).toEqual(json as typeof CLASSIC_DEFAULT);
  expect(CLASSIC_DEFAULT).toMatchObject({ mode: 'gravity', speed: 0.5, intensity: 0.9, hue: 0.2, bodies: 2, gravity: 1, mergeRate: 1, emission: 0.6, quasars: 0.4, ground: '#05050a', maxFps: 30 });
});
test('settings are clamped; junk and unknown fields fall back or go', () => {
  const s = readClassic({ speed: 9, bodies: 0, mode: 'nope', ground: 'red', extra: 1, maxFps: 500 });
  expect(s.speed).toBe(2); expect(s.bodies).toBe(1); expect(s.mode).toBe('gravity'); expect(s.ground).toBe('#05050a'); expect(s.maxFps).toBe(60);
  expect('extra' in s).toBe(false);
  expect(readClassic(null)).toEqual(CLASSIC_DEFAULT);
});
test('portable: no app, React, iris or Swift imports, and the shader has no events', () => {
  const dir = import.meta.dir;
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/from '([^']+)'/g)) expect(m[1]!.startsWith('./')).toBe(true);
  }
  expect(CLASSIC_FRAG).not.toContain('uEv');
  expect(CLASSIC_FRAG).toContain(COMMON.trim().slice(0, 40));
  expect(CLASSIC_FRAG).toContain('uGround');
});
