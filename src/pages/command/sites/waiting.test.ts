import { expect, test } from 'bun:test';
import { age, refusal, splitWaiting, waitingText } from './api';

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
  const base = { commit: 'abc1234', url: '', summary: '', approve: '', dist: 'x', at: '', subject: null, onMain: true };
  expect(refusal({ ...base, smoke: 'pass', superseded: false })).toBeNull();
  expect(refusal({ ...base, smoke: 'pass', superseded: true })).toContain('newer preview');
  expect(refusal({ ...base, smoke: 'partial', superseded: false })).toContain('smoke test did not pass (partial)');
});

test('a build whose commit is no longer on main is stale: it never leads, and says what to do', () => {
  const base = { commit: 'a96da1d', url: '', summary: '', approve: '', dist: 'x', smoke: 'pass', superseded: false, subject: null };
  expect(refusal({ ...base, at: '', onMain: false })).toBe("This build's commit is no longer on main. Use the latest row.");
  const stale = { ...base, at: '2026-12-07T22:00:00Z', onMain: false, id: 'stale' }, fresh = { ...base, at: '2026-12-07T21:00:00Z', onMain: true, id: 'fresh' };
  expect(splitWaiting([stale, fresh]).latest!.id).toBe('fresh');
  expect(splitWaiting([stale, fresh]).older.map((a) => a.id)).toEqual(['stale']);
});

test('Approve says it is waiting for the pipeline, not that it failed', () => {
  expect(waitingText({ site: 'ozo-site', target: 'preview', commit: 'abc1234', startedAt: null, step: 'build', steps: [], waiting: null })).toBe('Waiting for the pipeline (building ozo preview)…');
  expect(waitingText(null)).toBeNull();
});
