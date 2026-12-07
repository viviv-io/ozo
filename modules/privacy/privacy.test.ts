import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { auditFile, auditsDir, overview, parseMd, tilde } from './index';

const home = mkdtempSync(join(tmpdir(), 'ozo-privacy-'));
const cache = join(home, '.cache');
const dir = join(cache, 'umbra', 'audits');
mkdirSync(dir, { recursive: true });
writeFileSync(join(cache, 'other.json'), '{"secret":1}');
writeFileSync(join(cache, 'umbra', 'terms.json'), '{}');
writeFileSync(join(dir, 'audit-old.md'), `# Umbra audit\n\n2026-12-01 10:00 UTC. Matches show their first four characters only.\n\n## ${home}/a\n\n### Working tree: 2 block, 1 warn\n\n### History (every ref): 1 block, 0 warn\n\n## ${home}/b\n\n### Git setup: 0 block, 3 warn\n`);
const target = { target: `${home}/a`, block: 1, warn: 1, counts: { files: { block: 1, warn: 0 }, hooks: { block: 0, warn: 1 } }, notes: [], lists: [], findings: [{ category: 'files', level: 'block', rule: 'home-path', file: 'x.ts', line: 3, match: '/Use… (20)', why: 'a home path' }] };
writeFileSync(join(dir, 'audit-new.json'), JSON.stringify({ started: '2026-12-06 12:00 UTC', report: 'audit-new.md', targets: [target] }));
writeFileSync(join(dir, 'audit-new.md'), '# Umbra audit\n');
writeFileSync(join(dir, 'notes.txt'), 'not an audit');
symlinkSync(join(cache, 'other.json'), join(dir, 'audit-link.json'));

test('the audits folder follows UMBRA_CACHE, else ~/.cache/umbra', () => {
  expect(auditsDir({ UMBRA_CACHE: '/x' }, '/h')).toBe('/x/audits');
  expect(auditsDir({}, '/h')).toBe('/h/.cache/umbra/audits');
});

test('markdown totals add up per target', () => {
  const m = parseMd(`2026-12-01 10:00 UTC. x\n## /a\n### W: 2 block, 1 warn\n### H: 1 block, 0 warn\n## /b\n### G: 0 block, 3 warn\n`);
  expect(m.started).toBe('2026-12-01 10:00 UTC');
  expect(m.targets).toEqual([{ target: '/a', block: 3, warn: 1 }, { target: '/b', block: 0, warn: 3 }]);
  expect([m.block, m.warn]).toEqual([3, 4]);
});

test('only audit-*.md and audit-*.json files inside the folder are reachable', () => {
  expect(auditFile('audit-new.json', dir)).toBeTruthy();
  expect(auditFile('audit-old.md', dir)).toBeTruthy();
  for (const bad of ['notes.txt', '../other.json', '../terms.json', 'audit-../../other.json', '/etc/passwd', 'audit-link.json', 'audit-missing.md', '', '%2e%2e/other.json'])
    expect(auditFile(bad, dir)).toBeNull();
});

test('overview: latest JSON audit in detail, past ones summarised, paths under ~', () => {
  const o = overview(dir, home);
  expect(o.dir).toBe('~/.cache/umbra/audits');
  expect(o.latest?.name).toBe('audit-new');
  expect(o.latest?.detail[0].target).toBe('~/a');
  expect(o.latest?.detail[0].findings[0].match).toBe('/Use… (20)');
  expect(o.audits.map((a) => a.name).sort()).toEqual(['audit-new', 'audit-old']);   // the symlink and notes.txt are skipped
  const old = o.audits.find((a) => a.name === 'audit-old')!;
  expect([old.block, old.warn, old.json]).toEqual([3, 4, null]);
  expect(o.command).toBe('python3 ~/singularity/quasar/umbra/umbra.py audit --json ~/a');
  expect(JSON.stringify(o)).not.toContain(home);
});

test('no folder yet: an empty overview', () => {
  expect(overview(join(home, 'nope'), home)).toMatchObject({ audits: [], latest: null, command: null });
  expect(tilde('/elsewhere', home)).toBe('/elsewhere');
});
