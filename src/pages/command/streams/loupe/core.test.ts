import { describe, expect, test } from 'bun:test';
import { createRegistry } from '../../../../../modules/shortcuts/registry';
import { FETEF_KEYS } from '../../../../../modules/fetef/core';
import { buildItems, defaultStream, index, isSafeOp, isStreamsRoute, LOUPE_KEYS, LOUPE_SCOPE, PANELS, readMemory, remember, safeItems, search, togglePin, type Item, type Sources, type StreamRef } from './core';

const stream = (id: string, o: Partial<StreamRef> = {}): StreamRef => ({ id, live: false, running: false, look: null, genre: null, theme: 'D', lockup: 'L3', mood: null, folof: null, ...o });

const looks = [
  { id: 'prism-drift', name: 'Prism Drift', family: 'prism', onAir: true, tags: ['glass', 'calm'] },
  { id: 'voxel-shell', name: 'Voxel Shell', family: 'voxel', onAir: true, tags: ['3d'] },
  { id: 'foil-smear', name: 'Foil Smear', family: 'foil', onAir: false, tags: ['metal'] },
  { id: 'neon-rain', name: 'Neon Rain', family: 'ecto', onAir: true, tags: ['prism'] },
  // hundreds more for the speed test
  ...Array.from({ length: 600 }, (_, i) => ({ id: `gen-${i}`, name: `Generated look ${i}`, family: 'gen', onAir: i % 2 === 0, tags: ['noise'] })),
];

const src = (o: Partial<Sources> = {}): Sources => ({
  streams: [stream('ozo-main', { running: true, live: true, look: 'voxel-shell' }), stream('ozo-test', { running: true })],
  looks,
  stations: [{ id: 'ozo-live', title: 'ozo live', line: 'the blend', tunable: true }, { id: 'slow-tide', title: 'Slow Tide', line: 'ambient', tunable: true }, { id: 'songs', title: 'Songs', line: 'own stream', tunable: false }],
  tuned: null,
  genres: [{ id: 'jungle', name: 'Jungle', aliases: ['junglist'], engine: 'generate' }, { id: 'dnb', name: 'Drum & bass', aliases: ['d&b'], engine: 'generate' }, { id: 'acid', name: 'Acid', engine: 'fm', family: 'Techno' }],
  blend: { engine: 'fm', weights: { jungle: 0.5 }, fmWeights: {} },
  themes: [{ id: 'A', name: 'Glass' }, { id: 'D', name: 'Terminal / scope' }],
  locks: [{ id: 'L3', name: 'streamed with ozo by viviv' }],
  moods: [{ id: 'calm', name: 'Calm' }],
  folofs: [{ id: 'prism-breathe', name: 'Prism breathe' }],
  mixLayers: ['lead', 'arps', 'bass', 'pad', 'drums'],
  generateParts: ['pluck', 'rim'],
  murumScenes: ['Campfire', 'Rainy forest'],
  sound: { layers: { lead: { on: true }, arps: { on: false }, bass: { on: true }, pad: { on: true }, drums: { on: true } }, generate: { pluck: true, rim: false }, murum: { on: false, scene: null } },
  panels: PANELS,
  ...o,
});

const items = buildItems(src());
const idx = index(items);
const titles = (q: string, o = {}) => search(idx, q, o).map((h) => h.item.title);

