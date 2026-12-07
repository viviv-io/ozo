// Credits and rights: who made each sound (the project's Staging/credits.py) plus the rights you set by hand.
// Rights: yours, licensed for use (fine inside new music, never shared raw), shareable, unknown.
// Your marks live in the project at Staging/rights.json ({ "<path relative to the project>": status }), written with a lock.

import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { PYTHON, SANDBOX, STAGING } from '../library';

export const RIGHTS = ['yours', 'licensed for use', 'shareable', 'unknown'] as const;
export type Rights = (typeof RIGHTS)[number];
export interface Credit { library: string; maker: string; own: boolean; rights: Rights; file: string; line: string; marked?: boolean }

const FILE = () => join(STAGING, 'rights.json');
const key = (p: string) => (isAbsolute(p) ? relative(SANDBOX, p) : p);
export function marks(): Record<string, Rights> { try { return JSON.parse(readFileSync(FILE(), 'utf8')); } catch { return {}; } }

const cache = new Map<string, { at: number; c: Credit }>();
/** Credits for files (absolute or project-relative). One credits.py call for all that aren't cached. */
export function credit(paths: string[]): Record<string, Credit> {
  const now = Date.now(), need = paths.filter((p) => !(cache.get(p)?.at! > now - 120_000));
  if (need.length) {
    const r = Bun.spawnSync([PYTHON, 'credits.py', ...need.map((p) => (isAbsolute(p) ? p : join(SANDBOX, p))), '--json'], { cwd: STAGING });
    let list: Credit[] = [];
    try { list = JSON.parse(r.stdout.toString()); } catch { list = []; }
    need.forEach((p, i) => cache.set(p, { at: now, c: list[i] ?? { library: 'unknown: check', maker: '', own: false, rights: 'unknown', file: '', line: 'unknown' } }));
  }
  const m = marks(), out: Record<string, Credit> = {};
  for (const p of paths) {
    const c = { ...cache.get(p)!.c }, mk = m[key(p)];
    if (mk) { c.rights = mk; c.marked = true; c.line = c.line.replace(/\[[^\]]*\]/, `[${mk}]`); }
    out[p] = c;
  }
  return out;
}

/** Sets (or clears, with 'unknown') your rights mark on one file. Logged by keeping the file small and readable. */
export function mark(path: string, rights: Rights) {
  if (!RIGHTS.includes(rights)) throw new Error('rights must be one of ' + RIGHTS.join(', '));
  const lock = FILE() + '.lock';
  for (let i = 0; ; i++) {
    try { closeSync(openSync(lock, 'wx')); break; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 30_000) { unlinkSync(lock); continue; } } catch { /* */ }
      if (i > 200) throw new Error('rights.json is locked'); Bun.sleepSync(25);
    }
  }
  try {
    const m = marks(); const k = key(path);
    if (rights === 'unknown') delete m[k]; else m[k] = rights;
    const tmp = FILE() + '.tmp'; writeFileSync(tmp, JSON.stringify(m, null, 1) + '\n'); renameSync(tmp, FILE());
    cache.delete(path);
    return { ok: true, path: k, rights };
  } finally { try { unlinkSync(lock); } catch { /* */ } }
}
export const hasCredits = () => existsSync(join(STAGING, 'credits.py'));
