// The folof dashboard's model (#/command/folof): what the page sends and how it reads the answers. Pure (no React, no
// DOM): the tests read it as it is. The page only talks to folof's control channel on the ozo server:
//   POST /api/folof/command {line, from}   a line of folof's shell language, to every player that follows the channel
//   GET  /api/folof/stream                 server-sent events, one per line sent (from anyone)
//   GET  /api/folof/recent                 the last 50 lines
// Nothing here runs on the machine; a line only changes pictures that follow the channel (the folof page always does,
// the stream overlay only with &control=1).
import { PRESETS } from '../../../../modules/folof/presets';

export interface ControlLine { id: number; at: number; line: string; from: string }

/** Who the page says it is in every line it sends (the shell window shows it). */
export const FROM = 'starfield';
/** The server refuses longer lines. */
export const MAX_LINE = 200;

export interface PresetCard { id: string; name: string; line: string; loved: boolean; experimental: boolean; shell: boolean; family: 'voxel' | 'core' | 'sacred' | 'retro' }

const familyOf = (id: string): PresetCard['family'] => (id.startsWith('voxel-') ? 'voxel' : id.startsWith('sacred-') ? 'sacred' : id.startsWith('retro-') ? 'retro' : 'core');
// Core first: voxel-chrome used to lead the grid and bias manual picks toward Chrome voxel garden.
const FAMILY_ORDER: PresetCard['family'][] = ['core', 'sacred', 'retro', 'voxel'];

/** Every preset as a card: core first, then sacred, retro, voxel last (shell still drives voxel when picked). */
export function presetCards(source: readonly { id: string; name: string; line: string; loved?: boolean; experimental?: boolean; director?: number }[] = PRESETS): PresetCard[] {
  const byId = new Map<string, PresetCard>();
  for (const p of source) byId.set(p.id, { id: p.id, name: p.name, line: p.line, loved: !!p.loved, experimental: !!p.experimental, shell: p.director !== undefined, family: familyOf(p.id) });
  const all = [...byId.values()];
  return FAMILY_ORDER.flatMap((f) => all.filter((c) => c.family === f));
}

export interface Quick { label: string; line: string; danger?: boolean }
export interface QuickGroup { id: string; title: string; items: Quick[] }

/** The quick buttons: each sends exactly its line. */
export const QUICK: readonly QuickGroup[] = [
  { id: 'palette', title: 'Palette', items: ['violet', 'ecto', 'rose', 'steel'].map((p) => ({ label: p, line: `palette ${p}` })) },
  { id: 'shape', title: 'Shape', items: ['blocks', 'hex', 'pillars', 'spheres'].map((s) => ({ label: s, line: `morph --shape ${s}` })) },
  { id: 'finish', title: 'Finish', items: ['mirror', 'satin', 'holo'].map((f) => ({ label: f, line: `finish ${f}` })) },
  { id: 'rave', title: 'Rave', items: [{ label: 'sudo rave', line: 'sudo rave', danger: true }, { label: 'sudo rave 30', line: 'sudo rave 30', danger: true }, { label: 'exit', line: 'exit' }] },
  { id: 'shell', title: 'Shell', items: [{ label: 'open shell', line: 'shell open' }, { label: 'fold shell', line: 'shell close' }, { label: 'script on', line: 'auto on' }, { label: 'script off', line: 'auto off' }, { label: 'help', line: 'help' }] },
];

/** Why a line can't be sent, or null when it can. The server checks the same. */
export function lineProblem(line: string): string | null {
  const l = line.trim();
  if (!l) return 'Type a line first.';
  if (l.length > MAX_LINE) return `Up to ${MAX_LINE} characters (this one has ${l.length}).`;
  if (/[\u0000-\u001f]/.test(l)) return 'One line only.';
  return null;
}

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
/** The ozo server the page talks to unless set otherwise (the open-source ozo may run elsewhere for the stream). */
export const DEFAULT_SERVER = 'http://127.0.0.1:47137';
/** Where the chosen server is kept, per machine. */
export const SERVER_KEY = 'ozo:folof:server:v1';

