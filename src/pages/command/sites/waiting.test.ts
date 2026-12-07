import { expect, test } from 'bun:test';
import { age, refusal, splitWaiting } from './api';

const NOW = Date.parse('2026-12-07T21:00:00Z');
test('age: just now, minutes, hours, days, and nothing for a bad time', () => {
  expect(age('2026-12-07T20:59:40Z', NOW)).toBe('just now');
  expect(age('2026-12-07T20:48:00Z', NOW)).toBe('12 min ago');
  expect(age('2026-12-07T17:00:00Z', NOW)).toBe('4 h ago');
  expect(age('2026-12-05T21:00:00Z', NOW)).toBe('2 d ago');
  expect(age('', NOW)).toBe('');
});
test('splitWaiting: newest first is Latest, the rest are older, whatever order they arrive in', () => {
  const a = { at: '2026-12-07T20:10:00Z', superseded: true }, b = { at: '2026-12-07T20:50:00Z', superseded: false }, c = { at: '2026-12-07T20:30:00Z', superseded: true };
  const r = splitWaiting([a, b, c]);
  expect(r.latest).toBe(b);
  expect(r.older).toEqual([c, a]);
  expect(splitWaiting([])).toEqual({ latest: null, older: [] });
});
test('only the latest passing build can be approved: older and non-pass builds say why', () => {
  const base = { commit: 'abc1234', url: '', summary: '', approve: '', dist: 'x', at: '', subject: null };
  expect(refusal({ ...base, smoke: 'pass', superseded: false })).toBeNull();
  expect(refusal({ ...base, smoke: 'pass', superseded: true })).toContain('newer preview');
  expect(refusal({ ...base, smoke: 'partial', superseded: false })).toContain('smoke test did not pass (partial)');
});
