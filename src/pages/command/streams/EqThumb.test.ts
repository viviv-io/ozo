import { expect, test } from 'bun:test';
import { EMPTY_STATE, makeBand } from '../../../../modules/eq/design';
import { curvePath } from './EqThumb';

const ys = (d: string) => d.split(/[ML]/).filter(Boolean).map((p) => Number(p.trim().split(' ')[1]));

test('a flat EQ is the middle line; a cut dips below it', () => {
  expect(new Set(ys(curvePath({ ...EMPTY_STATE, bands: [] }, 40, 20)))).toEqual(new Set([10]));
  const cut = ys(curvePath({ ...EMPTY_STATE, bands: [makeBand(0, 'bell', 1000, -12)] }, 40, 20));
  expect(Math.max(...cut)).toBeGreaterThan(15);
  expect(Math.min(...cut)).toBeGreaterThanOrEqual(9.9);
});
