// The plugin manifest: hashing, the validator (good and broken manifests), the generated first-party catalog (fresh,
// valid, complete against the code's own registries) and the catalog's search and filters.
import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCatalog, catalogText } from './catalog';
import { CAPABILITIES, FORMATS, canonical, manifestHash, runsIn, seal, sha256Hex, validateCatalog, validateManifest, type Catalog, type PluginManifest } from './manifest';
import { facets, filterCatalog } from './search';

const good = (): PluginManifest => seal({
  schema: 'ozo.plugin/1', id: 'acme.effect.gogog', name: 'gogog', title: 'gogog · Test gain', kind: 'effect', format: 'worklet',
  version: '1.2.3', summary: 'A gain.', family: 'Tone', tags: ['gain'], publisher: 'acme', channel: 'third-party', licence: 'MIT',
  credits: [{ role: 'made by', name: 'Acme' }], capabilities: ['audio-in', 'audio-out'],
  ports: [{ id: 'in', label: 'In', dir: 'in', signal: 'audio' }, { id: 'out', label: 'Out', dir: 'out', signal: 'audio' }],
  params: [{ id: 'gain', label: 'Gain', group: 'Main', min: 0, max: 2, step: 0.01, default: 1 }],
  presets: [{ name: 'Unity', values: { gain: 1 } }],
  entry: { module: 'dist/processor.js' }, gaps: [],
});

describe('hash', () => {
  it('matches node:crypto on empty, short, multi-block and unicode text', () => {
    for (const t of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'y'.repeat(200), 'dusud · binaural ⌘K é'])
      expect(sha256Hex(t)).toBe(createHash('sha256').update(t, 'utf8').digest('hex'));
  });
  it('is the same whatever the key order', () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    const m = good();
    const shuffled = Object.fromEntries(Object.entries(m).reverse()) as PluginManifest;
    expect(manifestHash(shuffled)).toBe(m.hash);
  });
});

describe('validateManifest', () => {
  it('passes a good manifest', () => expect(validateManifest(good())).toEqual([]));
  it('never throws on junk', () => {
    for (const j of [null, 1, 'x', [], {}, { id: 3 }, { params: [null], ports: [7], presets: ['a'] }]) expect(validateManifest(j).length).toBeGreaterThan(0);
  });
  it('catches a changed field through the hash', () => {
    const m = { ...good(), summary: 'Changed after sealing.' };
    expect(validateManifest(m)).toEqual(['acme.effect.gogog: hash does not match the content']);
  });
  const broken: [string, (m: PluginManifest) => unknown][] = [
    ['schema', (m) => ({ ...m, schema: 'other/1' })],
    ['id must be dotted', (m) => ({ ...m, id: 'Gogog' })],
    ['second part must be its kind', (m) => ({ ...m, id: 'acme.engine.gogog' })],
    ['format must be one of', (m) => ({ ...m, format: 'vst2' })],
    ['version must be semantic', (m) => ({ ...m, version: '1.2' })],
    ['capabilities must come from', (m) => ({ ...m, capabilities: ['camera'] })],
    ['capabilities are listed twice', (m) => ({ ...m, capabilities: ['network', 'network'] })],
    ['default 5 is outside', (m) => ({ ...m, params: [{ ...m.params[0]!, default: 5 }] })],
    ['log curve needs min above 0', (m) => ({ ...m, params: [{ ...m.params[0]!, curve: 'log' }] })],
    ['duplicate id', (m) => ({ ...m, params: [m.params[0]!, m.params[0]!] })],
    ['needs an output port', (m) => ({ ...m, ports: [m.ports[0]!] })],
    ['signal must be one of', (m) => ({ ...m, ports: [...m.ports, { id: 'x', label: 'X', dir: 'in', signal: 'cv' }] })],
    ['duplicate name', (m) => ({ ...m, presets: [m.presets[0]!, m.presets[0]!] })],
    ['relative path inside the package', (m) => ({ ...m, entry: { module: 'https://cdn.example/x.js' } })],
    ['relative path inside the package', (m) => ({ ...m, entry: { module: '../../etc/x.js' } })],
    ['kept without its scheme', (m) => ({ ...m, credits: [{ role: 'made by', name: 'A', url: 'https://a.example' }] })],
    ['at least one', (m) => ({ ...m, credits: [] })],
    ['hash must be', (m) => ({ ...m, hash: 'md5-x' })],
  ];
  for (const [want, f] of broken) it(`refuses: ${want}`, () => expect(validateManifest(f(good())).join('\n')).toContain(want));

  it('knows every format and which ones run in the page', () => {
    expect(FORMATS).toContain('wam2');
    expect(runsIn('wam2')).toBe('page');
    expect(runsIn('vst3')).toBe('native-host');
    expect(runsIn('aax')).toBe('native-host');
    expect(CAPABILITIES).toContain('network');
  });
});

