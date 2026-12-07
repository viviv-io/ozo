// Builds the first-party catalog: one manifest for every ozo engine, kerek effect and pop, read from the code's own
// descriptors (the Instruments registry, each engine's params.ts and ports, kerek's EFFECTS and FAMILIES, the effect
// pops' presets and ports, the pop registry, each node's PortSpecs and modules/credits/open-source.json). Nothing here
// lists items by hand: a new engine, effect or pop shows up in the catalog the next time `bun run market` runs.
//
// Bun only (it reads files and imports worklet-backed nodes through stubbed `?worker&url` imports); the page reads
// the generated catalog.gen.json instead. Call `installWorkerStub()` before `buildCatalog()`.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { seal, type Capability, type Catalog, type Credit, type ManifestParam, type ManifestPort, type ManifestPreset, type PluginManifest } from './manifest';

const MODULES = join(import.meta.dir, '..');
const ROOT = join(MODULES, '..');

/** Bun cannot load Vite's `?worker&url` imports; the catalog only needs the PortSpecs beside them, so they resolve to
 *  an empty URL string here. */
export function installWorkerStub(): void {
  const G = globalThis as { __marketStub?: boolean };
  if (G.__marketStub) return;
  G.__marketStub = true;
  Bun.plugin({
    name: 'market-worker-url',
    setup(b) {
      b.onResolve({ filter: /\?worker&url$/ }, (a) => ({ path: a.path, namespace: 'market-url' }));
      b.onLoad({ filter: /.*/, namespace: 'market-url' }, () => ({ contents: 'export default ""', loader: 'js' }));
    },
  });
}

// ---------- reading the code ----------

const read = (p: string): string => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const rel = (p: string): string => relative(ROOT, p).split('\\').join('/');

