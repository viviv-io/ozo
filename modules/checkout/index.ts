// Which checkout this server runs from: its branch and commit, and how far it is behind its branch on GitHub.
// The apps' stamp (starfield's rail, ozo's corner) reads it: GET /api/checkout?commit=<the app's own build commit>
// &path=<the app's folder>[&repo=starfield]. path: only commits touching that folder count as behind (a page-only
// commit does not make the app stale). repo=starfield: the starfield checkout beside this one (../starfield), so the
// stable server answers for the stable starfield and the dev server for the dev one.
// origin/<branch> is only as fresh as the last fetch: devhot's follow fetches every minute on the stable (main) and
// dev checkouts. Read-only; it runs git and changes nothing.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dir, '../..');
const HASH = /^[0-9a-f]{7,40}$/, PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_.-]+)*$/;
/** Other checkouts the server may answer for, beside its own. */
export const SIBLINGS: Record<string, string> = { starfield: join(ROOT, '..', 'starfield') };
export type Git = (args: string[]) => string | null;
export const gitIn = (cwd: string): Git => (args) => {
  const r = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
};
export const git: Git = gitIn(ROOT);

export interface Checkout {
  branch: string | null; head: string | null; originHead: string | null;
  /** Commits on origin/<branch> the checkout does not have yet (null when there is no origin branch). */
  behind: number | null;
  /** Local changes in tracked files. */
  dirty: boolean;
  /** The app's own build commit, if it sent one: how far it is behind origin/<branch> (null when unknown here). */
  app: { commit: string; behind: number | null } | null;
}

export function checkout(appCommit: string | null = null, g: Git = git, path: string | null = null): Checkout {
  const only = path && PATH.test(path) && !path.split('/').includes('..') ? ['--', path] : [];
  const branch = g(['branch', '--show-current']) || null;
  const head = g(['rev-parse', '--short=9', 'HEAD']);
  const up = branch ? `origin/${branch}` : null;
  const originHead = up ? g(['rev-parse', '--short=9', up]) : null;
  const count = (from: string, rest: string[] = []) => { const v = g(['rev-list', '--count', `${from}..${up}`, ...rest]); const n = Number(v); return v !== null && Number.isFinite(n) ? n : null; };
  const behind = up && originHead ? count('HEAD') : null;
  const dirty = (g(['status', '--porcelain', '--untracked-files=no']) ?? '') !== '';
  let app: Checkout['app'] = null;
  if (appCommit && HASH.test(appCommit)) app = { commit: appCommit.slice(0, 9), behind: up && originHead && g(['cat-file', '-e', `${appCommit}^{commit}`]) !== null ? count(appCommit, only) : null };
  return { branch, head, originHead, behind, dirty, app };
}

const cache = new Map<string, { at: number; v: Checkout }>();
/** Cached 10 s per question, so polling apps never pile up git processes. null: no such sibling checkout. */
export function cachedCheckout(appCommit: string | null, path: string | null = null, repo: string | null = null, now = Date.now()): Checkout | null {
  const dir = repo ? SIBLINGS[repo] : ROOT;
  if (!dir || !existsSync(join(dir, '.git'))) return null;
  const k = `${repo ?? ''}|${appCommit ?? ''}|${path ?? ''}`, hit = cache.get(k);
  if (hit && now - hit.at < 10_000) return hit.v;
  const v = checkout(appCommit, gitIn(dir), path);
  cache.set(k, { at: now, v });
  return v;
}
