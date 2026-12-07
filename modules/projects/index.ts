// Projects: songs, performance sets, lessons and sampling sessions, their status, ideas and the latest session summary.
// Reads the folders; status lives in this app's data/projects.json. New projects are made by the project plugin's script.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, relative } from 'node:path';
import { APP, SANDBOX } from '../library';

export const STATUSES = ['idea', 'sketch', 'arranging', 'mixing', 'done', 'parked'] as const;
const STATUS_FILE = join(APP, 'data', 'projects.json');

interface StatusEntry { status: string; note?: string; updated: string; kind?: string; created?: string }
export function statuses(): Record<string, StatusEntry> {
  try { return JSON.parse(readFileSync(STATUS_FILE, 'utf8')); } catch { return {}; }
}
export function setStatus(path: string, status: string, note?: string, extra: Partial<StatusEntry> = {}) {
  if (!(STATUSES as readonly string[]).includes(status)) throw new Error('unknown status');
  const all = statuses();
  all[path] = { ...all[path], ...extra, status, note: note ?? all[path]?.note, updated: new Date().toISOString().slice(0, 19) };
  mkdirSync(join(APP, 'data'), { recursive: true });
  writeFileSync(STATUS_FILE, JSON.stringify(all, null, 2) + '\n');
}

const structureCache = new Map<string, { mtime: number; has: boolean; stg: string[]; tracks: number }>();
/** Reads a .als (gzip XML): is there a Structure track, which staged items do track names carry, how many tracks. */
export function alsFacts(abs: string) {
  const st = statSync(abs);
  const hit = structureCache.get(abs);
  if (hit && hit.mtime === st.mtimeMs) return hit;
  let has = false, stg: string[] = [], tracks = 0;
  try {
    const xml = gunzipSync(readFileSync(abs)).toString('utf8');
    const names = [...xml.matchAll(/<EffectiveName Value="([^"]*)"/g)].map((m) => m[1]);
    has = names.includes('Structure');
    stg = [...new Set([...xml.matchAll(/stg-\d{4}/g)].map((m) => m[0]))];
    tracks = (xml.match(/<(Midi|Audio)Track /g) ?? []).length;
  } catch { /* unreadable set */ }
  const f = { mtime: st.mtimeMs, has, stg, tracks };
  structureCache.set(abs, f);
  return f;
}

export interface Project {
  path: string; name: string; area: 'Songs' | 'Performance' | 'Lessons' | 'Sampling'; group?: string;
  sets: { name: string; path: string; modified: number; size: number }[];
  modified: number; status: string; note?: string;
}

function setsIn(dir: string): Project['sets'] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.als') && !f.startsWith('.')).map((f) => {
    const s = statSync(join(dir, f));
    return { name: f.replace(/\.als$/, ''), path: relative(SANDBOX, join(dir, f)), modified: s.mtimeMs, size: s.size };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function projects(): Project[] {
  const st = statuses();
  const out: Project[] = [];
  const add = (area: Project['area'], dir: string, group?: string) => {
    const sets = setsIn(dir);
    const p = relative(SANDBOX, dir);
    const fallback = area === 'Lessons' ? 'done' : sets.length ? 'sketch' : 'idea';
    out.push({ path: p, name: dir.split('/').pop()!, area, group, sets, modified: Math.max(0, ...sets.map((s) => s.modified)), status: st[p]?.status ?? fallback, note: st[p]?.note });
  };
  for (const area of ['Songs', 'Performance'] as const) {
    const base = join(SANDBOX, area);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const full = join(base, d);
      if (d.startsWith('.') || !statSync(full).isDirectory()) continue;
      add(area, full);
    }
    // Sets saved straight into the area folder count as their own projects.
    for (const s of setsIn(base)) out.push({ path: s.path, name: s.name, area, sets: [s], modified: s.modified, status: st[s.path]?.status ?? 'sketch', note: st[s.path]?.note });
  }
  const lessons = join(SANDBOX, 'Lessons');
  for (const g of readdirSync(lessons)) {
    if (g.startsWith('_') || g.startsWith('.')) continue;
    const gd = join(lessons, g);
    if (!statSync(gd).isDirectory()) continue;
    for (const d of readdirSync(gd)) {
      const full = join(gd, d);
      if (!d.startsWith('.') && statSync(full).isDirectory()) add('Lessons', full, g);
    }
  }
  const lt = join(SANDBOX, 'Staging', 'Long Takes');
  for (const s of setsIn(lt)) out.push({ path: s.path, name: s.name, area: 'Sampling', sets: [s], modified: s.modified, status: st[s.path]?.status ?? 'sketch', note: st[s.path]?.note });
  // Projects the app made that are still only an idea (no folder yet) stay listed.
  for (const [p, e] of Object.entries(st)) if (!out.some((o) => o.path === p) && e.kind) out.push({ path: p, name: p.split('/').pop()!, area: (e.kind as Project['area']) ?? 'Songs', sets: [], modified: 0, status: e.status, note: e.note });
  return out;
}

export function ideas() {
  const p = join(SANDBOX, 'IDEAS.md');
  const text = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const section = (name: string) => {
    const m = new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(text);
    return m ? m[1].split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2)) : [];
  };
  return { open: section('Open'), done: section('Done') };
}

/** Logs an idea the way the house rules say: dated, at the end of Open. */
export function addIdea(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('empty idea');
  const p = join(SANDBOX, 'IDEAS.md');
  const body = readFileSync(p, 'utf8');
  const date = new Date().toLocaleDateString('en-CA');
  const line = `- ${date}: ${clean}`;
  const i = body.indexOf('\n## Done');
  if (i < 0) throw new Error('IDEAS.md has no Done section');
  const before = body.slice(0, i).replace(/\n+$/, '');
  writeFileSync(p, `${before}\n${line}\n${body.slice(i)}`);
  return line;
}

export function latestSession() {
  const dir = join(SANDBOX, 'Sessions');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ f, m: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
  if (!files.length) return null;
  return { name: files[0].f, modified: files[0].m, text: readFileSync(join(dir, files[0].f), 'utf8'), all: files.map((x) => x.f) };
}

export function templates() {
  const dir = join(SANDBOX, 'Templates');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.als')).map((f) => f.replace(/\.als$/, '')) : [];
}