describe('ranking', () => {
  test('a title prefix beats a word start beats a substring beats a tag', () => {
    const t = titles('prism');
    expect(t[0]).toBe('Prism Drift');
    // Neon Rain only has "prism" as a tag; folof "Prism breathe" is a title prefix
    expect(t.indexOf('Prism Drift')).toBeLessThan(t.indexOf('Neon Rain'));
    expect(t).toContain('Neon Rain');
  });
  test('word starts inside a title match ("shell" → Voxel Shell first)', () => {
    expect(titles('shell')[0]).toBe('Voxel Shell');
  });
  test('"shader" lists the looks, on-air ones before off-air', () => {
    const hits = search(idx, 'shader', { limit: 1000 });
    expect(hits.length).toBeGreaterThan(300);
    expect(hits.every((h) => h.item.kind === 'look')).toBe(true);
    const firstOff = hits.findIndex((h) => h.item.sub?.includes('off air'));
    const lastOn = hits.map((h) => h.item.sub?.includes('off air')).lastIndexOf(false);
    expect(firstOff).toBeGreaterThan(lastOn);
  });
  test('"shader voxel" narrows looks by name', () => {
    expect(titles('shader voxel')).toEqual(['Voxel Shell']);
  });
  test('aliases: "junglist" finds Jungle, "d&b" finds Drum & bass', () => {
    expect(titles('junglist')[0]).toBe('Jungle');
    expect(titles('drum and')[0]).toBe('Drum & bass');
  });
  test('a loose in-order match still finds a look (typo-ish "prsm")', () => {
    expect(titles('prsm drft')).toContain('Prism Drift');
  });
  test('a recent pick lifts a match a little, but not past a better tier', () => {
    // same tier (both word starts): the recent one comes first
    expect(titles('rain')[0]).toBe('Neon Rain');
    expect(titles('rain', { recent: ['sound:murum:Rainy forest'] })[0]).toBe('murum: Rainy forest');
    // a better tier still wins: Prism Drift (prefix) over a recent Neon Rain (tag)
    expect(titles('prism', { recent: ['look:neon-rain'] })[0]).toBe('Prism Drift');
  });
  test('nothing matches → empty', () => { expect(titles('zzzqqq')).toEqual([]); });
  test('fast with hundreds of items', () => {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) search(idx, i % 2 ? 'gen 4' : 'look');
    expect((performance.now() - t0) / 50).toBeLessThan(20);
  });
});

describe('grouping', () => {
  test('sections stay together, ordered by their best hit', () => {
    const hits = search(idx, 'rain');
    const order = hits.map((h) => h.section);
    const seen: string[] = [];
    for (const s of order) if (seen[seen.length - 1] !== s) { expect(seen).not.toContain(s); seen.push(s); }
    expect(seen[0]).toBe('Looks');
    expect(seen).toContain('Sound');
  });
  test('empty query: Pinned, then Recent, then each section', () => {
    const hits = search(idx, '', { pins: ['panel:sound'], recent: ['look:prism-drift', 'panel:sound'] });
    expect(hits[0]).toMatchObject({ section: 'Pinned' });
    expect(hits[0].item.id).toBe('panel:sound');
    expect(hits[1]).toMatchObject({ section: 'Recent' });
    expect(hits[1].item.id).toBe('look:prism-drift');
    expect(hits.filter((h) => h.item.id === 'panel:sound')).toHaveLength(1);
    const secs = [...new Set(hits.map((h) => h.section))];
    expect(secs).toEqual(['Pinned', 'Recent', 'Looks', 'ozo fm stations', 'Genres', 'Picture', 'Sound', 'Panels']);
  });
  test('a kind filter keeps one section', () => {
    expect(search(idx, '', { kind: 'station' }).every((h) => h.item.kind === 'station')).toBe(true);
    expect(search(idx, 'a', { kind: 'genre' }).every((h) => h.item.kind === 'genre')).toBe(true);
  });
});

