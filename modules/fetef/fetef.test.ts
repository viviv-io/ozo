// fetef: scopes, ranking, habits, pins and Recent, macros, the key scrub, the phone link, the overlay's key against the
// reserved list and every ozo command, and the server's sources on made-up folders.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry } from '../shortcuts/registry';
import { RESERVED } from '../shortcuts/reserved';
import { ozoCommands } from '../shortcuts/ozo';
import { FETEF_KEYS, PINNED, RECENT, SCOPES, TOP, clean, find, fingerprint, habit, habitBoost, macroEntry, noteUse, parseQuery, resolveMacro, score, tailnetLink, type Entry } from './core';
import { orderDesigns, readDesigns } from './designs';
import { loveEntries, momentEntries, passEntries, playlistEntries } from './server';

const E = (id: string, kind: Entry['kind'], title: string, extra: Partial<Entry> = {}): Entry => ({ id: `${kind}:${id}`, kind, title, area: 'test', ...extra });
const INDEX: Entry[] = [
  E('mixer', 'page', 'Mixer', { route: '/mixer' }),
  E('hud', 'command', 'Performance HUD', { chord: 'Mod+Shift+.' }),
  E('loop', 'sound', 'Deep house loop', { sub: '121 BPM', words: 'bm house pad' }),
  E('mix-loop', 'sound', 'Mixed down loop'),
  E('ozo', 'doc', 'ozo: a tour'),
  E('pb', 'playlist', 'Garage nights', { words: 'uk garage 2-step' }),
];

describe('parseQuery', () => {
  test('prefixes and words pick a scope and leave the words', () => {
    expect(parseQuery('~ deep').scope?.id).toBe('sounds');
    expect(parseQuery('~deep').text).toBe('deep');
    expect(parseQuery('sound: deep house').terms).toEqual(['deep', 'house']);
    expect(parseQuery('docs:tour').scope?.id).toBe('docs');
    expect(parseQuery('deep house').scope).toBeNull();
    expect(parseQuery('deep', 'pages').scope?.id).toBe('pages');
  });
  test('every scope has its own prefix', () => {
    const p = SCOPES.map((s) => s.prefix);
    expect(new Set(p).size).toBe(p.length);
  });
});

describe('score and find', () => {
  test('title start beats a word start beats inside beats letters in order beats details; a miss is 0', () => {
    const e = E('x', 'sound', 'Deep house loop', { words: 'velvet' });
    expect(score(e, ['deep'])).toBeGreaterThan(score(e, ['house']));
    expect(score(e, ['house'])).toBeGreaterThan(score(e, ['ouse']));
    expect(score(e, ['ouse'])).toBeGreaterThan(score(e, ['dhl']));
    expect(score(e, ['dhl'])).toBeGreaterThan(score(e, ['velvet']));
    expect(score(e, ['deep', 'zebra'])).toBe(0);
  });
  test('the best match is the Top hit, then sections strongest first', () => {
    const r = find(INDEX, 'mix');
    expect(r[0]!.section).toBe(TOP);
    expect(r[0]!.entry.id).toBe('page:mixer');
    expect(r[1]!.section).toBe('Sounds');
  });
  test('a scope narrows to its kinds and drops the Top hit', () => {
    const r = find(INDEX, '~ loop');
    expect(r.every((f) => f.entry.kind === 'sound')).toBe(true);
    expect(r.some((f) => f.section === TOP)).toBe(false);
  });
  test('a habit lifts an equal match but never a weak one over a strong one', () => {
    const now = 1_000_000_000_000;
    let u = noteUse(undefined, now); u = noteUse(u, now);
    const uses = { 'sound:mix-loop': u };
    expect(find(INDEX, 'loop', { uses, now })[0]!.entry.id).toBe('sound:mix-loop');
    expect(habitBoost(habit(u, now))).toBeLessThanOrEqual(30);
    expect(find(INDEX, 'mixer', { uses, now })[0]!.entry.id).toBe('page:mixer');
  });
  test('habits fade: a week later a pick counts half', () => {
    const u = noteUse(undefined, 0);
    expect(habit(u, 7 * 86_400_000)).toBeCloseTo(0.5, 5);
  });
  test('empty query: pins, then Recent (pins not repeated)', () => {
    const uses = { 'sound:loop': noteUse(undefined, 5), 'page:mixer': noteUse(undefined, 9) };
    const r = find(INDEX, '', { pins: ['doc:ozo', 'page:mixer'], uses });
    expect(r.map((f) => [f.section, f.entry.id])).toEqual([[PINNED, 'doc:ozo'], [PINNED, 'page:mixer'], [RECENT, 'sound:loop']]);
  });
});

describe('macros', () => {
  test('an entry lists its steps; steps gone since are reported, never guessed', () => {
    const m = { id: 'm1', name: 'Warm up', steps: [{ entry: 'page:mixer', action: 'open', label: 'Open: Mixer' }, { entry: 'sound:gone', action: 'play', label: 'Play: gone' }] };
    expect(macroEntry(m).sub).toBe('Open: Mixer → Play: gone');
    const r = resolveMacro(m, INDEX);
    expect(r.ok.map((x) => x.entry.id)).toEqual(['page:mixer']);
    expect(r.missing.map((s) => s.entry)).toEqual(['sound:gone']);
  });
});