/** A server address as the page uses it: a loopback origin without a trailing slash, '' for this page's own origin
 *  (the dev server passes /api on to its ozo), or null when it isn't on this machine. */
export function cleanServer(raw: string): string | null {
  const s = raw.trim().replace(/\/+$/, '');
  if (!s) return '';
  return LOOPBACK.test(s) ? s : null;
}

/** Where the folof server is: `server=` in the address wins (loopback only), then the saved setting, then the default. */
export function serverBase(query: string, saved: string | null = null): string {
  const q = cleanServer(new URLSearchParams(query).get('server') ?? '');
  if (q) return q;
  const s = saved === null ? null : cleanServer(saved);
  return s ?? DEFAULT_SERVER;
}

export type Reach = 'checking' | 'live' | 'missing' | 'down';

/** Read the answer to GET /api/folof/recent. `missing`: ozo answers but has no folof route yet (the server not restarted
 *  since ozo #15). `down`: nothing answered. */
export function classifyRecent(status: number | null, contentType: string | null, body: unknown): Reach {
  if (status === null) return 'down';
  if (status >= 500 && status !== 501) return 'down'; // the dev proxy answers 502/504 when ozo isn't running
  const lines = (body as { lines?: unknown } | null)?.lines;
  if (status === 200 && contentType?.includes('json') && Array.isArray(lines)) return 'live';
  return 'missing';
}

/** Keep lines that look like a ControlLine. */
export function asLines(x: unknown): ControlLine[] {
  if (!Array.isArray(x)) return [];
  return x.filter((l): l is ControlLine => !!l && typeof l === 'object' && typeof (l as ControlLine).id === 'number' && typeof (l as ControlLine).line === 'string')
    .map((l) => ({ id: l.id, at: typeof l.at === 'number' ? l.at : Date.now(), line: l.line, from: typeof l.from === 'string' ? l.from : 'remote' }));
}

/** One SSE `data:` payload as a line, or null. */
export function parseEvent(data: string): ControlLine | null {
  try { return asLines([JSON.parse(data)])[0] ?? null; } catch { return null; }
}