describe('actions', () => {
  const by = (id: string) => items.find((i) => i.id === id)!;
  test('a look sets the live stream first, then the others; pin is last', () => {
    const a = by('look:prism-drift').actions;
    expect(a[0].label).toBe('Set look on ozo-main (live)');
    expect(a[0].op).toMatchObject({ kind: 'post', path: '/api/streams/ozo-main/set', body: { look: 'prism-drift' } });
    expect(a[1].op).toMatchObject({ path: '/api/streams/ozo-test/set' });
    expect(a[a.length - 1].op.kind).toBe('pin');
  });
  test('a chosen target goes first', () => {
    const it = buildItems(src({ target: 'ozo-test' })).find((i) => i.id === 'look:prism-drift')!;
    expect(it.actions[0].op).toMatchObject({ path: '/api/streams/ozo-test/set' });
  });
  test('one stream: plain verbs', () => {
    const it = buildItems(src({ streams: [stream('solo')] })).find((i) => i.id === 'look:prism-drift')!;
    expect(it.actions[0].label).toBe('Set look');
  });
  test('the current look is marked on', () => { expect(by('look:voxel-shell').on).toBe(true); });
  test('an off-air look offers Put on air, never a set', () => {
    const a = by('look:foil-smear').actions;
    expect(a[0].op).toMatchObject({ path: '/api/broadcast/looks', body: { id: 'foil-smear', onAir: true } });
    expect(a.some((x) => x.op.kind === 'post' && x.op.path.includes('/set'))).toBe(false);
  });
  test('stations tune in with the Stations card call; untunable ones are left out', () => {
    expect(by('station:slow-tide').actions[0].op).toMatchObject({ path: '/api/broadcast/station', body: { id: 'slow-tide' } });
    expect(by('station:ozo-live').actions[0].op).toMatchObject({ body: { id: null } });
    expect(items.find((i) => i.id === 'station:songs')).toBeUndefined();
  });
  test('genres: Generate plays on the stream and leans the blend; fm only leans', () => {
    const j = by('genre:generate:jungle').actions;
    expect(j[0].op).toMatchObject({ path: '/api/streams/ozo-main/set', body: { genre: 'jungle' } });
    expect(j.find((a) => a.id === 'lean')!.op).toMatchObject({ path: '/api/broadcast/blend', body: { weights: { jungle: 0.75 } } });
    expect(j.find((a) => a.id === 'out')).toBeDefined();
    const f = by('genre:fm:acid').actions;
    expect(f[0].op).toMatchObject({ path: '/api/broadcast/blend', body: { fmWeights: { acid: 0.25 } } });
  });
  test('sound toggles send partial patches', () => {
    expect(by('sound:layer:arps').actions[0].op).toMatchObject({ path: '/api/broadcast/sound', body: { layers: { arps: { on: true } } } });
    expect(by('sound:layer:lead').actions[0].label).toBe('Turn lead off');
    expect(by('sound:murum').actions[0].op).toMatchObject({ body: { murum: { on: true } } });
    expect(by('sound:murum:Campfire').actions[0].op).toMatchObject({ body: { murum: { on: true, scene: 'Campfire' } } });
  });
  test('with the sound API missing, sound items still list, state unknown', () => {
    const it = buildItems(src({ sound: null })).find((i) => i.id === 'sound:layer:lead')!;
    expect(it.sub).toContain('state unknown');
    expect(it.actions[0].op.kind).toBe('post');
  });
  test('panels scroll to cockpit-<id>', () => {
    expect(by('panel:genre-blend').actions[0].op).toEqual({ kind: 'scroll', id: 'cockpit-genre-blend' });
  });
  test('picture fields use the per-stream set path', () => {
    expect(by('picture:theme:A').actions[0].op).toMatchObject({ path: '/api/streams/ozo-main/set', body: { theme: 'A' } });
    expect(by('picture:mood:none').actions[0].op).toMatchObject({ body: { mood: null } });
  });
  test('no streams: stream-only items drop out, the rest stay', () => {
    const it = buildItems(src({ streams: [] }));
    expect(it.find((i) => i.id === 'picture:theme:A')).toBeUndefined();
    expect(it.find((i) => i.id === 'station:slow-tide')).toBeDefined();
  });
});

