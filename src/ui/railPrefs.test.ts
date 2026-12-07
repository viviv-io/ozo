import { describe, expect, test } from 'bun:test';
import { RAIL_WIDTH, isIcons, openFor, parseRail, withFold, withPin, withPins } from './railPrefs';

describe('rail settings', () => {
  test('a missing or broken save gives the defaults', () => {
    expect(parseRail(null)).toEqual({ width: RAIL_WIDTH.default, folded: [], pins: [] });
    expect(parseRail('{oops')).toEqual({ width: RAIL_WIDTH.default, folded: [], pins: [] });
    expect(parseRail('{"width":"wide","folded":3,"pins":["/a",4,"/a"]}')).toEqual({ width: RAIL_WIDTH.default, folded: [], pins: ['/a'] });
  });
  test('widths are held in bounds; anything at or under the icons width is icons', () => {
    expect(parseRail('{"width":9999}').width).toBe(RAIL_WIDTH.max);
    expect(parseRail('{"width":100}').width).toBe(RAIL_WIDTH.min);
    expect(isIcons(parseRail('{"width":40}'))).toBe(true);
  });
  test('folds, pins and the current page opening its group', () => {
    let s = parseRail(null);
    s = withFold(s, 'Make', false);
    s = withFold(s, 'Find', false);
    expect(s.folded).toEqual(['Make', 'Find']);
    expect(openFor(s, 'Make').folded).toEqual(['Find']);
    expect(openFor(s, 'House')).toBe(s);
    s = withPin(withPin(withPin(s, '/library', true), '/mixer', true), '/library', true);
    expect(s.pins).toEqual(['/library', '/mixer']);
    expect(withPins(s, ['/mixer', '/library']).pins).toEqual(['/mixer', '/library']);
    expect(withPin(s, '/library', false).pins).toEqual(['/mixer']);
  });
});
