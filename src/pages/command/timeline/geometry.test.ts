import { expect, test } from 'bun:test';
import { nearest, project4, rotate4, sizeW, step, timeAxis, toScreen, view } from './geometry';
import type { Feature } from '../../../../modules/timeline/types';

test('the time axis is monotone, spreads a burst, and runs on past both ends', () => {
  const H = 3600_000, ts = [0, 10, 20, 30, 5 * H];
  const x = timeAxis(ts);
  const xs = [-H, ...ts, 6 * H].map(x);
  for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
  // Four features in 30 ms still get about a rank's room each.
  expect(x(30) - x(0)).toBeGreaterThan(1.5);
});

test('W at 0 leaves the space alone; at 90° area and size swap', () => {
  const p = { x: 1, y: 2, z: 0, w: -1 };
  expect(rotate4(p, 0)).toEqual(p);
  const q = rotate4(p, Math.PI / 2);
  expect(q.y).toBeCloseTo(1);
  expect(project4({ x: 5, y: 1, z: 1, w: 0 }, 0)).toEqual({ x: 5, y: 1, z: 1, s: 1 });
  expect(project4({ x: 0, y: 1, z: 0, w: 3 }, 0).s).toBeGreaterThan(1);
});

test('size grows with lines changed and stays bounded', () => {
  expect(sizeW(0)).toBeCloseTo(-1.6);
  expect(sizeW(100)).toBeGreaterThan(sizeW(10));
  expect(sizeW(1e7)).toBeCloseTo(1.6);
});

test('the camera puts its target in the middle and drops points behind it', () => {
  const v = view({ x: 3, y: 0, z: 0, dist: 10, yaw: 0, pitch: 0 }, 800, 600);
  const s = toScreen(v, 3, 0, 0)!;
  expect(s.x).toBeCloseTo(400); expect(s.y).toBeCloseTo(300);
  expect(toScreen(v, 3, 0, 20)).toBeNull();
});

test('picking and stepping', () => {
  expect(nearest([null, { x: 10, y: 10, depth: 5, r: 4 }, { x: 100, y: 100, depth: 5, r: 4 }], 12, 11)).toBe(1);
  expect(nearest([{ x: 10, y: 10, depth: 5, r: 4 }], 80, 80)).toBe(-1);
  const f = (id: string, ts: number) => ({ id, ts }) as Feature;
  const order = [f('a', 1), f('b', 2), f('c', 3)];
  expect(step(order, 'a', 1)).toBe('b');
  expect(step(order, 'c', 1)).toBe('c');
  expect(step(order, null, -1)).toBe('c');
  expect(step(order, null, 1, 2.5)).toBe('c');
  expect(step(order, null, -1, 2.5)).toBe('b');
});
