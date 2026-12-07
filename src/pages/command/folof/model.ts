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

// The Chrome voxels family (ozo PR #15, branch claude/folof-voxel). Listed here until that lands; once modules/folof's
// own PRESETS carry them, those win and these drop out (merged by id).
const VOXEL: readonly Omit<PresetCard, 'family' | 'loved' | 'experimental'>[] = [
  { id: 'voxel-chrome', name: 'Chrome voxels', line: 'Chrome blocks under a violet sky: columns pump with the spectrum, the grid pulses on the beat, vines grow with the level.', shell: false },
  { id: 'voxel-shell', name: 'Hacker shell', line: 'A CRT terminal types commands over the city, and each one changes it. Now and then: sudo rave, then exit.', shell: true },
  { id: 'voxel-ecto-bloom', name: 'Ecto bloom city', line: 'A taller ecto city seen lower down: vines race up with the level and flower on every note.', shell: false },
  { id: 'voxel-overlay', name: 'Voxel overlay (see-through)', line: 'Only the blocks, vines and grid on a see-through ground, for laying over a camera or a game.', shell: false },
];

const familyOf = (id: string): PresetCard['family'] => (id.startsWith('voxel-') ? 'voxel' : id.startsWith('sacred-') ? 'sacred' : id.startsWith('retro-') ? 'retro' : 'core');
const FAMILY_ORDER: PresetCard['family'][] = ['voxel', 'core', 'sacred', 'retro'];

/** Every preset as a card: the voxel family first (what the shell drives), then core, sacred and retro. */
export function presetCards(source: readonly { id: string; name: string; line: string; loved?: boolean; experimental?: boolean; director?: number }[] = PRESETS): PresetCard[] {
  const byId = new Map<string, PresetCard>();
  for (const v of VOXEL) byId.set(v.id, { ...v, loved: false, experimental: false, family: 'voxel' });
  for (const p of source) byId.set(p.id, { id: p.id, name: p.name, line: p.line, loved: !!p.loved, experimental: !!p.experimental, shell: p.director !== undefined || byId.get(p.id)?.shell === true, family: familyOf(p.id) });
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
/** Where the folof server is: the page's own origin (the dev server passes /api on to ozo) unless `server=` names
 *  another loopback origin, such as a spare ozo running the folof branch. Anything else is ignored. */
export function serverBase(query: string): string {
  const s = new URLSearchParams(query).get('server')?.replace(/\/+$/, '') ?? '';
  return LOOPBACK.test(s) ? s : '';
}

export type Reach = 'checking' | 'live' | 'missing' | 'down';

/** Read the answer to GET /api/folof/recent. `missing`: ozo answers but has no folof route yet (PR #15 not merged, or
 *  the server not restarted since). `down`: nothing answered. */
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

/** GET /api/folof/recent and classify it. */
export async function probe(base: string, fetchImpl: typeof fetch = fetch): Promise<{ reach: Reach; lines: ControlLine[] }> {
  try {
    const r = await fetchImpl(`${base}/api/folof/recent`, { headers: { accept: 'application/json' } });
    const ct = r.headers.get('content-type');
    const body = ct?.includes('json') ? await r.json().catch(() => null) : null;
    const reach = classifyRecent(r.status, ct, body);
    return { reach, lines: reach === 'live' ? asLines((body as { lines?: unknown }).lines) : [] };
  } catch { return { reach: 'down', lines: [] }; }
}
