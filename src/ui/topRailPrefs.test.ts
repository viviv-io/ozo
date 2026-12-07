import { describe, expect, test } from 'bun:test';
import { parseTopRail, showsRail } from './topRailPrefs';

describe('top rail setting', () => {
  test('a missing or broken save is the default, on the Command places', () => {
    expect(parseTopRail(null)).toBe('command');
    expect(parseTopRail('{oops')).toBe('command');
    expect(parseTopRail('{"mode":"sideways"}')).toBe('command');
    expect(parseTopRail('{"mode":"off"}')).toBe('off');
    expect(parseTopRail('{"mode":"everywhere"}')).toBe('everywhere');
  });
  test('where each mode shows the rail', () => {
    expect(showsRail('command', true)).toBe(true);
    expect(showsRail('command', false)).toBe(false);
    expect(showsRail('everywhere', false)).toBe(true);
    expect(showsRail('off', true)).toBe(false);
  });
});
