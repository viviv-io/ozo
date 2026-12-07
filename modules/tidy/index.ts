// Tidy: a report of clutter. It never moves or deletes anything. The only actions it offers are the house's own
// (stage.py reject moves a staged item to Staging/Rejected) and the optional file index's (each one confirmed on the page).

import { closeSync, existsSync, lstatSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, extname } from 'node:path';
import { homedir } from 'node:os';
import { settings } from '../settings';
import { AUDIO_EXT, SANDBOX, audioInfo, readCatalog } from '../library';
import { alsFacts, projects, statuses } from '../projects';

interface FileRec { path: string; size: number; blocks: number; ino: string; nlink: number; mtime: number; symlink: boolean }

function walk(dir: string, out: FileRec[], depth = 0) {
  if (depth > 12 || !existsSync(dir)) return;
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (n.startsWith('.') || n === 'node_modules' || n === 'target' || n === '__pycache__') continue;
    const p = join(dir, n);
    let s;
    try { s = lstatSync(p); } catch { continue; }
    if (s.isSymbolicLink()) { out.push({ path: p, size: 0, blocks: 0, ino: '', nlink: 1, mtime: s.mtimeMs, symlink: true }); continue; }
    if (s.isDirectory()) { walk(p, out, depth + 1); continue; }
    out.push({ path: p, size: s.size, blocks: s.blocks * 512, ino: `${s.dev}:${s.ino}`, nlink: s.nlink, mtime: s.mtimeMs, symlink: false });
  }
}

function fingerprint(path: string, size: number): string {
  const h = createHash('sha1'); const b = Buffer.alloc(16384);
  const fd = openSync(path, 'r');
  try { for (const at of [Math.floor(size * 0.25), Math.floor(size * 0.5), Math.max(0, size - 16384)]) { const n = readSync(fd, b, 0, b.length, at); h.update(b.subarray(0, n)); } } finally { closeSync(fd); }
  return h.digest('hex');
}

async function df(path: string) {
  if (!existsSync(path)) return null;
  const out = await new Response(Bun.spawn(['df', '-k', path], { stdout: 'pipe' }).stdout).text();
  const cols = out.trim().split('\n').pop()!.split(/\s+/);
  const total = Number(cols[1]) * 1024, used = Number(cols[2]) * 1024, free = Number(cols[3]) * 1024;
  return { path, total, used, free, pct: used / total };
}

async function gitDirty(): Promise<Set<string>> {
  const p = Bun.spawn(['git', 'status', '--porcelain', '-z', '--untracked-files=no'], { cwd: SANDBOX, stdout: 'pipe', stderr: 'ignore' });
  const out = await new Response(p.stdout).text();
  return new Set(out.split('\0').filter(Boolean).map((l) => l.slice(3)));
}

const FOLDERS = ['Staging', 'Pool', 'pool-to-try', 'Songs', 'Performance', 'Lessons', 'Patches', 'Racks', 'Templates', 'Research'];
let cache: { at: number; days: number; data: unknown } | null = null;

