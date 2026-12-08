// Stream from: the station list, the pick, what's live, and the one-live-per-key rules.
import { describe, expect, test } from 'bun:test';
import { liveElsewhere, liveIds, parseStations, picked, reach, switchPlan, type Station } from './stations';

const FILE = {
  default: 'home',
  stations: [
    { id: 'home', name: 'Home', ssh: 'home', server: 47137, manager: 5849, tunnel: { server: 47169, manager: 5869 } },
    { id: 'spare', name: 'Spare', server: 47157, manager: 5859 },
  ],
};

describe('station list', () => {
  test('reads the file; a station on another Mac is reached through its tunnel ports', () => {
    const { list, why } = parseStations(FILE);
    expect(why).toBe(null);
    expect(list!.default).toBe('home');
    const [home, spare] = list!.stations;
    expect(reach(home)).toEqual({ server: 'http://127.0.0.1:47169', manager: 'http://127.0.0.1:5869' });
    expect(reach(spare)).toEqual({ server: 'http://127.0.0.1:47157', manager: 'http://127.0.0.1:5859' });
  });
  test('refuses what could go wrong', () => {
    expect(parseStations({ stations: [] }).list).toBe(null);
    expect(parseStations({ stations: [{ id: 'home', ssh: 'home', server: 47137, manager: 5849 }] }).why).toMatch(/tunnel/);
    expect(parseStations({ stations: [{ id: 'x', ssh: 'a b', server: 47137, manager: 5849, tunnel: { server: 1, manager: 2 } }] }).why).toMatch(/ssh/);
    expect(parseStations({ stations: [{ id: 'a', server: 47157, manager: 5859 }, { id: 'b', server: 47157, manager: 5860 }] }).why).toMatch(/twice/);
    expect(parseStations({ stations: [{ id: 'a', server: 47157, manager: 5859 }, { id: 'a', server: 47158, manager: 5860 }] }).why).toMatch(/twice/);
    expect(parseStations({ stations: [{ id: 'Bad Id', server: 47157, manager: 5859 }] }).list).toBe(null);
    expect(parseStations({ stations: [{ id: 'a', server: 80, manager: 5859 }] }).list).toBe(null);
  });
  test('the pick: saved when still listed, else the default (Home)', () => {
    const list = parseStations(FILE).list!;
    expect(picked(list, 'spare').id).toBe('spare');
    expect(picked(list, null).id).toBe('home');
    expect(picked(list, 'gone').id).toBe('home');
  });
});

const row = (id: string, mode: string, state: string) => ({ spec: { id }, status: { mode, state } });
describe('one station live per stream key', () => {
  test('live means sending to a platform now', () => {
    expect(liveIds({ rows: [row('ozo-d', 'live', 'recording'), row('t', 'test', 'recording'), row('x', 'live', 'stopped'), { spec: { id: 'y' }, status: null }] })).toEqual(['ozo-d']);
    expect(liveIds(null)).toEqual([]);
  });
  test('Go live refuses while another station is live, or can\'t be checked', () => {
    expect(liveElsewhere('spare', [{ id: 'home', name: 'Home', live: [] }])).toBe(null);
    expect(liveElsewhere('spare', [{ id: 'home', name: 'Home', live: ['ozo-d'] }])).toMatch(/Home is live \(ozo-d\)/);
    expect(liveElsewhere('spare', [{ id: 'home', name: 'Home', live: null }])).toMatch(/can't reach Home/);
    expect(liveElsewhere('home', [{ id: 'home', name: 'Home', live: ['ozo-d'] }])).toBe(null);
  });
  test('switching away from a live station stops it first, and only when the owner saw that', () => {
    const [home, spare] = parseStations(FILE).list!.stations as [Station, Station];
    expect(switchPlan(home, home, [], false).why).toMatch(/already/);
    expect(switchPlan(home, spare, [], false)).toEqual({ why: null, stop: [] });
    expect(switchPlan(home, spare, ['ozo-d'], false).why).toMatch(/Confirm/);
    expect(switchPlan(home, spare, ['ozo-d'], true)).toEqual({ why: null, stop: ['ozo-d'] });
    expect(switchPlan(home, spare, null, true).why).toMatch(/can't reach Home/);
  });
});
