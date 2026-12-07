import { describe, expect, test } from 'bun:test';
import type { AgentRow } from './api';
import { bandCounts, bandOf, byHost, filterBand, fold, hostId } from './rosterLogic';

const row = (n: number, host: string, status: AgentRow['status'], stale = false): AgentRow => ({ number: n, title: `Job ${n}`, url: '', kind: 'claude', model: 'm', host, status, step: 1, steps: 3, line: 'doing it', at: '', ageMin: 5, stale, source: 'comment', subs: [] }) as unknown as AgentRow;
const rows = [row(1, 'host:pc', 'working'), row(2, 'host:pc', 'blocked'), row(3, 'host:mini', 'waiting'), row(4, 'host:mini', 'working', true), row(5, 'host:any', null as never), row(6, 'host:pc', 'done')];

describe('roster', () => {
  test('stale wins over status, a row with no status counts as working, done is not counted in a band', () => {
    expect(bandOf(rows[3]!)).toBe('stale');
    expect(bandOf(rows[4]!)).toBe('working');
    expect(bandOf(rows[5]!)).toBe('done');
    expect(bandCounts(rows)).toEqual({ all: 6, working: 2, waiting: 1, blocked: 1, stale: 1 });
  });
  test('filter by band keeps order; all keeps everything', () => {
    expect(filterBand(rows, 'working').map((r) => r.number)).toEqual([1, 5]);
    expect(filterBand(rows, 'all')).toHaveLength(6);
  });
  test('machines come as pc, mini, any, and empty ones are left out', () => {
    expect(byHost(rows).map((h) => h.host)).toEqual(['pc', 'mini', 'any']);
    expect(byHost(rows.filter((r) => hostId(r.host) !== 'mini')).map((h) => h.host)).toEqual(['pc', 'any']);
    expect(hostId('host:mini')).toBe('mini');
  });
  test('a list folds after three rows and never hides all of them', () => {
    expect(fold([1, 2, 3])).toEqual({ head: [1, 2, 3], rest: [] });
    expect(fold([1, 2, 3, 4, 5])).toEqual({ head: [1, 2, 3], rest: [4, 5] });
    expect(fold([])).toEqual({ head: [], rest: [] });
  });
});