describe('never anything destructive', () => {
  test('no built action stops, restarts, removes, duplicates or takes a stream live', () => {
    for (const it of items) for (const a of it.actions) {
      expect(isSafeOp(a.op, a.label)).toBe(true);
      if (a.op.kind === 'post') {
        expect(a.op.path).not.toMatch(/\/(stop|restart|live|duplicate|manager)\b/);
        if (a.op.path.startsWith('/api/streams/')) expect(a.op.path).toMatch(/^\/api\/streams\/[a-z0-9-]+\/set$/);
      }
      expect(a.label).not.toMatch(/\b(stop|restart|remove|delete|go live)\b/i);
    }
  });
  test('the rule refuses each forbidden path and label', () => {
    const post = (path: string) => ({ kind: 'post' as const, path, body: {}, say: '' });
    for (const p of ['/api/streams/a/stop', '/api/streams/a/restart', '/api/streams/a/live', '/api/streams/a/live/prepare', '/api/streams/a/duplicate', '/api/streams/a', '/api/streams', '/api/streams/manager', '/api/streams/a/owner'])
      expect(isSafeOp(post(p))).toBe(false);
    expect(isSafeOp(post('/api/broadcast/sound'), 'Stop the stream')).toBe(false);
    expect(isSafeOp(post('/api/streams/a/set'))).toBe(true);
  });
  test('safeItems strips smuggled actions and drops empty items', () => {
    const bad: Item[] = [
      { id: 'x', kind: 'panel', title: 'x', actions: [{ id: 's', label: 'Stop', op: { kind: 'post', path: '/api/streams/a/stop', body: {}, say: '' } }] },
      { id: 'y', kind: 'panel', title: 'y', actions: [{ id: 'g', label: 'Go', op: { kind: 'scroll', id: 'cockpit-sound' } }, { id: 'r', label: 'Restart', op: { kind: 'post', path: '/api/streams/a/restart', body: {}, say: '' } }] },
    ];
    const s = safeItems(bad);
    expect(s.map((i) => i.id)).toEqual(['y']);
    expect(s[0].actions.map((a) => a.id)).toEqual(['g']);
  });
});

describe('streams and memory', () => {
  test('the default stream is the live one, else the first running, else the first', () => {
    expect(defaultStream([stream('a'), stream('b', { running: true }), stream('c', { live: true })])!.id).toBe('c');
    expect(defaultStream([stream('a'), stream('b', { running: true })])!.id).toBe('b');
    expect(defaultStream([stream('a')])!.id).toBe('a');
    expect(defaultStream([])).toBeNull();
  });
  test('Recent keeps one of each, newest first; pins toggle; bad saved data reads clean', () => {
    let m = readMemory({ recent: ['a', 3, 'b'], pins: 'x' });
    expect(m).toEqual({ recent: ['a', 'b'], pins: [] });
    m = remember(m, 'b');
    expect(m.recent).toEqual(['b', 'a']);
    m = togglePin(togglePin(m, 'p'), 'q');
    expect(m.pins).toEqual(['p', 'q']);
    expect(togglePin(m, 'p').pins).toEqual(['q']);
  });
});

describe('scoping', () => {
  test('the loupe routes', () => {
    expect(isStreamsRoute('#/command/streams')).toBe(true);
    expect(isStreamsRoute('#/command/streams/cockpit')).toBe(true);
    expect(isStreamsRoute('#/command/streams?x=1')).toBe(true);
    expect(isStreamsRoute('#/command/broadcast')).toBe(false);
    expect(isStreamsRoute('#/command')).toBe(false);
  });
  test('⌘K runs the loupe while its scope is live, fetef elsewhere; ⌘⇧Space stays fetef', () => {
    const r = createRegistry({ mac: true });
    let ran = '';
    r.register({ id: 'fetef.open', label: 'fetef', scope: 'global', keys: FETEF_KEYS, run: () => { ran = 'fetef'; } });
    r.register({ id: 'streams.loupe', label: 'loupe', scope: LOUPE_SCOPE, keys: LOUPE_KEYS, run: () => { ran = 'loupe'; } });
    const press = (key: string, shift = false) => r.handle({ key, code: key === ' ' ? 'Space' : `Key${key.toUpperCase()}`, metaKey: true, ctrlKey: false, altKey: false, shiftKey: shift });
    press('k'); expect(ran).toBe('fetef');
    r.setScopes([LOUPE_SCOPE]);
    press('k'); expect(ran).toBe('loupe');
    press(' ', true); expect(ran).toBe('fetef');
    r.setScopes(['page:/command']);
    press('k'); expect(ran).toBe('fetef');
    // a shadow, not a clash: they never fight in one scope
    expect(r.conflicts().filter((c) => c.kind === 'clash')).toEqual([]);
  });
});
