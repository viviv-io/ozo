// Songs: the song folders, their provenance.json and stems, and runs of the songflow CLI (Tools/songflow, owned by its own agent).
// ozo only reads song folders and starts songflow; songflow writes.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIO_EXT, SANDBOX } from '../library';

export const SONGFLOW = () => join(SANDBOX, 'Tools', 'songflow', 'songflow.py');
export const hasSongflow = () => existsSync(SONGFLOW());

function walk(d: string, depth: number, out: string[]) {
  if (depth < 0 || !existsSync(d)) return;
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'Backup' || e.name === 'Samples') continue;
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, depth - 1, out); else out.push(p);
  }
}

interface Flag { section: string; kind: string; bars: string; detail: string; suggest: string }
/** songflow's critique.json → marks for the timeline: each flag's bar range ("6 bars (2-32)", 1-based) as start and length. */
function shapeCritique(c: { key?: string; summary?: Record<string, unknown>; flags?: Flag[]; layers_per_bar?: number[] }) {
  const span = (f: Flag) => { const m = /\((\d+)-(\d+)\)/.exec(f.bars); return m ? { bar: Number(m[1]) - 1, len: Number(m[2]) - Number(m[1]) + 1 } : null; };
  const marks = (test: (f: Flag) => boolean) => (c.flags ?? []).filter(test).map((f) => ({ ...span(f), why: `${f.detail}. ${f.suggest}` })).filter((x) => x.bar != null);
  return {
    scale: c.key, summary: c.summary, flags: c.flags ?? [], layers: c.layers_per_bar ?? [],
    crowded: marks((f) => /crowd|over limit|too many/i.test(f.kind)),
    out_of_key: marks((f) => /out of key/i.test(f.kind)),
  };
}

export function songs() {
  const root = join(SANDBOX, 'Songs');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_')).map((d) => {
    const dir = join(root, d.name), files: string[] = []; walk(dir, 1, files);
    const prov = existsSync(join(dir, 'provenance.json')) ? join(dir, 'provenance.json') : undefined;
    const spec = existsSync(join(dir, 'spec.json')) ? join(dir, 'spec.json') : null;
    let specData: { sections?: { name: string; bars: number; start: number }[]; tracks?: { id: string; label: string; role: string; pinned?: boolean; sound?: { path: string; credit?: string } }[]; history?: { at: string; what: string }[]; bpm?: number; key?: string; scale?: string } = {};
    try { if (spec) specData = JSON.parse(readFileSync(spec, 'utf8')); } catch { /* */ }
    let critique: unknown = null; try { const c = join(dir, 'critique.json'); if (existsSync(c)) critique = shapeCritique(JSON.parse(readFileSync(c, 'utf8'))); } catch { /* */ }
    const vdir = join(dir, 'versions');
    const versions = existsSync(vdir) ? readdirSync(vdir).filter((f) => f.endsWith('.json')).sort() : [];
    const rdir = join(dir, 'remixes');
    const remixes = existsSync(rdir) ? readdirSync(rdir).filter((f) => !f.startsWith('.')).sort() : [];
    let provenance: unknown = null; try { if (prov) provenance = JSON.parse(readFileSync(prov, 'utf8')); } catch { /* bad json */ }
    const rel = (f: string) => f.slice(SANDBOX.length + 1);
    return {
      name: d.name, path: rel(dir), modified: statSync(dir).mtimeMs,
      sets: files.filter((f) => f.endsWith('.als')).map(rel),
      // stems/tracks/ (songflow) first, else stems/ or Stems/ (older songs)
      stems: (() => {
        const audio = (d: string) => (existsSync(d) ? readdirSync(d).filter((f) => AUDIO_EXT.has(f.slice(f.lastIndexOf('.')).toLowerCase())).sort().map((f) => rel(join(d, f))) : []);
        for (const d of ['stems/tracks', 'stems', 'Stems']) { const a = audio(join(dir, d)); if (a.length) return a; }
        return [];
      })(),
      previews: files.filter((f) => !/\/stems?\//i.test(f) && AUDIO_EXT.has(f.slice(f.lastIndexOf('.')).toLowerCase())).map(rel),
      spec: spec ? rel(spec) : null, provenance,
      sections: specData.sections ?? [], tracks: (specData.tracks ?? []).map((t) => ({ id: t.id, label: t.label, role: t.role, pinned: Boolean(t.pinned), sound: t.sound?.path ?? null, credit: t.sound?.credit ?? '' })),
      history: (specData.history ?? []).slice(-12), bpm: specData.bpm, key: specData.key, scale: specData.scale, critique, versions, remixes,
    };
  });
}
