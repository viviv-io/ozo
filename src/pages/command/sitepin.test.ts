import { expect, test } from 'bun:test';
import { countdown } from './sitepin';

const now = Date.parse('2026-12-07T12:00:00Z');
test('countdown: days, hours, minutes, under a minute, and ended', () => {
  expect(countdown('2026-12-10T14:00:00Z', now)).toBe('in 3 d 2 h');
  expect(countdown('2026-12-07T15:20:00Z', now)).toBe('in 3 h 20 min');
  expect(countdown('2026-12-07T12:12:00Z', now)).toBe('in 12 min');
  expect(countdown('2026-12-07T12:00:20Z', now)).toBe('in 1 min');
  expect(countdown('2026-12-07T11:59:00Z', now)).toBe('ended');
  expect(countdown(null, now)).toBe('');
});
