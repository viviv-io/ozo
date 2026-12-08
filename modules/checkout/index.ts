// Which checkout this server runs from: its branch and commit, and how far it is behind its branch on GitHub.
// The apps' stamp (starfield's rail, ozo's corner) reads it: GET /api/checkout?commit=<the app's own build commit>.
// origin/<branch> is only as fresh as the last fetch: devhot's follow fetches every minute on the stable (main) and
// dev checkouts. Read-only; it runs git and changes nothing.
import { join } from 'node:path';

export const ROOT = join(import.meta.dir, '../..');
const HASH = /^[0-9a-f]{7,40}$/;
export type Git = (args: string[]) => string | null;
export const git: Git = (args) => {
  const r = Bun.spawnSync(['git', ...args], { cwd: ROOT, stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
};

export interface Checkout {
  branch: string | null; head: string | null; originHead: string | null;
  /** Commits on origin/<branch> the checkout does not have yet (null when there is no origin branch). */
  behind: number | null;
  /** Local changes in tracked files. */
  dirty: boolean;
  /** The app's own build commit, if it sent one: how far it is behind origin/<branch> (null when unknown here). */
  app: { commit: string; behind: number | null } | null;
}

export function checkout(appCommit: string | null = null, g: Git = git): Checkout {
  const branch = g(['branch', '--show-current']) || null;
  const head = g(['rev-parse', '--short=9', 'HEAD']);
  const up = branch ? `origin/${branch}` : null;
  const originHead = up ? g(['rev-parse', '--short=9', up]) : null;
  const count = (from: string) => { const n = Number(g(['rev-list', '--count', `${from}..${up}`])); return Number.isFinite(n) ? n : null; };
  const behind = up && originHead ? count('HEAD') : null;
  const dirty = (g(['status', '--porcelain', '--untracked-files=no']) ?? '') !== '';
  let app: Checkout['app'] = null;
  if (appCommit && HASH.test(appCommit)) app = { commit: appCommit.slice(0, 9), behind: up && originHead && g(['cat-file', '-e', `${appCommit}^{commit}`]) !== null ? count(appCommit) : null };
  return { branch, head, originHead, behind, dirty, app };
}

const cache = new Map<string, { at: number; v: Checkout }>();
/** Cached 10 s per app commit, so polling apps never pile up git processes. */
export function cachedCheckout(appCommit: string | null, now = Date.now()): Checkout {
  const k = appCommit ?? '', hit = cache.get(k);
  if (hit && now - hit.at < 10_000) return hit.v;
  const v = checkout(appCommit);
  cache.set(k, { at: now, v });
  return v;
}
