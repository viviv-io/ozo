// The top rail's route map: Title Case names, real addresses, the path an address is on, and what a build leaves out.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { RAIL_MAP, railPath, railUp, tabFor, visibleTabs, type RailTab } from './railMap';

const all = (tabs: readonly RailTab[]): RailTab[] => tabs.flatMap((t) => [t, ...all(t.tabs ?? [])]);
const ids = (p: RailTab[]) => p.map((t) => t.id);
const FULL = { dev: true, station: true };

describe('map', () => {
  test('every name is Title Case words, with Baton, Agents, Command Center and Voice Queue among them', () => {
    for (const t of all(RAIL_MAP)) {
      for (const w of t.title.split(' ')) expect(/^[A-Z]/.test(w)).toBe(true);
    }
    const titles = all(RAIL_MAP).map((t) => t.title);
    for (const n of ['Agents', 'Command Center', 'Voice Queue', 'Local Models', 'Hand-offs']) expect(titles).toContain(n);
  });
  test('ids are unique, and a built tab has an address while a soon tab has a note and none', () => {
    const list = all(RAIL_MAP);
    expect(new Set(list.map((t) => t.id)).size).toBe(list.length);
    for (const t of list) { if (t.soon) expect(t.to).toBe(''); else expect(t.to.startsWith('/')).toBe(true); }
  });
  test('the first level is the ten places, each with a glyph the glyph set has', () => {
    expect(RAIL_MAP.map((p) => p.title)).toEqual(['Command Center', 'Agents', 'Browser', 'Sites', 'Streams', 'Dashboard', 'Record', 'System', 'Setup', 'Library']);
    const glyphs = readFileSync(new URL('./ui/glyphs.tsx', import.meta.url), 'utf8');
    for (const p of RAIL_MAP) expect(glyphs).toMatch(new RegExp(`\\b${p.glyph}:`));
  });
  test('the merge targets from the audit are declared', () => {
    const under = (id: string) => (RAIL_MAP.find((p) => p.id === id)?.tabs ?? []).map((t) => t.title);
    expect(under('agents')).toEqual(['Feed', 'Live', 'Jobs', 'Local Models', 'Hand-offs']);
    expect(under('sites')).toEqual(['Deploys', 'Cloudflare', 'Gate', 'Health', 'Preview']);
    expect(under('record')).toEqual(['Voice Queue', 'Timeline', 'Records']);
    expect(under('system')).toEqual(['Privacy', 'Scripts', 'Checks']);
  });
});

describe('railPath', () => {
  test('an address is on a place, then a tab, then a view', () => {
    expect(ids(railPath(RAIL_MAP, '/command'))).toEqual(['command', 'overview']);
    expect(ids(railPath(RAIL_MAP, '/command/baton'))).toEqual(['agents', 'live']);
    expect(ids(railPath(RAIL_MAP, '/command/health'))).toEqual(['sites', 'health']);
    expect(ids(railPath(RAIL_MAP, '/command/cloudflare'))).toEqual(['sites', 'cloudflare', 'cf-overview']);
    expect(ids(railPath(RAIL_MAP, '/command/cloudflare/analytics'))).toEqual(['sites', 'cloudflare', 'cf-analytics']);
    expect(ids(railPath(RAIL_MAP, '/setup'))).toEqual(['setup']);
  });
  test('an address no tab names stays on its parent; a page with no place has no path', () => {
    expect(ids(railPath(RAIL_MAP, '/command/nothing'))).toEqual(['command', 'overview']);
    expect(ids(railPath(RAIL_MAP, '/command/sites/some-site'))).toEqual(['sites', 'deploys']);
    expect(railPath(RAIL_MAP, '/songs')).toEqual([]);
    expect(railPath(RAIL_MAP, '/commandeer')).toEqual([]); // a prefix of letters is not a parent
  });
  test('a soon tab is never on the path', () => {
    expect(tabFor(RAIL_MAP[1].tabs!, '')).toBeNull();
    for (const a of ['/command/baton', '/command/sites', '/command/timeline']) expect(railPath(RAIL_MAP, a).some((t) => t.soon)).toBe(false);
  });
  test('Escape climbs two or more levels, and stops at the places', () => {
    expect(railUp(railPath(RAIL_MAP, '/command/cloudflare/analytics'))).toBe('/command/cloudflare');
    expect(railUp(railPath(RAIL_MAP, '/command/health'))).toBeNull();
    expect(railUp([])).toBeNull();
  });
});

describe('visibleTabs', () => {
  test('a public build keeps no page that does not ship; the station build keeps the streams', () => {
    expect(visibleTabs(RAIL_MAP, { dev: false, station: false }).map((p) => p.id)).toEqual(['command', 'setup', 'library']);
    expect(visibleTabs(RAIL_MAP, { dev: false, station: true }).map((p) => p.id)).toEqual(['command', 'streams', 'setup', 'library']);
    expect(visibleTabs(RAIL_MAP, FULL).map((p) => p.id)).toHaveLength(10);
  });
  test('tabs below are filtered the same way', () => {
    const cmd = visibleTabs(RAIL_MAP, { dev: false, station: false })[0];
    expect(cmd.tabs?.map((t) => t.id)).toEqual(['overview']);
  });
});
