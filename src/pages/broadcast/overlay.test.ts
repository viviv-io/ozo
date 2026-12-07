// F · Spectrum rail: the maker bug's timing, the rail geometry, title-safe margins, and the cards.
import { expect, test } from 'bun:test';
import { BUG_DIM, bugAlpha, H, MX, MY, RAIL, railPoint, W } from './overlay';
import { CARDS } from '../../../modules/broadcast/layout';

test('the maker bug rests at 62% and goes full bright on a scene change, then fades back', () => {
  expect(BUG_DIM).toBe(0.62);
  expect(bugAlpha(0)).toBe(1);
  expect(bugAlpha(3)).toBe(1);
  const mid = bugAlpha(3.8);
  expect(mid).toBeLessThan(1); expect(mid).toBeGreaterThan(0.62);
  expect(bugAlpha(10)).toBe(0.62);
});
test('the rail runs inside the title-safe margins and the now dot follows the track', () => {
  expect(MX).toBe(Math.round(W * 0.05)); expect(MY).toBe(Math.round(H * 0.05));
  expect(RAIL.x0).toBe(MX); expect(RAIL.x1).toBe(W - MX); expect(RAIL.y).toBeLessThan(H - MY);
  expect(railPoint(0).x).toBe(MX); expect(railPoint(1).x).toBe(W - MX); expect(railPoint(0.5).x).toBe(W / 2);
  expect(railPoint(-1).x).toBe(MX); expect(railPoint(2).x).toBe(W - MX);
});
test('three cards, plain words, no names', () => {
  expect(Object.keys(CARDS)).toEqual(['starting', 'brb', 'ending']);
  for (const c of Object.values(CARDS)) { expect(c.title.length).toBeGreaterThan(3); expect(`${c.title} ${c.line}`).not.toMatch(/\//); }
});
