// The ozo plugin manifest: one JSON document that describes an engine, effect, pop or Playground node well enough to
// list it, check it and load it. First-party manifests are generated from the code's own descriptors (catalog.ts);
// third-party and native ones will use the same shape later. Pure TypeScript (no React, no audio, no DOM), so the
// validator runs in Bun, in the page and in a developer's own test run.
//
// Owner, 6 Dec 2026: "start working on a plugin marketplace", "where others could adopt and make other plugins and
// third party synths", "vst3 and all the various types of plugin support". Plan: the Parcel `plugin-marketplace`.

/** The schema id every manifest carries. Bump the number only for a breaking change. */
export const SCHEMA = 'ozo.plugin/1';

export const KINDS = ['engine', 'effect', 'pop', 'node'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * How the plugin's code is packaged. Web formats run inside ozo's page; native formats need a native host (planned,
 * see the Parcel) and are listed only so third-party and native entries fit the same catalog later.
 */
export const FORMATS = ['ozo-native', 'wam2', 'worklet', 'faust-wasm', 'vst3', 'au', 'auv3', 'clap', 'lv2', 'aax'] as const;
export type Format = (typeof FORMATS)[number];
export const WEB_FORMATS: readonly Format[] = ['ozo-native', 'wam2', 'worklet', 'faust-wasm'];
export const runsIn = (f: Format): 'page' | 'native-host' => (WEB_FORMATS.includes(f) ? 'page' : 'native-host');

/** What a plugin may touch. Anything not listed is refused by the host; `network` is never granted to a plugin that
 *  did not declare it, and the catalog shows every capability before install. */
export const CAPABILITIES = ['audio-in', 'audio-out', 'midi-in', 'microphone', 'library', 'storage', 'network'] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Who publishes it and where it may go: ozo's own closed pieces, open building blocks (viviv-io), or a third party. */
export const CHANNELS = ['ozo-private', 'viviv-io-open', 'third-party'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Port signals: the Playground's four (synths/wasm-dsp/ports.ts) plus `notes` (key and MIDI input). */
export const SIGNALS = ['audio', 'pitch', 'gate', 'mod', 'notes'] as const;
export type Signal = (typeof SIGNALS)[number];

export interface ManifestPort { id: string; label: string; dir: 'in' | 'out'; signal: Signal; poly?: boolean; param?: string }

export interface ManifestParam {
  id: string; label: string; group: string;
  min: number; max: number; step: number; default: number;
  unit?: string; curve?: 'linear' | 'log'; options?: readonly string[];
}

export interface ManifestPreset {
  name: string;
  values: Readonly<Record<string, number>>;
  /** Categories, e.g. ['bass', 'reese']: the detail panel groups presets by them. Optional. */
  tags?: readonly string[];
}

export interface Credit {
  /** What they did: "made by", "DSP code", "maths from". */
  role: string;
  name: string;
  /** Address without a scheme (ozo's builds hold no outside http(s) address). */
  url?: string;
  licence?: string;
}

export interface Entry {
  /** Where the code lives. First-party: a path inside ozo. Third-party: a file inside the package. */
  module: string;
  /** The pop that opens it (first-party), if any. */
  pop?: string;
  /** The page that shows it, if any (`#/instruments/fm`). */
  route?: string;
}

export interface PluginManifest {
  schema: typeof SCHEMA;
  /** Dotted, lower-case: `<publisher>.<kind>.<name>`, e.g. `ozo.engine.ziriz`. Never changes once listed. */
  id: string;
  /** Public name (NAMES.md for ours). */
  name: string;
  /** Card title: "ziriz · FM synth". */
  title: string;
  kind: Kind;
  format: Format;
  /** Semantic version, x.y.z. */
  version: string;
  summary: string;
  /** Engine family or effect family ("FM", "Time and space"). */
  family: string;
  tags: readonly string[];
  publisher: string;
  channel: Channel;
  /** SPDX id, or `LicenseRef-…` for a licence that is not open. */
  licence: string;
  credits: readonly Credit[];
  capabilities: readonly Capability[];
  ports: readonly ManifestPort[];
  params: readonly ManifestParam[];
  presets: readonly ManifestPreset[];
  entry: Entry;
  /** What the manifest could not take from code (shown on the detail panel as "Not declared yet"). */
  gaps: readonly string[];
  /** `sha256-<64 hex>` of the canonical JSON of every other field. */
  hash: string;
}

// ---------- canonical JSON and the hash ----------

/** JSON with keys sorted at every level and no spaces: the bytes the hash is taken over. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a string's UTF-8 bytes, as hex. Synchronous and dependency-free, so the page, Bun and a developer's
 *  test run all hash the same way (checked against node:crypto in the tests). */
export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const len = msg.length;
  const blocks = Math.ceil((len + 9) / 64);
  const buf = new Uint8Array(blocks * 64);
  buf.set(msg);
  buf[len] = 0x80;
  const bits = len * 8;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor(bits / 0x100000000));
  view.setUint32(buf.length - 4, bits >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(b * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(w[i - 15]!, 7) ^ r(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = r(w[i - 2]!, 17) ^ r(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh! + (r(e!, 6) ^ r(e!, 11) ^ r(e!, 25)) + ((e! & f!) ^ (~e! & g!)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((r(a!, 2) ^ r(a!, 13) ^ r(a!, 22)) + ((a! & bb!) ^ (a! & c!) ^ (bb! & c!))) >>> 0;
      hh = g; g = f; f = e; e = (d! + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a!) >>> 0; h[1] = (h[1]! + bb!) >>> 0; h[2] = (h[2]! + c!) >>> 0; h[3] = (h[3]! + d!) >>> 0;
    h[4] = (h[4]! + e!) >>> 0; h[5] = (h[5]! + f!) >>> 0; h[6] = (h[6]! + g!) >>> 0; h[7] = (h[7]! + hh!) >>> 0;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}

/** The hash a manifest should carry: over every field except `hash`. */
export function manifestHash(m: Omit<PluginManifest, 'hash'> | PluginManifest): string {
  const { hash: _drop, ...rest } = m as PluginManifest;
  return `sha256-${sha256Hex(canonical(rest))}`;
}

/** Seal a manifest: fill in its hash. */
export const seal = (m: Omit<PluginManifest, 'hash'>): PluginManifest => ({ ...m, hash: manifestHash(m) });

// ---------- the validator ----------

const ID = /^[a-z0-9]+(\.[a-z0-9][a-z0-9-]*){2,}$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const PART = /^[A-Za-z0-9_.:-]+$/;
const has = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Every problem with a manifest, in plain words; empty when it is valid. Never throws, whatever it is given. */
export function validateManifest(input: unknown): string[] {
  const out: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['manifest must be a JSON object'];
  const m = input as Record<string, unknown>;
  const at = str(m.id) ? m.id : '(no id)';
  const bad = (msg: string) => out.push(`${at}: ${msg}`);

  if (m.schema !== SCHEMA) bad(`schema must be "${SCHEMA}"`);
  if (!str(m.id) || !ID.test(m.id)) bad('id must be dotted lower-case, at least three parts (publisher.kind.name)');
  for (const k of ['name', 'title', 'summary', 'family', 'publisher', 'licence'] as const) if (!str(m[k])) bad(`${k} is required`);
  if (!has(KINDS, m.kind)) bad(`kind must be one of ${KINDS.join(', ')}`);
  if (!has(FORMATS, m.format)) bad(`format must be one of ${FORMATS.join(', ')}`);
  if (!has(CHANNELS, m.channel)) bad(`channel must be one of ${CHANNELS.join(', ')}`);
  if (!str(m.version) || !SEMVER.test(m.version)) bad('version must be semantic (x.y.z)');
  if (str(m.id) && has(KINDS, m.kind) && m.id.split('.')[1] !== m.kind) bad('the id\'s second part must be its kind');

  if (!Array.isArray(m.tags) || m.tags.some((t) => !str(t))) bad('tags must be a list of words');
  if (!Array.isArray(m.credits) || !m.credits.length) bad('credits: at least one (who made it)');
  else m.credits.forEach((c, i) => { const x = c as Credit; if (!str(x?.role) || !str(x?.name)) bad(`credits[${i}] needs a role and a name`); if (x?.url && /^[a-z]+:\/\//i.test(x.url)) bad(`credits[${i}].url is kept without its scheme`); });
  if (!Array.isArray(m.capabilities) || m.capabilities.some((c) => !has(CAPABILITIES, c))) bad(`capabilities must come from ${CAPABILITIES.join(', ')}`);
  else if (new Set(m.capabilities).size !== m.capabilities.length) bad('capabilities are listed twice');

  const params = Array.isArray(m.params) ? (m.params as ManifestParam[]) : (bad('params must be a list'), []);
  const ids = new Set<string>();
  for (const p of params) {
    const pid = str(p?.id) ? p.id : '(no id)';
    if (!str(p?.id) || !PART.test(p.id)) bad(`param ${pid}: id must be letters, digits, dots, colons or dashes`);
    if (ids.has(pid)) bad(`param ${pid}: duplicate id`);
    ids.add(pid);
    if (!str(p?.label)) bad(`param ${pid}: label is required`);
    if (![p?.min, p?.max, p?.step, p?.default].every(num)) { bad(`param ${pid}: min, max, step and default must be numbers`); continue; }
    if (p.min > p.max) bad(`param ${pid}: min is above max`);
    if (p.step <= 0) bad(`param ${pid}: step must be above 0`);
    if (p.default < p.min || p.default > p.max) bad(`param ${pid}: default ${p.default} is outside ${p.min}..${p.max}`);
    if (p.curve === 'log' && p.min <= 0) bad(`param ${pid}: a log curve needs min above 0`);
    if (p.options && (!Array.isArray(p.options) || !p.options.length)) bad(`param ${pid}: options must be a non-empty list`);
  }

  const ports = Array.isArray(m.ports) ? (m.ports as ManifestPort[]) : (bad('ports must be a list'), []);
  const portIds = new Set<string>();
  for (const p of ports) {
    const pid = str(p?.id) ? p.id : '(no id)';
    if (portIds.has(pid)) bad(`port ${pid}: duplicate id`);
    portIds.add(pid);
    if (!str(p?.label)) bad(`port ${pid}: label is required`);
    if (p?.dir !== 'in' && p?.dir !== 'out') bad(`port ${pid}: dir must be in or out`);
    if (!has(SIGNALS, p?.signal)) bad(`port ${pid}: signal must be one of ${SIGNALS.join(', ')}`);
  }
  if (has(KINDS, m.kind) && m.kind !== 'pop' && !ports.some((p) => p?.dir === 'out')) bad('an engine, effect or node needs an output port');

  const presets = Array.isArray(m.presets) ? (m.presets as ManifestPreset[]) : (bad('presets must be a list'), []);
  const names = new Set<string>();
  for (const p of presets) {
    if (!str(p?.name)) { bad('a preset has no name'); continue; }
    if (names.has(p.name)) bad(`preset "${p.name}": duplicate name`);
    names.add(p.name);
    if (!p.values || typeof p.values !== 'object') { bad(`preset "${p.name}": values must be an object`); continue; }
    for (const [k, v] of Object.entries(p.values)) if (!num(v)) bad(`preset "${p.name}": ${k} is not a number`);
    if (p.tags !== undefined && (!Array.isArray(p.tags) || p.tags.some((t) => !str(t)))) bad(`preset "${p.name}": tags must be a list of words`);
  }

  const e = m.entry as Entry | undefined;
  if (!e || !str(e.module)) bad('entry.module is required');
  else if (e.module.startsWith('/') || e.module.includes('..') || /^[a-z]+:/i.test(e.module)) bad('entry.module must be a relative path inside the package');
  if (!Array.isArray(m.gaps)) bad('gaps must be a list (empty when nothing is missing)');

  if (!str(m.hash) || !/^sha256-[0-9a-f]{64}$/.test(m.hash)) bad('hash must be sha256-<64 hex>');
  else if (out.length === 0 && m.hash !== manifestHash(m as unknown as PluginManifest)) bad('hash does not match the content');
  return out;
}

export interface Catalog { schema: 'ozo.catalog/1'; generatedFrom: string; items: readonly PluginManifest[] }

/** Problems across a whole catalog: each manifest's, plus duplicate ids. */
export function validateCatalog(c: Catalog): string[] {
  const out: string[] = [];
  if (c.schema !== 'ozo.catalog/1') out.push('catalog schema must be "ozo.catalog/1"');
  const seen = new Set<string>();
  for (const m of c.items) {
    out.push(...validateManifest(m));
    if (seen.has(m.id)) out.push(`${m.id}: listed twice`);
    seen.add(m.id);
  }
  return out;
}
