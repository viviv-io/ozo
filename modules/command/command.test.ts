import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fill, holes, listening, load, mdPath, needs, readCsv, render, shellPath, sheetPath, type Sheet } from './index';
import { runnable } from './routes';
import { SANDBOX } from '../library';
import { settings } from '../settings';
import type { ManifestTool } from '../runner/manifest';

const sheet: Sheet = {
  python: 'python3.11',
  groups: [{ id: 'g', title: 'Saving', line: 'Keep things.', items: [
    { id: 'start', title: 'Watcher on', what: 'Starts it.', cmd: 'cd {root} && py w.py start', changes: 'server', tool: { name: 'watch', args: { action: 'start' } }, verified: 'today: ran' },
    { id: 'collect', title: 'Collect', what: 'Looks.', cmd: 'cd {root} && py k.py collect "<set>"', changes: 'read', tool: { name: 'collect', args: { set: '<set>' } } },
    { id: 'apply', title: 'Collect for real', what: 'Moves.', cmd: 'cd {root} && py k.py collect "<set>" --apply', changes: 'live', tool: { name: 'collect', args: { set: '<set>' } }, needs: 'Reopen in Live.' },
    { id: 'approve', title: 'Approve', what: 'Yours.', cmd: 'cd {root} && py s.py approve <id>', changes: 'files', tool: { name: 'approve', args: {} } },
    { id: 'list', title: 'List', what: 'Waiting.', cmd: 'cd {root} && py s.py list', changes: 'read', tool: { name: 'list', args: {} } },
  ] }],
  needs: {
    watchers: [{ id: 'w', title: 'Watcher off', detail: 'd', pidfile: 'w.pid', fix: 'start' }],
    sets: { file: 'status.json', skip: ['Sets/'], collect: 'collect' },
    catalogs: [{ id: 'c', title: 'Waiting for you', file: 'cat.csv', column: 'status', value: 'waiting', label: 'id', kind: 'kind', fix: 'list' }],
    session: { dir: 'Sessions' },
  },
};
const tool = (name: string, access: string): ManifestTool => ({ name, access, description: '', argv: [], params: {}, runsOn: 'script' });
const TOOLS = [tool('watch', 'make'), tool('collect', 'read'), tool('approve', 'owner'), tool('list', 'read')];

test('shell paths: home as ~, spaces quoted after ~/', () => {
  expect(shellPath('/h/me/music', '/h/me')).toBe('~/music');
  expect(shellPath('/h/me/my music', '/h/me')).toBe("~/'my music'");
  expect(shellPath('/opt/x', '/h/me')).toBe('/opt/x');
});

test('placeholders are found and filled, quoted safely', () => {
  expect(holes('a "<set>" <n>')).toEqual(['set', 'n']);
  expect(fill('k "<set>"', { set: 'Songs/A "b".als' })).toBe('k "Songs/A \\"b\\".als"');
  expect(fill('k <set>', { set: 'two words' })).toBe("k 'two words'");
  expect(fill('k <other>', { set: 'x' })).toBe('k <other>');
});

test('csv with quoted commas and quotes', () => {
  expect(readCsv('id,name\nstg-1,"a, ""b"""\n')).toEqual([{ id: 'stg-1', name: 'a, "b"' }]);
});

test('runnable: never owner tools, never Live sets, confirm for make, blanks not run', () => {
  const [start, collect, apply, approve, list] = sheet.groups[0].items;
  expect(runnable(start, TOOLS).run).toBe('confirm');
  expect(runnable(list, TOOLS).run).toBe('direct');
  expect(runnable(approve, TOOLS).run).toBeNull();
  expect(runnable(apply, TOOLS, true).run).toBeNull();
  expect(runnable(collect, TOOLS).run).toBeNull();
  expect(runnable(collect, TOOLS, true).run).toBe('direct');
  expect(runnable(list, []).run).toBeNull();
});

test('markdown twin: commands with the root, labels, needs and verified marks', () => {
  const md = render(sheet, '~/music');
  expect(md).toContain('cd ~/music && py w.py start');
  expect(md).toContain('**Touches a Live set: needs you**');
  expect(md).toContain('> **Needs you:** Reopen in Live.');
  expect(md).toContain('Checked today: ran.');
  expect(md).toContain('**Not verified yet.**');
  expect(render(sheet, '~/music')).toBe(md);
});

test('needs: watcher off, sets to collect (lessons left out), waiting items, open session items', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-'));
  writeFileSync(join(dir, 'w.pid'), '999999999\n');
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ sets: [
    { set: 'Songs/A/A.als', name: 'A', project: 'Songs/A', uncollected: 3, missing: 0, demo: 'this version' },
    { set: 'Sets/L/L.als', name: 'L', project: 'Sets/L', uncollected: 9, missing: 0, demo: 'none' },
  ] }));
  writeFileSync(join(dir, 'cat.csv'), 'id,kind,status\nstg-1,sound,waiting\nstg-2,take,approved\nstg-3,sound,waiting\n');
  mkdirSync(join(dir, 'Sessions'));
  writeFileSync(join(dir, 'Sessions', 'one.md'), '# S\n## Open\n- **bank** select\n');
  const n = needs(sheet, dir, '~/x');
  expect(n.map((x) => x.id)).toEqual(['watcher:w', 'sets:collect', 'catalog:c', 'session:open']);
  expect(n[0].fixes[0].cmd).toBe('cd ~/x && py w.py start');
  expect(n[1].list).toHaveLength(1);
  expect(n[1].list![0].fix!.cmd).toBe('cd ~/x && py k.py collect "Songs/A/A.als"');
  expect(n[1].detail).toContain('1 lesson sets left out');
  expect(n[2].title).toBe('2 waiting for you');
  expect(n[3].list).toEqual([{ text: 'bank select' }]);
  writeFileSync(join(dir, 'w.pid'), `${process.pid}\n`);
  expect(needs(sheet, dir, '~/x').map((x) => x.id)).not.toContain('watcher:w');
});

test('a closed port reads as down', async () => {
  expect(await listening(9, 300)).toBe(false);
});

// The project's own cheat sheet: the markdown must be the JSON rendered, and every Run must be one the runner may do.
const file = SANDBOX ? sheetPath(SANDBOX, (settings() as { commandCenter?: string | null }).commandCenter) : '';
test.skipIf(!file || !existsSync(file))("the project's markdown matches its JSON (run bun run command-md)", () => {
  const s = load(file)!;
  expect(readFileSync(mdPath(file), 'utf8')).toBe(render(s, shellPath(SANDBOX)));
  const ids = s.groups.flatMap((g) => g.items.map((i) => i.id));
  expect(new Set(ids).size).toBe(ids.length);
  let manifestTools: ManifestTool[] = [];
  try { manifestTools = JSON.parse(readFileSync(join(SANDBOX, 'Staging', 'tools.json'), 'utf8')).tools; } catch { /* none */ }
  for (const i of s.groups.flatMap((g) => g.items)) {
    expect(i.cmd.includes('"{root}')).toBe(false); // ~ doesn't expand inside quotes
    if (!i.tool) continue;
    const t = manifestTools.find((x) => x.name === i.tool!.name);
    expect(t, `${i.id}: ${i.tool.name} is in tools.json`).toBeDefined();
    expect(['owner', 'vill']).not.toContain(t!.access);
    expect(i.changes).not.toBe('live');
  }
  for (const f of [s.needs?.watchers?.map((w) => w.fix), s.needs?.services?.map((x) => x.start), s.needs?.catalogs?.flatMap((c) => [c.fix, ...(c.also ?? [])])].flat()) {
    if (f) expect(ids).toContain(f);
  }
});
