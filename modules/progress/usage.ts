// Plan usage per agent, read from Claude Code's own transcripts (a port of the Quark shell's usage.py). No dollars.
//
// Claude Code keeps a transcript per session (<dir>/<session>.jsonl) and per subagent
// (<dir>/<session>/subagents/agent-<id>.jsonl, with a .meta.json naming its task and whether it finished).
// Only the token counts, timestamps and the meta description are read; message text is never kept or returned.
//
//   units = out + fresh_in / 5 + cached_in / 50   (the ratios models are priced at; a guide, not a meter)
//
// Transcripts are append-only, so each file is read from where the last read stopped.

import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

export interface Totals { out: number; fresh_in: number; cached_in: number; replies: number; first: number | null; last: number | null; active: number; model: string }
interface FileState extends Totals { offset: number; seen: Set<string>; models: Record<string, number>; prev: number | null }

const files = new Map<string, FileState>();
const blank = (): FileState => ({ out: 0, fresh_in: 0, cached_in: 0, replies: 0, first: null, last: null, active: 0, model: '?', offset: 0, seen: new Set(), models: {}, prev: null });

/** Adds one transcript line to the totals (only assistant replies carrying usage count, each reply once). */
export function addLine(s: FileState, line: string) {
  if (!line.includes('"usage"')) return;
  let j: { message?: { role?: string; id?: string; model?: string; usage?: Record<string, number> }; uuid?: string; timestamp?: string };
  try { j = JSON.parse(line); } catch { return; }
  const m = j.message ?? {}, u = m.usage;
  if (!u || m.role !== 'assistant') return;
  const id = m.id ?? j.uuid ?? '';
  if (s.seen.has(id)) return; // one reply can be written over several lines
  s.seen.add(id);
  s.out += u.output_tokens ?? 0;
  s.fresh_in += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  s.cached_in += u.cache_read_input_tokens ?? 0;
  s.replies++;
  if (m.model) s.models[m.model] = (s.models[m.model] ?? 0) + 1;
  const t = j.timestamp ? Date.parse(j.timestamp) / 1000 : NaN;
  if (Number.isFinite(t)) {
    // active time: gaps between replies, each capped at 5 minutes so idle stretches don't count
    if (s.prev != null && t >= s.prev) s.active += Math.min(t - s.prev, 300);
    s.prev = t;
    s.first = s.first == null ? t : Math.min(s.first, t);
    s.last = s.last == null ? t : Math.max(s.last, t);
  }
}
export const fresh = blank;

function read(path: string, size: number): FileState {
  let s = files.get(path);
  if (!s || size < s.offset) { s = blank(); files.set(path, s); }
  if (size === s.offset) return s;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(size - s.offset);
    const n = readSync(fd, buf, 0, buf.length, s.offset);
    const end = buf.subarray(0, n).lastIndexOf(10); // stop at the last whole line
    if (end < 0) return s;
    for (const line of buf.subarray(0, end).toString('utf8').split('\n')) addLine(s, line);
    s.offset += end + 1;
  } finally { closeSync(fd); }
  s.model = Object.entries(s.models).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '?';
  return s;
}

/** Claude Code's folder for a working directory: ~/.claude/projects/<the path with every non-alphanumeric as ->. */
export const transcriptDir = (cwd: string, home = homedir()) => join(home, '.claude', 'projects', resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'));

/** Transcript folders for a project: those of the project folder and each folder above it that exist. */
export function foldersFor(project: string, home = homedir()): string[] {
  const out: string[] = [];
  for (let d = resolve(project); ; d = dirname(d)) {
    const t = transcriptDir(d, home);
    if (existsSync(t)) out.push(t);
    if (d === dirname(d) || d === home) break;
  }
  return out;
}

export interface Row { kind: 'session' | 'subagent'; id: string; session: string; name: string; finished: boolean; mtime: number; started: number | null; activeMin: number; units: number; share: number; model: string; replies: number }

const jsonFile = (p: string): Record<string, unknown> => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; } };
const ls = (d: string) => { try { return readdirSync(d); } catch { return []; } };

/** Every session and subagent in these folders, with its share of all units. */
export function collect(folders: string[]): { rows: Row[]; totalUnits: number } {
  const rows: Row[] = [];
  const add = (path: string, base: Omit<Row, 'mtime' | 'started' | 'activeMin' | 'units' | 'share' | 'model' | 'replies'>) => {
    let st; try { st = statSync(path); } catch { return; }
    const t = read(path, st.size);
    if (!t.replies) return;
    rows.push({ ...base, mtime: st.mtimeMs / 1000, started: t.first, activeMin: Math.round(t.active / 6) / 10, units: Math.round(t.out + t.fresh_in / 5 + t.cached_in / 50), share: 0, model: t.model, replies: t.replies });
  };
  for (const folder of folders) {
    for (const f of ls(folder).filter((x) => x.endsWith('.jsonl'))) {
      const sid = f.slice(0, -6);
      const title = String(jsonFile(join(folder, sid, 'custom-title.json')).title ?? '');
      add(join(folder, f), { kind: 'session', id: sid, session: sid, name: title || `Session ${sid.slice(0, 8)}`, finished: false });
      const sub = join(folder, sid, 'subagents');
      for (const a of ls(sub).filter((x) => x.startsWith('agent-') && x.endsWith('.jsonl'))) {
        const meta = jsonFile(join(sub, a.slice(0, -6) + '.meta.json'));
        const aid = a.slice(6, -6);
        add(join(sub, a), { kind: 'subagent', id: aid, session: sid, name: String(meta.description ?? aid), finished: Boolean(meta.finished) });
      }
    }
  }
  const total = rows.reduce((a, r) => a + r.units, 0) || 1;
  for (const r of rows) r.share = Math.round((1000 * r.units) / total) / 10;
  return { rows, totalUnits: total };
}
