import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openItems, parseChecklist, parseMerges } from './index';
import { collect, transcriptDir } from './usage';

test('checklist sections count done, building and open items', () => {
  const s = parseChecklist('# t\n## A\n- [x] one\n- [~] two `x`\n- [ ] three\n  - note\n## Empty\n## B\n- [x] four\n');
  expect(s.map((x) => x.name)).toEqual(['A', 'B']);
  expect(s[0]).toMatchObject({ done: 1, building: 1, total: 3 });
  expect(s[0].open).toEqual([{ state: 'building', text: 'two x' }, { state: 'todo', text: 'three' }]);
});

test('open items come from the Open section only', () => {
  expect(openItems('# S\n## Built\n- a\n## Open\n- **b** here\n- c\n## Next\n- d\n')).toEqual(['b here', 'c']);
  expect(openItems('# S\n- a\n')).toEqual([]);
});

test('merge subjects become slug and summary', () => {
  const m = parseMerges('abc\x1f100\x1fMerge feature/ozo-x: did a thing\nd\x1f50\x1fMerge branch \'old\'\n');
  expect(m[0]).toEqual({ h: 'abc', at: 100, slug: 'ozo-x', subject: 'did a thing' });
  expect(m[1].slug).toBe('old');
});

test('transcript folder name follows the working directory', () => {
  expect(transcriptDir('/a/b.c d', '/h')).toBe('/h/.claude/projects/-a-b-c-d');
});

test('usage counts each reply once, reads appended lines, and keeps no text', () => {
  const d = mkdtempSync(join(tmpdir(), 'ozo-usage-'));
  const reply = (id: string, ts: string, text: string) => JSON.stringify({ timestamp: ts, message: { role: 'assistant', id, model: 'm1', content: text, usage: { output_tokens: 10, input_tokens: 5, cache_creation_input_tokens: 5, cache_read_input_tokens: 50 } } }) + '\n';
  writeFileSync(join(d, 's1.jsonl'), reply('r1', '2026-01-01T00:00:00Z', 'secret') + reply('r1', '2026-01-01T00:00:00Z', 'secret'));
  mkdirSync(join(d, 's1', 'subagents'), { recursive: true });
  writeFileSync(join(d, 's1', 'subagents', 'agent-x.jsonl'), reply('r2', '2026-01-01T00:01:00Z', 'more'));
  writeFileSync(join(d, 's1', 'subagents', 'agent-x.meta.json'), JSON.stringify({ description: 'Build a thing', finished: true }));
  let { rows } = collect([d]);
  const s = rows.find((r) => r.kind === 'session')!;
  expect(s.replies).toBe(1);
  expect(s.units).toBe(10 + 2 + 1);
  expect(rows.find((r) => r.kind === 'subagent')).toMatchObject({ name: 'Build a thing', finished: true, share: 50 });
  appendFileSync(join(d, 's1.jsonl'), reply('r3', '2026-01-01T00:02:00Z', 'x'));
  ({ rows } = collect([d]));
  expect(rows.find((r) => r.kind === 'session')).toMatchObject({ replies: 2, activeMin: 2 });
  expect(JSON.stringify(rows)).not.toContain('secret');
});
