import { expect, test } from 'bun:test';
import { ALERT_BYTES, MB, WARN_BYTES, fmt, latest, level, parse, toLine, topOf, type SizeRow } from './sizes';

const row = (o: Partial<SizeRow>): SizeRow => ({ at: '2026-12-07T10:00:00Z', target: 'web/island', kind: 'web', bytes: 4 * MB, files: 40, commit: 'abc1234', top: [], ...o });

test('levels: ok under 75 MB, warn from 75, alert from 95', () => {
  expect(level(WARN_BYTES - 1)).toBe('ok');
  expect(level(WARN_BYTES)).toBe('warn');
  expect(level(ALERT_BYTES)).toBe('alert');
  expect(level(120 * MB)).toBe('alert');
});

test('a row survives the CSV round trip, top list and odd names included', () => {
  const r = row({ target: 'mac/ozo island', top: [{ name: 'assets/main.js', bytes: 480000 }, { name: 'a,b "c"', bytes: 3 }] });
  expect(parse(toLine(r))).toEqual([r]);
});

test('latest: newest per target, biggest first, with the change since the last build', () => {
  const rows = [row({ bytes: 4 * MB }), row({ at: '2026-12-07T11:00:00Z', bytes: 5 * MB }), row({ target: 'ios/ozo-island', kind: 'app', bytes: 80 * MB })];
  const l = latest(rows);
  expect(l.map((r) => r.target)).toEqual(['ios/ozo-island', 'web/island']);
  expect(l[0]!.level).toBe('warn');
  expect(l[1]!.delta).toBe(MB);
  expect(l[1]!.history).toEqual([4 * MB, 5 * MB]);
  expect(l[0]!.delta).toBeNull();
});

test('topOf folds files into their first two path parts and drops chunk hashes', () => {
  const t = topOf([{ path: 'assets/main-B_JyIqMH.js', bytes: 10 }, { path: 'Contents/Resources/island/x.js', bytes: 5 }, { path: 'Contents/Resources/island/y.js', bytes: 7 }, { path: 'index.html', bytes: 1 }]);
  expect(t).toEqual([{ name: 'Contents/Resources', bytes: 12 }, { name: 'assets/main.js', bytes: 10 }, { name: 'index.html', bytes: 1 }]);
});

test('parse skips the header and broken lines', () => {
  expect(parse('at,target,kind,bytes,files,commit,top\n\nnonsense\n' + toLine(row({})))).toHaveLength(1);
  expect(fmt(1536)).toBe('2 KB');
  expect(fmt(12.34 * MB)).toBe('12.3 MB');
});
