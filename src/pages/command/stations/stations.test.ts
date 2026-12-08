import { expect, test } from 'bun:test';
import { STATIONS, stationById } from '../../../../modules/ozo-fm/stations';
import { autoLine, OWN_MIX, tileView } from './model';

const T = Date.UTC(2026, 11, 7, 20);
test('the tiles: every synced station tunes in, the stream\'s own mix is current when nothing is tuned', () => {
  expect(STATIONS).toHaveLength(17);
  const f = tileView(stationById('ozo-factory')!, T, null, false);
  expect(f).toMatchObject({ state: 'synced', tunable: true });
  expect(f.now).toContain(' · ');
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
