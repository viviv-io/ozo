// The fm page's layout choices (layout.ts): defaults are the design-pass picks, saved choices are read safely, and
// kekek's floating dock snaps to the nearest corner.
import { describe, expect, it } from 'bun:test';
import { CONTROLS_STYLES, CORNERS, DEFAULT_PREFS, DRAWER_TABS, KEKEK_DOCKS, nearestCorner, readPrefs } from './layout';

describe('fm layout prefs', () => {
  it('defaults to the picks: two tiers, kekek floating', () => {
    expect(DEFAULT_PREFS).toEqual({ controls: 'C', kekek: 'C' });
    expect(CONTROLS_STYLES.map((s) => s.id)).toEqual(['C', 'B']);
    expect(KEKEK_DOCKS.map((s) => s.id)).toEqual(['C', 'A']);
  });
  it('has one drawer with Listen, Stations, Keep, Settings', () => {
    expect(DRAWER_TABS.map((t) => t.label)).toEqual(['Listen', 'Stations', 'Keep', 'Settings']);
  });
  it('reads saved choices and falls back on anything unknown', () => {
    expect(readPrefs(JSON.stringify({ controls: 'B', kekek: 'A' }))).toEqual({ controls: 'B', kekek: 'A' });
    expect(readPrefs(JSON.stringify({ controls: 'Z', kekek: 7 }))).toEqual(DEFAULT_PREFS);
    expect(readPrefs('{broken')).toEqual(DEFAULT_PREFS);
    expect(readPrefs(null)).toEqual(DEFAULT_PREFS);
  });
});

describe('kekek snaps to a corner', () => {
  const vw = 1280, vh = 800, w = 460, h = 400;
  it('picks the corner nearest the panel centre', () => {
    expect(nearestCorner(900, 40, w, h, vw, vh)).toBe('top-right');
    expect(nearestCorner(10, 20, w, h, vw, vh)).toBe('top-left');
    expect(nearestCorner(30, 500, w, h, vw, vh)).toBe('bottom-left');
    expect(nearestCorner(800, 600, w, h, vw, vh)).toBe('bottom-right');
  });
  it('breaks a dead-centre tie to the top right (the default corner)', () => {
    expect(nearestCorner((vw - w) / 2, (vh - h) / 2, w, h, vw, vh)).toBe('top-right');
    expect(CORNERS[0]).toBe('top-right');
  });
});