export async function report(days = 7, fresh = false) {
  if (!fresh && cache && cache.days === days && Date.now() - cache.at < 60_000) return cache.data;
  const t0 = Date.now();
  const now = Date.now(), dayMs = 86_400_000;

  // ---- disk: real bytes per folder (hard links counted once), and the disks themselves
  const seen = new Set<string>();
  const folders = FOLDERS.map((f) => {
    const files: FileRec[] = [];
    walk(join(SANDBOX, f), files);
    let apparent = 0, real = 0, linked = 0, links = 0, symlinks = 0, audio = 0;
    for (const r of files) {
      if (r.symlink) { symlinks++; continue; }
      apparent += r.size;
      if (AUDIO_EXT.has(extname(r.path).toLowerCase())) audio++;
      if (r.nlink > 1) { linked += r.size; links++; }
      if (!seen.has(r.ino)) { seen.add(r.ino); real += r.blocks; }
    }
    return { folder: f, files: files.length, audio, apparent, real, linked, links, symlinks, all: files };
  });
  const disks = (await Promise.all(settings().disks.map(df))).filter(Boolean);

  // ---- duplicates: same size, different file (not a hard link), same length in seconds
  const bySize = new Map<number, FileRec[]>();
  for (const f of folders) for (const r of f.all) {
    if (r.symlink || r.size < 4096 || !AUDIO_EXT.has(extname(r.path).toLowerCase())) continue;
    const list = bySize.get(r.size) ?? []; list.push(r); bySize.set(r.size, list);
  }
  const dupes: { size: number; seconds: number | null; wasted: number; files: string[] }[] = [];
  for (const [size, list] of bySize) {
    const inodes = new Map<string, FileRec>();
    for (const r of list) if (!inodes.has(r.ino)) inodes.set(r.ino, r);
    if (inodes.size < 2) continue;
    const uniq = [...inodes.values()];
    const secs = uniq.map((r) => audioInfo(r.path)?.seconds ?? null);
    const same = secs.every((s) => s === null || secs[0] === null || Math.abs(s - secs[0]!) < 0.01);
    if (!same) continue;
    // Same size and length is common for loops at one tempo, so compare the audio itself: bytes at three places.
    const groups = new Map<string, FileRec[]>();
    for (const r of uniq) { const k = fingerprint(r.path, r.size); const g = groups.get(k) ?? []; g.push(r); groups.set(k, g); }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      dupes.push({ size, seconds: secs[0] ? Math.round(secs[0] * 100) / 100 : null, wasted: size * (g.length - 1), files: g.map((r) => relative(SANDBOX, r.path)) });
    }
  }
  dupes.sort((a, b) => b.wasted - a.wasted);

  // ---- catalogs: orphans both ways, stale waiting items, flagged takes
  const staging = readCatalog('staging'), pool = readCatalog('pool'), longform = readCatalog('longform');
  const missingRows = [
    ...staging.rows.filter((r) => r.status === 'waiting' && r.file && !existsSync(join(SANDBOX, 'Staging', r.file))).map((r) => ({ catalog: 'Staging', id: r.id, file: `Staging/${r.file}`, status: r.status })),
    ...pool.rows.filter((r) => r.file && !existsSync(join(SANDBOX, 'Pool', r.file))).map((r) => ({ catalog: 'Pool', id: r.id, file: `Pool/${r.file}`, status: 'approved' })),
  ];
  const known = new Set([...staging.rows.map((r) => `Staging/${r.file}`), ...pool.rows.map((r) => `Pool/${r.file}`)]);
  const noRow: string[] = [];
  for (const f of folders) {
    if (f.folder !== 'Staging' && f.folder !== 'Pool') continue;
    for (const r of f.all) {
      const rp = relative(SANDBOX, r.path);
      const watched = f.folder === 'Pool' ? !rp.endsWith('.py') && !rp.endsWith('.csv') && !rp.endsWith('.md') : /^Staging\/(Sounds|Patches)\//.test(rp);
      if (watched && !r.symlink && (AUDIO_EXT.has(extname(rp).toLowerCase()) || rp.endsWith('.adg')) && !known.has(rp)) noRow.push(rp);
    }
  }
  const stale = staging.rows.filter((r) => r.status === 'waiting' && r.added && now - Date.parse(r.added) > days * dayMs)
    .map((r) => ({ id: r.id, name: r.name, kind: r.kind, added: r.added, days: Math.floor((now - Date.parse(r.added)) / dayMs) }));
  const waitingByAge = staging.rows.filter((r) => r.status === 'waiting').reduce<Record<string, number>>((m, r) => { m[r.added || '?'] = (m[r.added || '?'] ?? 0) + 1; return m; }, {});
  const flagged = [
    ...longform.rows.filter((r) => r.flag).map((r) => ({ source: 'Long form', ref: r.file, flag: r.flag, detail: `${r.length_s}s, peak ${r.peak_db} dB` })),
    ...staging.rows.filter((r) => r.status === 'waiting' && /silent|harsh|clip/i.test(`${r.tags} ${r.note}`)).map((r) => ({ source: 'Staging', ref: r.id, flag: /silent/i.test(r.tags + r.note) ? 'silent' : 'harsh', detail: r.name })),
  ];

  // ---- review queue age
  const review = folders.find((f) => f.folder === 'Staging')!.all.filter((r) => r.path.includes('/Glitch Review/') && !r.path.includes('/_') && extname(r.path) === '.wav');
  const reviewOld = review.filter((r) => now - r.mtime > days * dayMs).length;

  // ---- Live projects outside the sandbox (read-only): Recorded and Freeze files, last touched
  const liveProjects: { path: string; sets: number; lastTouched: number; recorded: number; freeze: number; size: number }[] = [];
  const dirs: string[] = [];
  for (const ableton of settings().liveProjects.filter((d) => existsSync(d))) {
    for (const d of readdirSync(ableton)) {
      const p = join(ableton, d);
      try { if (!statSync(p).isDirectory() || d === 'User Library' || d.startsWith('.')) continue; } catch { continue; }
      if (d.endsWith(' Project')) dirs.push(p);
      else for (const e of readdirSync(p)) if (e.endsWith(' Project')) dirs.push(join(p, e));
    }
  }
  {
    for (const p of dirs) {
      const files: FileRec[] = []; walk(p, files);
      const sets = files.filter((r) => r.path.endsWith('.als') && !r.path.includes('/Backup/'));
      liveProjects.push({
        path: p.replace(homedir(), '~'), sets: sets.length, lastTouched: Math.max(0, ...sets.map((r) => r.mtime)),
        recorded: files.filter((r) => r.path.includes('/Samples/Recorded/')).reduce((a, r) => a + r.size, 0),
        freeze: files.filter((r) => /\/Samples\/Processed\/Freeze\//.test(r.path) || /Freeze/.test(r.path)).reduce((a, r) => a + r.size, 0),
        size: files.reduce((a, r) => a + r.blocks, 0),
      });
    }
    liveProjects.sort((a, b) => a.lastTouched - b.lastTouched);
  }

  // ---- per project checklist (sandbox projects)
  const dirty = await gitDirty();
  const st = statuses();
  const checklists = projects().filter((p) => p.area !== 'Lessons').map((p) => {
    const main = p.sets[p.sets.length - 1];
    const facts = main ? alsFacts(join(SANDBOX, main.path)) : null;
    const base = join(SANDBOX, p.path);
    const files: FileRec[] = []; if (existsSync(base) && statSync(base).isDirectory()) walk(base, files);
    const backup = files.filter((r) => r.path.includes('/Backup/')).reduce((a, r) => a + r.size, 0);
    const recorded = files.filter((r) => r.path.includes('/Samples/Recorded/') || r.path.includes('/Freeze')).reduce((a, r) => a + r.size, 0);
    const staged = facts?.stg ?? [];
    const waiting = staged.filter((id) => staging.rows.find((r) => r.id === id)?.status === 'waiting');
    const uncommitted = [...dirty].filter((d) => d.startsWith(p.path)).length;
    const idle = p.modified ? Math.floor((now - p.modified) / dayMs) : null;
    const items = [
      { key: 'structure', ok: Boolean(facts?.has), text: facts?.has ? 'Structure track at the top' : 'No Structure track yet (structure.py adds it)' },
      { key: 'status', ok: Boolean(st[p.path]), text: st[p.path] ? `Status: ${st[p.path].status}` : 'No status set yet' },
      { key: 'staged', ok: waiting.length === 0, text: waiting.length ? `Uses ${waiting.length} staged item${waiting.length > 1 ? 's' : ''} still waiting (${waiting.slice(0, 4).join(', ')}${waiting.length > 4 ? '…' : ''})` : 'Every staged sound it uses is decided' },
      { key: 'git', ok: uncommitted === 0, text: uncommitted ? `${uncommitted} change${uncommitted > 1 ? 's' : ''} not committed` : 'Committed' },
      { key: 'backup', ok: backup < 50e6, text: backup ? `Live backups: ${(backup / 1e6).toFixed(1)} MB (kept out of Git)` : 'No Live backups' },
      { key: 'recorded', ok: recorded < 500e6, text: recorded ? `Recorded and Freeze files: ${(recorded / 1e6).toFixed(0)} MB` : 'No recorded or frozen audio' },
      { key: 'idle', ok: idle === null || idle < 21, text: idle === null ? 'No set yet' : idle < 1 ? 'Touched today' : `Last touched ${idle} day${idle > 1 ? 's' : ''} ago` },
    ];
    return { path: p.path, name: p.name, area: p.area, status: p.status, items, score: items.filter((i) => i.ok).length };
  });

  const data = {
    at: now, days, ms: Date.now() - t0,
    disks, folders: folders.map(({ all, ...f }) => f),
    dupes: dupes.slice(0, 80), dupeCount: dupes.length, dupeWasted: dupes.reduce((a, d) => a + d.wasted, 0),
    missingRows, noRow: noRow.slice(0, 200), noRowCount: noRow.length,
    stale, waitingByAge, flagged, review: { waiting: review.length, older: reviewOld },
    liveProjects, checklists,
  };
  cache = { at: now, days, data };
  return data;
}