/** Every source file under a module folder (tests left out), for capability scans. */
function sources(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (!['node_modules', 'fixtures', 'tools', 'dsp', 'server'].includes(n)) walk(p); }
      else if (/\.(ts|tsx|js)$/.test(n) && !/\.test\.|\.d\.ts$/.test(n)) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** What a module's own code reaches for: the microphone, the owner's library (the local server's Pool), the network. */
function scanCapabilities(dir: string): Capability[] {
  const text = sources(dir).map(read).join('\n');
  const caps: Capability[] = [];
  if (/getUserMedia/.test(text)) caps.push('microphone');
  if (/\/api\/(pool|library|sounds)|approved Pool|poolSound/i.test(text)) caps.push('library');
  if (/localStorage|indexedDB/.test(text)) caps.push('storage');
  if (/fetch\(\s*['"`]https?:|new WebSocket\(\s*['"`]wss?:/.test(text)) caps.push('network');
  return caps;
}

/** The module a lazy `load: () => import('…')` points at, read from the function's own source. */
function importPath(fn: () => unknown, from: string): string | null {
  const m = /import\(\s*['"]([^'"]+)['"]\s*\)/.exec(String(fn));
  return m ? join(from, m[1]!) : null;
}

/** A registered pop's module: its load() imports './X' from its own folder, so find the module folder holding X. */
function popModule(fn: () => unknown): string | null {
  const m = /import\(\s*['"]\.\/([^'"]+)['"]\s*\)/.exec(String(fn));
  if (!m) return null;
  for (const d of readdirSync(MODULES)) for (const ext of ['.tsx', '.ts']) if (read(join(MODULES, d, m[1]! + ext))) return join(MODULES, d, m[1]! + ext);
  return null;
}

/** A string constant from a source file (for ids that live in a React file Bun does not load here). */
function readConst(file: string, name: string): string | null {
  return new RegExp(`export const ${name} = ['"]([^'"]+)['"]`).exec(read(file))?.[1] ?? null;
}

/** "# lopol: ozo's performance looper" -> its heading and first paragraph's first sentence. */
function readmeLines(file: string): { heading: string; first: string } {
  const lines = read(file).split('\n');
  const heading = (lines.find((l) => l.startsWith('# ')) ?? '').replace(/^# /, '');
  const para = lines.slice(lines.findIndex((l) => l.startsWith('# ')) + 1).join('\n').split(/\n\s*\n/).map((s) => s.trim()).find((s) => s && !s.startsWith('#')) ?? '';
  const first = (/^(.+?[.!?])(\s|$)/.exec(para.replace(/\s+/g, ' '))?.[1] ?? para).replace(/`/g, '');
  return { heading, first };
}

interface OpenSourceProject { project: string; author: string; maker?: string; licence: string; url?: string; credit: string; usedBy: string[] }
const OPEN_SOURCE: OpenSourceProject[] = (JSON.parse(read(join(MODULES, 'credits/open-source.json')) || '{"projects":[]}') as { projects: OpenSourceProject[] }).projects;

const VERSION = (JSON.parse(read(join(ROOT, 'package.json'))) as { version: string }).version;
const MADE_BY: Credit = { role: 'made by', name: 'viviv' };
/** ozo stays closed (owner, 6 Dec 2026) until he decides otherwise; open building blocks would carry their own SPDX id. */
const OZO_LICENCE = 'LicenseRef-ozo-private';

function credits(name: string): Credit[] {
  const up = OPEN_SOURCE.filter((p) => p.usedBy.includes(name)).map((p): Credit => ({ role: 'DSP code', name: `${p.author}${p.maker ? ` (${p.maker})` : ''}`, url: p.url, licence: p.licence }));
  return [MADE_BY, ...up];
}

const toParam = (p: ManifestParam): ManifestParam => ({
  id: p.id, label: p.label, group: p.group || 'Main', min: p.min, max: p.max, step: p.step, default: p.default,
  ...(p.unit ? { unit: p.unit } : {}), ...(p.curve ? { curve: p.curve } : {}), ...(p.options ? { options: [...p.options] } : {}),
});
const toPort = (p: ManifestPort): ManifestPort => ({ id: p.id, label: p.label, dir: p.dir, signal: p.signal, ...(p.poly ? { poly: true } : {}), ...(p.param ? { param: p.param } : {}) });
const toPreset = (p: { name: string; values: Readonly<Record<string, number>>; tags?: readonly string[] }): ManifestPreset =>
  ({ name: p.name, values: { ...p.values }, ...(p.tags?.length ? { tags: [...p.tags] } : {}) });
const words = (...s: string[]): string[] => [...new Set(s.flatMap((x) => x.toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length > 2 && !STOP.has(w)))];
const STOP = new Set(['and', 'the', 'with', 'for', 'one', 'its', 'synth', 'style', 'from', 'into']);

// ---------- engines ----------

async function engines(): Promise<PluginManifest[]> {
  const { INSTRUMENTS } = await import('../instruments/registry');
  const out: PluginManifest[] = [];
  for (const d of INSTRUMENTS) {
    const enginePath = importPath(d.load, join(MODULES, 'instruments'));
    if (!enginePath) throw new Error(`${d.id}: cannot read its engine module from load()`);
    const dir = dirname(enginePath);
    const gaps: string[] = ['No version of its own: the catalog uses ozo\'s package version.'];
    const pm = await import(join(dir, 'params.ts')) as { PARAMS: ManifestParam[]; PRESETS?: { name: string; values: Record<string, number> }[] };
    let presets: ManifestPreset[] = (pm.PRESETS ?? []).map(toPreset);
    if (!pm.PRESETS) {
      // Presets kept outside params.ts: vovov's styles (data.gen.ts) and tumut's kits (kits.ts).
      if (read(join(dir, 'data.gen.ts')).includes('export const STYLES')) {
        const { STYLES } = await import(join(dir, 'data.gen.ts')) as { STYLES: { id: string }[] };
        const { styleValues } = await import(join(dir, 'params.ts')) as { styleValues: (s: unknown) => Record<string, number> };
        presets = STYLES.map((s) => ({ name: s.id, values: styleValues(s) }));
        gaps.push('Presets are its styles (data.gen.ts), not a PRESETS list in params.ts.');
      } else if (read(join(dir, 'kits.ts')).includes('export const KITS')) {
        const { KITS } = await import(join(dir, 'kits.ts')) as { KITS: { name: string; values: Record<string, number> }[] };
        presets = KITS.map(toPreset);
        gaps.push('Presets are its kits (kits.ts), with patterns the manifest leaves out.');
      } else gaps.push('No presets found in code.');
    }
    const em = await import(enginePath) as { PORTS?: ManifestPort[] };
    let ports: ManifestPort[];
    if (em.PORTS) ports = em.PORTS.map(toPort);
    else {
      ports = [{ id: 'notes', label: 'Notes', dir: 'in', signal: 'notes' }, { id: 'out', label: 'Out', dir: 'out', signal: 'audio' }];
      gaps.push('No Playground ports declared in code: listed as notes in and audio out.');
    }
    const caps: Capability[] = ['audio-out', 'midi-in', ...scanCapabilities(dir)];
    out.push(seal({
      schema: 'ozo.plugin/1', id: `ozo.engine.${d.name}`, name: d.name, title: `${d.name} · ${d.subtitle}`, kind: 'engine',
      format: 'ozo-native', version: VERSION, summary: d.kind, family: d.subtitle, tags: words(d.subtitle, d.kind),
      publisher: 'ozo', channel: 'ozo-private', licence: OZO_LICENCE, credits: credits(d.name), capabilities: [...new Set(caps)],
      ports, params: pm.PARAMS.map(toParam), presets,
      entry: { module: rel(enginePath.replace(/(\.ts)?$/, '.ts')), route: `#/instruments/${d.id}` },
      gaps,
    }));
  }
  return out;
}

// ---------- kerek effects ----------

async function effects(): Promise<PluginManifest[]> {
  const { EFFECTS, FAMILIES } = await import('../fx/effects/index');
  const { FX_POPS, REPLACED, SKIPPED, fxPopId, fxTitle, modTargets } = await import('../fxpops/catalog');
  const { STRETCH_PRESETS } = await import('../fx/effects/stretch');
  const out: PluginManifest[] = [];
  for (const def of EFFECTS) {
    const spec = FX_POPS.find((s) => s.type === def.type);
    // An effect another pop stands for (stretch is dilid) takes that pop's public name.
    const title = SKIPPED[def.type] ? `dilid · ${def.name}` : fxTitle(def);
    const name = title.includes(' · ') ? title.split(' · ')[0]! : def.type;
    const family = FAMILIES.find((f) => f.types.includes(def.type))?.label ?? 'Effects';
    const gaps: string[] = ['No version of its own: the catalog uses ozo\'s package version.'];
    const presets = (spec?.presets ?? (def.type === 'stretch' ? STRETCH_PRESETS : [])).map(toPreset);
    if (!presets.length) gaps.push('No presets in code yet.');
    const pop = SKIPPED[def.type] ? 'dilid' : REPLACED[def.type] ? fxPopId(REPLACED[def.type]!) : fxPopId(def.type);
    if (REPLACED[def.type]) gaps.push(`Its own pop was folded into ${fxTitle(EFFECTS.find((e) => e.type === REPLACED[def.type])!)}; it opens that pop.`);
    const ports: ManifestPort[] = [
      { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
      ...modTargets(def).map((p): ManifestPort => ({ id: `mod:${p.id}`, label: p.label, dir: 'in', signal: 'mod', param: p.id })),
      { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
    ];
    const file = join(MODULES, 'fx/effects', `${def.type}.ts`);
    out.push(seal({
      schema: 'ozo.plugin/1', id: `ozo.effect.${def.type}`, name, title, kind: 'effect', format: 'ozo-native', version: VERSION,
      summary: def.line, family, tags: words(family, def.name, def.type, name), publisher: 'ozo', channel: 'ozo-private',
      licence: OZO_LICENCE, credits: credits(name), capabilities: ['audio-in', 'audio-out'],
      ports, params: def.params.map(toParam), presets,
      entry: { module: rel(read(file) ? file : join(MODULES, 'fx/effects/index.ts')), pop },
      gaps,
    }));
  }
  return out;
}

// ---------- pops that are not one effect ----------

async function popsList(): Promise<PluginManifest[]> {
  await import('../binaural/pop');
  await import('../dilid/pop');
  await import('../fxpops/register');
  await import('../gigig/pop');
  await import('../kekek/pop');
  await import('../radio/pop');
  const { pops } = await import('../pops/registry');
  const out: PluginManifest[] = [];
  const nodePorts = async (file: string, name: string): Promise<ManifestPort[]> => ((await import(file)) as Record<string, ManifestPort[]>)[name]!.map(toPort);

  // Sorted by id, so the catalog is the same whichever module registered its pop first (tests share one registry).
  for (const d of pops.all().filter((p) => !p.id.startsWith('fx-')).sort((a, b) => a.id.localeCompare(b.id))) {
    const mod = popModule(d.load);
    const dir = mod ? dirname(mod) : join(MODULES, d.id);
    const gaps = ['No version of its own: the catalog uses ozo\'s package version.'];
    let ports: ManifestPort[] = [];
    let params: ManifestParam[] = [];
    let presets: ManifestPreset[] = [];
    if (d.id === 'dilid') {
      ports = await nodePorts(join(dir, 'node.ts'), 'DILID_PORTS');
      const st = await import('../fx/effects/stretch');
      params = st.STRETCH_PARAMS.map(toParam);
      presets = st.STRETCH_PRESETS.map(toPreset);
    } else if (existsSync(join(dir, 'cloud.ts'))) {
      ports = await nodePorts(join(dir, 'cloud.ts'), 'CLOUD_PORTS');
      gaps.push('Its settings are not declared as param descriptors yet (the panel holds them).', 'No presets in code yet.');
    } else {
      // a pop with no audio ports of its own (folof's look pop draws; it makes no sound)
      gaps.push('No ports declared: it has no cloud.ts.', 'Its settings are not declared as param descriptors yet (the panel holds them).', 'No presets in code yet.');
    }
    const name = d.title.split(' · ')[0]!;
    out.push(seal({
      schema: 'ozo.plugin/1', id: `ozo.pop.${d.id}`, name, title: d.title, kind: 'pop', format: 'ozo-native', version: VERSION,
      summary: d.line, family: 'Pops', tags: words(...(d.keywords ?? []), d.title), publisher: 'ozo', channel: 'ozo-private',
      licence: OZO_LICENCE, credits: credits(name), capabilities: [...new Set<Capability>(['audio-in', 'audio-out', ...scanCapabilities(dir)])],
      ports, params, presets, entry: { module: rel(mod ?? dir), pop: d.id }, gaps,
    }));
  }

  // Pops that mount their own DockWindow (not in the registry): lopol and punup. Name and line from their READMEs.
  const docked = [
    { dir: 'lopol', ports: ['node.ts', 'TRACK_PORTS'], idFile: 'LopolDock.tsx', idName: 'LOPOL_DOCK_ID' },
    { dir: 'mess', ports: ['node.ts', 'PUNUP_PORTS'], idFile: 'Panel.tsx', idName: 'PUNUP_ID' },
  ];
  for (const x of docked) {
    const dir = join(MODULES, x.dir);
    const { heading: raw, first } = readmeLines(join(dir, 'README.md'));
    const heading = raw.replace(/\s*\([^)]*\)/g, '');
    const name = heading.split(/[\s:(]/)[0]!;
    const sub = heading.split(':').slice(1).join(':').trim();
    const popId = readConst(join(dir, x.idFile), x.idName);
    if (!popId) throw new Error(`${x.dir}: no ${x.idName} in ${x.idFile}`);
    const gaps = ['No version of its own: the catalog uses ozo\'s package version.', 'Its settings are not declared as param descriptors yet (the panel holds them).', 'No presets in code yet.'];
    if (x.dir === 'lopol') gaps.push('Ports are per track (4 to 8 tracks); the manifest lists one track\'s.');
    out.push(seal({
      schema: 'ozo.plugin/1', id: `ozo.pop.${name}`, name, title: sub ? `${name} · ${sub.replace(/^ozo's /, '')}` : name, kind: 'pop',
      format: 'ozo-native', version: VERSION, summary: /DockDeck|rail chip/.test(first) && sub ? `${sub[0]!.toUpperCase()}${sub.slice(1)}.` : first, family: 'Pops', tags: words(heading, first), publisher: 'ozo',
      channel: 'ozo-private', licence: OZO_LICENCE, credits: credits(name),
      capabilities: [...new Set<Capability>(['audio-in', 'audio-out', ...scanCapabilities(dir)])],
      ports: await nodePorts(join(dir, x.ports[0]!), x.ports[1]!), params: [], presets: [],
      entry: { module: rel(join(dir, x.ports[0]!)), pop: popId }, gaps,
    }));
  }
  return out;
}

/** The whole first-party catalog, engines first, then effects, then pops. */
export async function buildCatalog(): Promise<Catalog> {
  installWorkerStub();
  const items = [...await engines(), ...await effects(), ...await popsList()];
  return { schema: 'ozo.catalog/1', generatedFrom: 'modules/market/catalog.ts', items };
}

/** The catalog as the file holds it: two-space JSON and a trailing newline. */
export const catalogText = (c: Catalog): string => `${JSON.stringify(c, null, 2)}\n`;
