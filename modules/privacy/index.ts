// Privacy audits (dev build only): reads the reports Umbra's `audit` writes (UMBRA_CACHE, default ~/.cache/umbra, then
// audits/). Read-only, at request time, and nothing but audits/*.json and audits/*.md: names are checked against one
// pattern and must resolve inside that folder. Umbra already cuts every match to four characters; this module never
// adds anything (no context lines, no other files).
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';

export const NAME_RX = /^audit-[A-Za-z0-9._-]+\.(md|json)$/;
export const auditsDir = (env = process.env, home = homedir()) => join(env.UMBRA_CACHE || join(home, '.cache', 'umbra'), 'audits');

export interface Counts { block: number; warn: number }
export interface AuditFinding { category: string; level: 'block' | 'warn'; rule: string; file: string; line: number; match: string; why: string }
export interface AuditTarget { target: string; block: number; warn: number; counts: Record<string, Counts>; notes: string[]; lists: string[]; seconds?: number; findings: AuditFinding[] }
export interface AuditSummary { name: string; md: string | null; json: string | null; started: string; mtime: number; block: number; warn: number; targets: { target: string; block: number; warn: number }[] }
export interface Overview { dir: string; audits: AuditSummary[]; latest: (AuditSummary & { detail: AuditTarget[] }) | null; command: string | null }

/** `~` for the home folder, so the page never shows (or caches) a full home path. */
export const tilde = (p: string, home = homedir()) => (p === home || p.startsWith(home + sep) ? '~' + p.slice(home.length) : p);

/** Totals from a markdown report (older audits have no .json): its date line and each "### X: N block, M warn". */
export function parseMd(text: string): Pick<AuditSummary, 'started' | 'block' | 'warn' | 'targets'> {
  const started = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC)/m.exec(text)?.[1] ?? '';
  const targets: AuditSummary['targets'] = [];
  for (const line of text.split('\n')) {
    const h = /^## (.+)$/.exec(line);
    if (h) { targets.push({ target: h[1].trim(), block: 0, warn: 0 }); continue; }
    const s = /^### .+: (\d+) block, (\d+) warn/.exec(line);
    if (s && targets.length) { targets[targets.length - 1].block += Number(s[1]); targets[targets.length - 1].warn += Number(s[2]); }
  }
  return { started, targets, block: targets.reduce((a, t) => a + t.block, 0), warn: targets.reduce((a, t) => a + t.warn, 0) };
}

/** A file in the audits folder, by bare name only; null for anything else (other names, links out, missing). */
export function auditFile(name: string, dir = auditsDir()): string | null {
  if (!NAME_RX.test(name) || !existsSync(dir)) return null;
  const p = join(dir, name);
  try {
    if (!lstatSync(p).isFile()) return null;            // no symlinks, no folders
    const real = realpathSync(p), root = realpathSync(dir);
    return real.startsWith(root + sep) ? real : null;
  } catch { return null; }
}

function readJson(p: string): { started?: string; report?: string; targets?: AuditTarget[] } | null {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

export function overview(dir = auditsDir(), home = homedir()): Overview {
  const shown = tilde(dir, home);
  if (!existsSync(dir)) return { dir: shown, audits: [], latest: null, command: null };
  const files = readdirSync(dir).filter((n) => NAME_RX.test(n) && auditFile(n, dir));
  const stems = [...new Set(files.map((n) => n.replace(/\.(md|json)$/, '')))];
  let latest: Overview['latest'] = null;
  const audits: AuditSummary[] = [];
  for (const stem of stems) {
    const md = files.includes(`${stem}.md`) ? `${stem}.md` : null;
    const js = files.includes(`${stem}.json`) ? `${stem}.json` : null;
    const mtime = Math.max(...[md, js].filter(Boolean).map((n) => lstatSync(join(dir, n!)).mtimeMs));
    const data = js ? readJson(join(dir, js)) : null;
    let s: AuditSummary;
    if (data?.targets) {
      const targets = data.targets.map((t) => ({ ...t, target: tilde(t.target, home), lists: (t.lists ?? []).map((l) => tilde(l, home)) }));
      s = { name: stem, md, json: js, started: data.started ?? '', mtime, block: targets.reduce((a, t) => a + t.block, 0), warn: targets.reduce((a, t) => a + t.warn, 0), targets: targets.map(({ target, block, warn }) => ({ target, block, warn })) };
      if (!latest || mtime > latest.mtime) latest = { ...s, detail: targets };
    } else if (md) {
      const m = parseMd(readFileSync(join(dir, md), 'utf8'));
      s = { name: stem, md, json: null, mtime, ...m, targets: m.targets.map((t) => ({ ...t, target: tilde(t.target, home) })) };
    } else continue;
    audits.push(s);
  }
  audits.sort((a, b) => b.mtime - a.mtime);
  // Re-run the latest JSON audit's targets (or the newest audit's): Umbra's own command, with paths under ~.
  const from = latest ?? audits[0];
  const command = from ? `python3 ~/singularity/quasar/umbra/umbra.py audit --json ${from.targets.map((t) => t.target.includes(' ') ? `"${t.target}"` : t.target).join(' ')}` : null;
  return { dir: shown, audits, latest, command };
}