/** Add lines to the log in id order, once each, keeping the last `max`. */
export function mergeLog(log: readonly ControlLine[], add: readonly ControlLine[], max = 300): ControlLine[] {
  const seen = new Set(log.map((l) => l.id));
  const out = [...log];
  for (const l of add) if (!seen.has(l.id)) { seen.add(l.id); out.push(l); }
  out.sort((a, b) => a.id - b.id);
  return out.length > max ? out.slice(-max) : out;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A log row: time, who, the line. */
export function formatLine(l: ControlLine): string {
  const d = new Date(l.at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}  ${l.from.padEnd(9)}  ${l.line}`;
}

/** The last preset a line switched to, from the log (the picked card). */
export function lastPreset(log: readonly ControlLine[]): string | null {
  for (let i = log.length - 1; i >= 0; i--) { const m = /^preset\s+(\S+)/.exec(log[i]!.line.trim()); if (m) return m[1]!; }
  return null;
}

export interface SendResult { ok: boolean; listening?: number; sent?: ControlLine; error?: string }

/** POST one line. `fetchImpl` is for tests. */
export async function sendLine(base: string, line: string, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  const problem = lineProblem(line);
  if (problem) return { ok: false, error: problem };
  try {
    const r = await fetchImpl(`${base}/api/folof/command`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ line: line.trim(), from: FROM }) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; listening?: number; sent?: unknown; error?: string };
    if (!r.ok || !j.ok) return { ok: false, error: j.error ?? (r.status === 404 ? 'No folof route on this server yet.' : `The server said ${r.status}.`) };
    return { ok: true, listening: typeof j.listening === 'number' ? j.listening : undefined, sent: asLines([j.sent])[0] };
  } catch (e) { return { ok: false, error: (e as Error).message || 'Could not reach the server.' }; }
}

/** GET /api/folof/recent and classify it. A server without the folof route also has no CORS answer for this page, so
 *  a refused request is tried once more as no-cors: if anything answers, ozo is there but folof isn't. */
export async function probe(base: string, fetchImpl: typeof fetch = fetch): Promise<{ reach: Reach; lines: ControlLine[] }> {
  const url = `${base}/api/folof/recent`;
  try {
    const r = await fetchImpl(url, { headers: { accept: 'application/json' } });
    const ct = r.headers.get('content-type');
    const body = ct?.includes('json') ? await r.json().catch(() => null) : null;
    const reach = classifyRecent(r.status, ct, body);
    return { reach, lines: reach === 'live' ? asLines((body as { lines?: unknown }).lines) : [] };
  } catch {
    if (!base) return { reach: 'down', lines: [] };
    try { await fetchImpl(url, { mode: 'no-cors' }); return { reach: 'missing', lines: [] }; } catch { return { reach: 'down', lines: [] }; }
  }
}

// Drift (folof #17): the looks evolve on their own. Every control sends an ordinary shell line (commands.ts, drift.ts).
export interface DriftLook { id: string; weight: number }
export type DriftNumber = 'hold' | 'vary' | 'meld' | 'wander' | 'min';

/** The sliders: drift's own ranges (drift.ts applyDrift), seconds kept to a useful span. */
export const DRIFT_SLIDERS: readonly { key: DriftNumber; label: string; min: number; max: number; step: number; unit: string }[] = [
  { key: 'hold', label: 'Hold', min: 5, max: 600, step: 5, unit: 's' },
  { key: 'vary', label: 'Vary', min: 0, max: 1, step: 0.05, unit: '' },
  { key: 'meld', label: 'Meld', min: 0, max: 30, step: 0.5, unit: 's' },
  { key: 'wander', label: 'Wander', min: 0, max: 1, step: 0.05, unit: '' },
  { key: 'min', label: 'Shortest hold', min: 0, max: 600, step: 5, unit: 's' },
];
export const DENSITY = { min: 0.05, max: 1, step: 0.01 } as const;

const num = (v: number) => String(Number(v.toFixed(3)));
const ID = /^[\w-]+$/;
export const driftOn = (on: boolean) => `drift ${on ? 'on' : 'off'}`;
export const driftFollow = (on: boolean) => `drift follow ${on ? 'on' : 'off'}`;
export const driftNumber = (key: DriftNumber, v: number) => `drift ${key} ${num(v)}`;
export const densityLine = (v: number) => `density ${num(Math.min(DENSITY.max, Math.max(DENSITY.min, v)))}`;
/** One look's weight: 0 drops it from the set. */
export function driftWeight(id: string, w: number): string | null {
  if (!ID.test(id)) return null;
  const n = Math.min(10, Math.max(0, w));
  return n <= 0 ? `drift drop ${id}` : `drift add ${id} ${num(n)}`;
}
/** The whole set as one line (it replaces the set and turns drift on), or null when nothing has weight or it's too long. */
export function driftSet(looks: readonly DriftLook[]): string | null {
  const w = looks.filter((l) => l.weight > 0 && ID.test(l.id)).map((l) => `${l.id}=${num(Math.min(10, l.weight))}`);
  if (!w.length) return null;
  const line = `drift ${w.join(' ')}`;
  return line.length <= MAX_LINE ? line : null;
}
/** Change one look's weight in the page's copy of the set (0 takes it out). */
export function withWeight(looks: readonly DriftLook[], id: string, w: number): DriftLook[] {
  const n = Math.min(10, Math.max(0, w));
  const out = looks.filter((l) => l.id !== id || n > 0).map((l) => (l.id === id ? { ...l, weight: n } : l));
  if (n > 0 && !looks.some((l) => l.id === id)) out.push({ id, weight: n });
  return out;
}
