// Progress: what is in progress right now, at a glance. Dev build only (the server registers it with --dev).
// Agents at work (from Claude Code's transcripts: metadata and token counts only), the latest merges on main, the
// checklist, the engines, the latest songs and what waits on you. Every location is the project's or derived at run time.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { settings } from '../settings';
import { collect, foldersFor } from './usage';

/** Where the project keeps each record (relative to the project); settings `progress` may override any of them. */
export const DEFAULTS = { checklist: 'Docs/ozo-checklist.md', engines: 'Docs/engines.json', songs: 'Songs', sessions: 'Sessions' };
/** A transcript written in the last few minutes, and not marked finished, is running. */
export const RUNNING_SECONDS = 300;

const txt = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const ls = (d: string) => { try { return readdirSync(d); } catch { return []; } };
const mtime = (p: string) => { try { return statSync(p).mtimeMs / 1000; } catch { return 0; } };

export interface Section { name: string; done: number; building: number; total: number; open: { state: 'building' | 'todo'; text: string }[] }
/** The checklist's `## sections` with `- [x]` done, `- [~]` building and `- [ ]` not started. */
export function parseChecklist(md: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const ln of md.split('\n')) {
    if (ln.startsWith('## ')) { cur = { name: ln.slice(3).trim(), done: 0, building: 0, total: 0, open: [] }; out.push(cur); continue; }
    const m = /^- \[( |x|~)\] (.*)$/.exec(ln);
    if (!m || !cur) continue;
    cur.total++;
    if (m[1] === 'x') cur.done++;
    else { if (m[1] === '~') cur.building++; cur.open.push({ state: m[1] === '~' ? 'building' : 'todo', text: m[2].replace(/`/g, '') }); }
  }
  return out.filter((s) => s.total);
}

/** The bullets under a summary's "Open" (or "Open requests", "Waiting on you") heading. */
export function openItems(md: string): string[] {
  const lines = md.split('\n');
  const i = lines.findIndex((l) => /^#{2,3}\s+(open( requests| questions)?|waiting on you|for you)\b/i.test(l.trim()));
  if (i < 0) return [];
  const out: string[] = [];
  for (const l of lines.slice(i + 1)) {
    if (/^#{1,3}\s/.test(l)) break;
    const m = /^\s*[-*]\s+(.*)$/.exec(l);
    if (m) out.push(m[1].replace(/\*\*/g, '').trim());
  }
  return out;
}

/** Merge subjects from `git log --merges --first-parent`, made short: "Merge feature/x: what" → slug and what. */
export function parseMerges(log: string) {
  return log.split('\n').filter(Boolean).map((l) => {
    const [h, t, s] = l.split('\x1f');
    const m = /^Merge (?:branch '|feature\/)?([^':]+)'?(?:: (.*))?$/.exec(s ?? '');
    return { h, at: Number(t), slug: m ? m[1].replace(/^feature\//, '') : '', subject: m?.[2] ?? s ?? '' };
  });
}

function merges(project: string, n = 15) {
  const r = Bun.spawnSync(['git', 'log', 'main', '--merges', '--first-parent', `-n${n}`, '--format=%h%x1f%ct%x1f%s'], { cwd: project });
  return r.exitCode === 0 ? parseMerges(r.stdout.toString()) : [];
}

function engines(path: string) {
  let j: { engines?: { id: string; name: string; what?: string; status?: string; owner?: string }[] } = {};
  try { j = JSON.parse(txt(path)); } catch { return []; }
  const order: Record<string, number> = { building: 0, planned: 1, ready: 2, external: 3 };
  return (j.engines ?? []).map((e) => ({ id: e.id, name: e.name, what: e.what ?? '', status: e.status ?? 'planned', owner: e.owner ?? '' }))
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
}

function songs(project: string, dir: string, limit = 6) {
  const pick = <T,>(o: Record<string, unknown>, k: string) => o[k] as T | undefined;
  return ls(dir).map((n) => join(dir, n)).filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } })
    .sort((a, b) => mtime(b) - mtime(a)).slice(0, limit).map((d) => {
      const files = ls(d);
      const preview = files.filter((f) => /preview/i.test(f) && f.endsWith('.wav')).sort((a, b) => a.length - b.length)[0];
      let spec: Record<string, unknown> = {}, prov: Record<string, unknown> | null = null;
      try { spec = JSON.parse(txt(join(d, 'spec.json'))); } catch { /* none */ }
      try { prov = JSON.parse(txt(join(d, 'provenance.json'))); } catch { /* none */ }
      const samples = (prov && (pick<unknown[]>(prov, 'samples') ?? pick<unknown[]>(prov, 'sources'))) || [];
      return {
        name: d.split('/').pop()!, modified: mtime(d),
        key: pick<string>(spec, 'key') ?? '', bpm: pick<number>(spec, 'bpm') ?? null, feel: pick<string>(spec, 'feel') ?? '',
        preview: preview ? relative(project, join(d, preview)) : null,
        provenance: prov ? {
          models: (pick<{ model?: string }[]>(prov, 'ai_models') ?? []).map((m) => String(m.model ?? '').trim()).filter(Boolean),
          scripts: (pick<unknown[]>(prov, 'scripts') ?? []).length, samples: samples.length,
          yours: samples.filter((x) => (x as { own?: boolean }).own).length,
        } : null,
        notes: files.includes('PROVENANCE.md'),
      };
    });
}

function waiting(dir: string) {
  const latest = ls(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort((a, b) => mtime(join(dir, b)) - mtime(join(dir, a)))[0];
  return latest ? { from: latest.replace(/\.md$/, ''), items: openItems(txt(join(dir, latest))) } : null;
}

function agents(project: string) {
  const s = settings() as { transcripts?: string[] };
  const folders = s.transcripts?.length ? s.transcripts : foldersFor(project);
  const now = Date.now() / 1000;
  const { rows, totalUnits } = collect(folders);
  const running = rows.filter((r) => !r.finished && now - r.mtime < RUNNING_SECONDS).sort((a, b) => b.mtime - a.mtime);
  const recent = rows.filter((r) => !running.includes(r) && now - r.mtime < 3600).sort((a, b) => b.mtime - a.mtime).slice(0, 8);
  return { folders: folders.length, totalUnits, running, recent, sessions: rows.filter((r) => r.kind === 'session').length, subagents: rows.filter((r) => r.kind === 'subagent').length };
}

let cache: { at: number; data: unknown } | null = null;
/** Everything the Progress page shows, cached for ten seconds. */
export function progress(project: string, ttl = 10_000) {
  if (cache && Date.now() - cache.at < ttl) return cache.data;
  const cfg = { ...DEFAULTS, ...((settings() as { progress?: Partial<typeof DEFAULTS> }).progress ?? {}) };
  const at = (rel: string) => join(project, rel);
  const data = {
    made: Date.now() / 1000,
    agents: agents(project),
    merges: merges(project),
    checklist: existsSync(at(cfg.checklist)) ? { file: cfg.checklist, sections: parseChecklist(txt(at(cfg.checklist))) } : null,
    engines: engines(at(cfg.engines)),
    songs: songs(project, at(cfg.songs)),
    waiting: waiting(at(cfg.sessions)),
  };
  cache = { at: Date.now(), data };
  return data;
}