describe('safety and links', () => {
  test('key-shaped text never enters the index', () => {
    // Built at run time, so no token-shaped string sits in this file.
    const gh = ['gh', 'p_', 'abcdefghijklmnopqrstuvwxyz0123'].join('');
    const e = clean(E('k', 'love', `token ${['sk', 'abcdefghijklmnopqrstu'].join('-')}`, { facts: [['note', gh]] }));
    expect(e.title).toContain('[hidden]');
    expect(e.facts![0]![1]).toBe('[hidden]');
  });
  test('fingerprints change with the content', () => {
    expect(fingerprint(INDEX)).toBe(fingerprint([...INDEX]));
    expect(fingerprint(INDEX)).not.toBe(fingerprint(INDEX.slice(1)));
  });
  test('phone link: the tailnet name on the page port, https, or none without a name', () => {
    expect(tailnetLink('phone-host', '5847', '/command/fetef')).toBe('https://phone-host:5847/#/command/fetef');
    expect(tailnetLink(null, '5847', '/x')).toBeNull();
  });
  test('⌘K and ⌘⇧Space: registered as fetef.open, not reserved, and no other ozo command uses them', () => {
    const noop = () => {};
    const reg = createRegistry({ reserved: RESERVED });
    reg.register(ozoCommands({ toggleHud: noop, collapseHud: noop, toggleSheet: noop, openSheet: noop, openPalette: noop, openShortcuts: noop }));
    expect(reg.keysOf('fetef.open')).toEqual(['Mod+k', 'Mod+Shift+Space']);
    for (const k of FETEF_KEYS) expect(reg.check(k, 'global', 'fetef.open')).toEqual([]);
    expect(reg.conflicts().filter((c) => [c.a, c.b].includes('fetef.open'))).toEqual([]);
  });
});

describe('server sources (made-up folders)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetef-'));
  test('playlists: Open in fm and Start a stream links', () => {
    const f = join(dir, 'playlists.json');
    writeFileSync(f, JSON.stringify([{ id: 'garage-nights', title: 'Garage nights', genres: ['UK garage'], bpm: 130 }]));
    const [p] = playlistEntries(f);
    expect(p!.url).toContain('?playlist=garage-nights');
    expect(p!.route).toBe('/command/streams?playlist=garage-nights');
    expect(playlistEntries(join(dir, 'missing.json'))).toEqual([]);
  });
  test('moments from kept files', () => {
    const m = join(dir, 'moments'); mkdirSync(m);
    writeFileSync(join(m, 'kept.json'), JSON.stringify([{ id: 'a1', name: 'Liked: dub techno', seed: 3, info: { genre: 'Dub techno', key: 'C# minor', tempo: 122 } }]));
    expect(momentEntries(m)[0]!.facts).toContainEqual(['Tempo', '122 BPM']);
  });
  test('loves from the taste csv, words searchable', () => {
    const f = join(dir, 'taste.csv');
    writeFileSync(f, 'at,kind,what,his words,where,how to get back\n2026-12-06,station,"Deep house, B melodic minor",whatever is playing now is also amazing,ozo fm,moments\n');
    const [l] = loveEntries(f);
    expect(l!.title).toBe('Deep house');
    expect(find([l!], 'amazing').length).toBe(1);
  });
  test('design passes: waiting or picked from picks.jsonl', () => {
    const root = join(dir, 'passes'); mkdirSync(join(root, 'a'), { recursive: true }); mkdirSync(join(root, 'b'));
    writeFileSync(join(root, 'a', 'pass.tsx'), ''); writeFileSync(join(root, 'b', 'pass.tsx'), '');
    writeFileSync(join(root, 'b', 'picks.jsonl'), '{"variant":"F","name":"Tucked reels"}\n');
    const r = passEntries(root);
    expect(r.find((e) => e.title === 'a')!.sub).toBe('Waiting for a pick');
    expect(r.find((e) => e.title === 'b')!.sub).toBe('Picked F Tucked reels');
  });
});

describe('designs waiting', () => {
  const file = { version: 1, items: [
    { pass: 'late', title: 'Late one', since: '2026-12-05T10:00:00Z', status: 'pending' },
    { pass: 'blocker', title: 'Blocks a build', since: '2026-12-06T10:00:00Z', blocking: 'a layout', url: 'http://127.0.0.1:4377/p/blocker/' },
    { pass: 'older', title: 'Older one', since: '2026-12-01T10:00:00Z' },
    { pass: 'broke', title: 'Broken pass', status: 'broken' },
    { pass: 'done', title: 'Picked already', since: '2026-11-01T10:00:00Z', status: 'picked' },
    { title: 'no pass name' },
  ] };
  test('blocking first, then oldest; picked and nameless items left out', () => {
    const d = readDesigns(file, 'http://127.0.0.1:4377/');
    expect(d.map((x) => x.pass)).toEqual(['blocker', 'older', 'late', 'broke']);
    expect(d[0]!.blocking).toBe('a layout');
    expect(d[1]!.url).toBe('http://127.0.0.1:4377/p/older/');
  });
  test('the file priority breaks ties inside a group; an empty or odd file gives nothing', () => {
    const d = orderDesigns([
      { pass: 'b', title: 'b', blocking: 'x', since: '2026-12-01', url: '', priority: 2 },
      { pass: 'a', title: 'a', blocking: 'x', since: '2026-12-02', url: '', priority: 1 },
    ]);
    expect(d.map((x) => x.pass)).toEqual(['a', 'b']);
    expect(readDesigns(null, 'x')).toEqual([]);
    expect(readDesigns({ items: 'nope' }, 'x')).toEqual([]);
  });
});
