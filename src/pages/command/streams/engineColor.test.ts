import { describe, expect, test } from 'bun:test';
import { ENGINES, MIX_LAYERS } from '../../../../modules/broadcast/sound';
import { ENGINE_COLOR, engineColor, engineStyle, LAYER_ENGINE } from './engineColor';

describe('engine colours', () => {
  test('every engine has its own colour', () => {
    for (const e of ENGINES) expect(ENGINE_COLOR[e.id]).toBeDefined();
    const used = ENGINES.map((e) => engineColor(e.id));
    expect(new Set(used).size).toBe(used.length);
  });
  test('from the theme track palette', () => {
    for (const c of Object.values(ENGINE_COLOR)) expect(c).toContain('var(--track-');
  });
  test('every fm layer takes a known engine colour', () => {
    for (const l of MIX_LAYERS) expect(ENGINES.some((e) => e.id === LAYER_ENGINE[l])).toBe(true);
  });
  test('unknown engines fall back; the style carries --engine', () => {
    expect(engineColor('nope')).toBe('var(--ink-dim)');
    expect(engineStyle('tumut')).toEqual({ '--engine': 'var(--track-0)' } as never);
  });
});
