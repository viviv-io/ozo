// The stepMode fix (fork change, see FORK.md): a mode off the ladder can never make a key walk loop forever.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { planModulation } from './harmony';
import { MODES, MODE_LADDER, stepMode } from './scales';
import type { ModeName, ModStyle } from './types';

const REAL = Object.keys(MODES) as ModeName[];
// Modes a later phase may add (harmonic and melodic minor) are off the ladder; stand-ins test the same path.
const OFF = ['harmonicMinor', 'melodicMinor'] as unknown as ModeName[];
const ALL = [...REAL, ...OFF];
const HM = OFF[0];
const STYLES: ModStyle[] = ['fixed', 'drift', 'functional', 'mediant', 'interchange'];

beforeAll(() => {
  (MODES as Record<string, number[]>).harmonicMinor = [0, 2, 3, 5, 7, 8, 11];
  (MODES as Record<string, number[]>).melodicMinor = [0, 2, 3, 5, 7, 9, 11];
});
afterAll(() => {
  delete (MODES as Record<string, number[]>).harmonicMinor;
  delete (MODES as Record<string, number[]>).melodicMinor;
});

describe('stepMode', () => {
  test('every pair of modes reaches its target in at most one step per rung', () => {
    for (const from of ALL) {
      for (const to of ALL) {
        let m = from;
        let n = 0;
        while (m !== to) {
          const next = stepMode(m, to);
          expect(typeof next).toBe('string');
          expect(ALL).toContain(next);
          m = next;
          n += 1;
          expect(n).toBeLessThanOrEqual(MODE_LADDER.length);
        }
      }
    }
  });

  test('ladder neighbours still walk one rung at a time', () => {
    expect(stepMode('lydian', 'phrygian')).toBe('major');
    expect(stepMode('phrygian', 'lydian')).toBe('minor');
    expect(stepMode('minor', HM)).toBe(HM);
    expect(stepMode(HM, 'dorian')).toBe('dorian');
  });
});

describe('planModulation ends for every mode pair and style', () => {
  test('fixed, drift, functional, mediant and interchange plans are finite and land on the target', () => {
    for (const style of STYLES) {
      for (const a of ALL) {
        for (const b of ALL) {
          for (const tonic of [0, 11]) {
            const from = { tonic: 11, mode: a };
            const to = { tonic, mode: b };
            const plan = planModulation(style, from, to);
            expect(plan.length).toBeLessThan(40);
            if (plan.length) {
              const end = plan[plan.length - 1].key;
              expect(end.mode).toBe(b);
              if (style !== 'fixed') expect(end.tonic).toBe(tonic);
            }
          }
        }
      }
    }
  });
});
