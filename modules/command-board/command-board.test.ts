import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designsWaiting, parseFingerprint, plain, section } from './index';

const MD = `# Voice queue fingerprint: 7 Dec 2026 (coordinator session)

## Still running
Nothing. Every agent has reported.

## Landed today (main)
- baton page in starfield (62c9d5f).
- **Floating browser** with a docked-tab rail; relaunch returns (7c8439b).
- gigig chord-watch pop.

## Waiting on the owner
1. **Design queue, 6 waiting:** a list.
2. **Auto-deploy for now?** Needs a typed yes.
`;

describe('plain', () => {
  test('drops marks and a trailing hash note', () => {
    expect(plain('**Bold** and `code` (62c9d5f).')).toBe('Bold and code');
  });
});
describe('section', () => {
  test('reads bullets and numbered items; a missing heading is empty', () => {
    expect(section(MD, 'Landed').items).toHaveLength(3);
    expect(section(MD, 'Waiting').items[0]).toBe('Design queue, 6 waiting: a list.');
    expect(section(MD, 'Nope')).toEqual({ items: [], text: '' });
  });
});
describe('parseFingerprint', () => {
  test('title, date and the three sections', () => {
    const f = parseFingerprint(MD);
    expect(f.data).toBe('ok');
    expect(f.date).toBe('7 Dec 2026');
    expect(f.title).toBe('7 Dec 2026 (coordinator session)');
    expect(f.stillRunning).toBe('Nothing. Every agent has reported.');
    expect(f.landed.count).toBe(3);
    expect(f.waiting.count).toBe(2);
  });
  test('empty text is missing', () => { expect(parseFingerprint('  ').data).toBe('missing'); });
});
describe('designsWaiting', () => {
  test('counts pass folders with no picks.jsonl; a missing folder is missing', () => {
    const d = mkdtempSync(join(tmpdir(), 'passes-'));
    for (const [n, picked] of [['a', false], ['b', true], ['c', false]] as const) {
      mkdirSync(join(d, n)); writeFileSync(join(d, n, 'pass.tsx'), '');
      if (picked) writeFileSync(join(d, n, 'picks.jsonl'), '{}\n');
    }
    mkdirSync(join(d, 'assets'));
    expect(designsWaiting(d)).toEqual({ data: 'ok', waiting: 2 });
    expect(designsWaiting(join(d, 'none')).data).toBe('missing');
  });
});