describe('first-party catalog', async () => {
  const cat = await buildCatalog();
  const file = readFileSync(join(import.meta.dir, 'catalog.gen.json'), 'utf8');

  it('is up to date on disk (run bun run market)', () => expect(file).toBe(catalogText(cat)));
  it('every manifest is valid', () => expect(validateCatalog(cat)).toEqual([]));

  it('lists every engine in the Instruments registry, under its public name', async () => {
    const { INSTRUMENTS } = await import('../instruments/registry');
    expect(cat.items.filter((m) => m.kind === 'engine').map((m) => m.name)).toEqual(INSTRUMENTS.map((i) => i.name));
  });
  it('lists every kerek effect with its own params', async () => {
    const { EFFECTS } = await import('../fx/effects/index');
    const fx = cat.items.filter((m) => m.kind === 'effect');
    expect(fx.map((m) => m.id)).toEqual(EFFECTS.map((e) => `ozo.effect.${e.type}`));
    for (const e of EFFECTS) expect(fx.find((m) => m.id === `ozo.effect.${e.type}`)!.params.map((p) => p.id)).toEqual(e.params.map((p) => p.id));
  });
  it('lists the registered pops that are not one effect, plus lopol and punup', () => {
    expect(cat.items.filter((m) => m.kind === 'pop').map((m) => m.name).sort()).toEqual(['dilid', 'dusud', 'gigig', 'kekek', 'lopol', 'ozo fm radio', 'punup']);
  });
  it('credits upstream code from open-source.json', () => {
    for (const n of ['polop', 'rinir']) {
      const m = cat.items.find((x) => x.name === n)!;
      expect(m.credits.some((c) => c.licence === 'MIT')).toBe(true);
    }
  });
  it('declares no network for any first-party item, and every one is ozo-private for now', () => {
    for (const m of cat.items) { expect(m.capabilities).not.toContain('network'); expect(m.channel).toBe('ozo-private'); }
  });
  it('holds no machine path or outside address', () => {
    expect(file).not.toMatch(/\/Users\/|https?:\/\/(?!127\.0\.0\.1|localhost)/);
  });
});

describe('search and filters', () => {
  const cat: Catalog = { schema: 'ozo.catalog/1', generatedFrom: 'test', items: [
    good(),
    seal({ ...good(), id: 'ozo.engine.ziriz', name: 'ziriz', title: 'ziriz · FM synth', kind: 'engine', family: 'FM synth', tags: ['fm', 'bells'], summary: 'Four operators.', presets: [{ name: 'Lantern Bell', values: {} }], hash: undefined } as never),
  ] };
  it('matches name, tags, summary and preset names, all words', () => {
    expect(filterCatalog(cat.items, { q: 'ziriz' }).map((m) => m.name)).toEqual(['ziriz']);
    expect(filterCatalog(cat.items, { q: 'lantern' }).map((m) => m.name)).toEqual(['ziriz']);
    expect(filterCatalog(cat.items, { q: 'fm bells' }).map((m) => m.name)).toEqual(['ziriz']);
    expect(filterCatalog(cat.items, { q: 'fm gain' })).toEqual([]);
  });
  it('filters by kind, family and tag', () => {
    expect(filterCatalog(cat.items, { kind: 'effect' }).map((m) => m.name)).toEqual(['gogog']);
    expect(filterCatalog(cat.items, { family: 'FM synth' }).map((m) => m.name)).toEqual(['ziriz']);
    expect(filterCatalog(cat.items, { tag: 'gain' }).map((m) => m.name)).toEqual(['gogog']);
  });
  it('counts facets', () => {
    const f = facets(cat.items);
    expect(f.kinds).toEqual([{ value: 'engine', count: 1 }, { value: 'effect', count: 1 }]);
    expect(f.tags.map((t) => t.value)).toContain('bells');
  });
});
