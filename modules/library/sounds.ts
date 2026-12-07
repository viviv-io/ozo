// One data model for every sound the project knows. Each source (a project catalog from the project's plugin, or a
// folder you add) becomes the same Sound row, so every library view works on any of them. Item ids are the tag
// overlay's item keys (the plugin sets them), so tag edits line up.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { AUDIO_EXT, SANDBOX, listDir, readCatalog, rel } from './index';
import { settings } from '../settings';
import { plugin } from '../plugin';
import { apply, load } from '../tags';

export interface Sound {
  id: string;
  /** Project-relative path (audio at /api/audio?p=), or root:<id>/<path> for a folder you added. */
  path: string;
  name: string;
  /** Which pool it belongs to: pool, staging, review, library picks, packs, batch picks, long form, folder. */
  pool: string;
  /** Pack, library, song or folder it came from. */
  source: string;
  kind: string;
  bpm: number | null;
  key: string;
  seconds: number | null;
  tags: string[];
  status: string;
  added: string;
  note: string;
}

const num = (s?: string) => { const n = parseFloat(String(s ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
const tags = (s?: string) => String(s ?? '').split(/[;,|]/).map((t) => t.trim()).filter(Boolean);
const stem = (p: string) => basename(p, extname(p));

const helpers = { readCatalog, listDir, rel };
/** The project's own sources come from its plugin (modules/plugin). */
const projectSources = () => plugin.sources ?? [];

/** A capture's sidecar (<stem>.json with kind "capture", written by Keep): its tags, key, tempo and length. */
function captureSidecar(file: string): { tags: string[]; key?: string; tempo?: number; seconds?: number; note: string } | null {
  const side = file.slice(0, -extname(file).length) + '.json';
  if (!existsSync(side)) return null;
  try {
    const j = JSON.parse(readFileSync(side, 'utf8')) as Record<string, unknown>;
    if (j.kind !== 'capture') return null;
    const src = (j.source ?? {}) as { name?: string };
    return {
      tags: Array.isArray(j.tags) ? j.tags.filter((t): t is string => typeof t === 'string') : ['capture'],
      key: typeof j.key === 'string' ? j.key : undefined,
      tempo: typeof j.tempo === 'number' ? j.tempo : undefined,
      seconds: typeof j.seconds === 'number' ? j.seconds : undefined,
      note: `Captured from ${src.name ?? 'a tool'}${typeof j.preset === 'string' && j.preset ? `, ${j.preset}` : ''}`,
    };
  } catch { return null; }
}

/** Any folder you add in settings: its audio files, listed shallowly-deep (4 levels), measured later by the catalog scripts. */
export function folderSounds(rootId: string): Sound[] {
  const root = settings().roots.find((r) => r.id === rootId);
  if (!root || !existsSync(root.path)) return [];
  const out: Sound[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth < 0 || out.length > 5000) return;
    for (const d of listDir(dir)) {
      const full = join(dir, d.name);
      if (d.dir) walk(full, depth - 1);
      else if (AUDIO_EXT.has(extname(d.name).toLowerCase())) {
        const r = full.slice(root.path.length + 1);
        const cap = captureSidecar(full);
        out.push({ id: `root:${root.id}/${r}`, path: `root:${root.id}/${r}`, name: stem(d.name), pool: 'folder', source: r.split('/')[0], kind: cap ? 'capture' : '', bpm: cap?.tempo ?? num(/(\d{2,3})\s?bpm/i.exec(d.name)?.[1]), key: cap?.key ?? /\b([A-G][#b]?m?)\b/.exec(d.name)?.[1] ?? '', seconds: cap?.seconds ?? null, tags: cap?.tags ?? [], status: '', added: new Date(d.mtime).toISOString().slice(0, 10), note: cap?.note ?? '' });
      }
    }
  };
  walk(root.path, 4);
  return out;
}

const cache = new Map<string, { at: number; rows: Sound[] }>();
export function sounds(sources: string[]): Sound[] {
  const out: Sound[] = [];
  for (const s of sources) {
    const c = cache.get(s);
    if (c && Date.now() - c.at < 20_000) { out.push(...c.rows); continue; }
    const a = projectSources().find((x) => x.id === s);
    const rows = a ? (SANDBOX ? (a.read(helpers) as Sound[]) : []) : s.startsWith('root:') ? folderSounds(s.slice(5)) : [];
    cache.set(s, { at: Date.now(), rows }); out.push(...rows);
  }
  // Tags as the overlay says (bans, merges, your removals and additions), keyed as Staging/tags.md says.
  const d = load();
  return out.map((x) => ({ ...x, tags: apply(x.id, x.tags.map((t) => [t, 'catalog'] as [string, 'catalog']), d).map(([t]) => t) }));
}
export const sources = () => [
  ...projectSources().map(({ id, label }) => ({ id, label })),
  ...settings().roots.filter((r) => r.id !== 'project').map((r) => ({ id: `root:${r.id}`, label: r.label })),
];
