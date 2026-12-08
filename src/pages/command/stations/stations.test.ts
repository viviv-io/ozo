import { describe, expect, test } from 'bun:test';
import { STATIONS, stationById } from '../../../../modules/ozo-fm/stations';
import { autoLine, movesLine, OWN_MIX, readMoves, runningOrder, tileView } from './model';

const T = Date.UTC(2026, 11, 7, 20);
test('the tiles: every synced station tunes in, the stream\'s own mix is current when nothing is tuned', () => {
  expect(STATIONS).toHaveLength(17);
  const own = tileView(stationById(OWN_MIX)!, T, null, true);
  expect(own).toMatchObject({ current: true, state: 'live', tunable: true });
  const g = tileView(stationById('garage-nights')!, T, 'garage-nights', false);
  expect(g).toMatchObject({ current: true, state: 'synced', stateLabel: 'On the stream now', tunable: true });
  expect(g.now).toMatch(/bar \d+ of \d+/);
  expect(tileView(stationById(OWN_MIX)!, T, 'garage-nights', false)).toMatchObject({ current: false, state: 'off' });
  expect(tileView(stationById('void-token')!, T, null, true)).toMatchObject({ tunable: false, current: false });
});
test('the Auto blend line', () => {
  const at = (t: number) => `t${t}`;
  expect(autoLine({ auto: true, on: true, tuned: 'x', everyStops: 3, takesOverAt: null, at })).toContain('every 3 sections');
  expect(autoLine({ auto: false, on: true, tuned: null, everyStops: 3, takesOverAt: 5, at })).toContain('comes back at t5');
  expect(autoLine({ auto: false, on: false, tuned: null, everyStops: 3, takesOverAt: null, at })).toContain('Off');
});

describe('Auto blend moves', () => {
  test('today: a neighbour walk every everyStops sections, and says the server has no plan yet', () => {
    const p = readMoves({ everyStops: 12 });
    expect(p).toMatchObject({ known: false, moveBy: 'sections', every: 12, hold: false, pool: [], order: 'neighbour', jump: 'neighbour' });
  });
  test('the full plan, bad values dropped', () => {
    const p = readMoves({ moveBy: 'minutes', every: 7.5, hold: true, pool: ['a', 'a', 3], order: 'custom', custom: ['b', 'a'], dwell: { a: 2, b: -1 }, jump: 'anywhere' });
    expect(p).toMatchObject({ known: true, moveBy: 'minutes', every: 7.5, hold: true, pool: ['a'], order: 'custom', custom: ['b', 'a'], dwell: { a: 2 }, jump: 'anywhere' });
  });
  test('running order keeps the saved order, then the rest of the pool', () => {
    expect(runningOrder(['c', 'x', 'a'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
  });
  test('line', () => {
    expect(movesLine(readMoves({ every: 1, moveBy: 'minutes', hold: true, pool: ['a'] }), 15)).toBe('every 1 minute · neighbour walk · 1 of 15 stations · held');
  });
});
