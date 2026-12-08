// Approve And Go Live: the Sites page's button for a waiting build (dev build only, see routes.ts).
// The press is the owner's yes to exactly one build, so the server runs exactly
//   deploy approve <site> <commit> --dist <hash12> --by "the owner (Sites page)"
// for a row that is waiting right now, and nothing else: no other build, never a shell, never from a link or a voice
// path. What it refuses, before the deploy tool is even asked (the tool refuses again on its own):
//   - a request that is not a same-origin browser request (Origin and Sec-Fetch-Site must say so);
//   - a missing, used, or expired nonce (one per page load, single use; the page asks for it with a same-origin GET);
//   - a site, commit or dist that is not in a waiting row, or a row that is superseded by a newer preview;
//   - a row whose smoke test did not pass.
// OZO_APPROVE_DRY_RUN=1 turns every press into `--dry-run` (used to try the page without deploying).
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { PipelineSite, Status } from './index';

export const NONCE_TTL = 10 * 60_000;
const nonces = new Map<string, number>();
export const clearNonces = () => nonces.clear();
export function mintNonce(now = Date.now()): string {
  for (const [k, t] of nonces) if (t < now) nonces.delete(k);
  while (nonces.size >= 50) nonces.delete(nonces.keys().next().value as string);
  const n = randomBytes(24).toString('hex');
  nonces.set(n, now + NONCE_TTL);
  return n;
}
/** Single use: a nonce that was taken is gone. */
export function takeNonce(n: unknown, now = Date.now()): boolean {
  if (typeof n !== 'string' || !n) return false;
  const exp = nonces.get(n);
  nonces.delete(n);
  return exp !== undefined && exp >= now;
}

/** A browser request from this page itself: Origin is this server, and the browser says same-origin (curl cannot say it by accident). */
export function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host') ?? url.host;
  if (origin !== null && (() => { try { return new URL(origin).host !== host; } catch { return true; } })()) return false;
  return req.headers.get('sec-fetch-site') === 'same-origin';
}

const SITE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const DIST = /^[0-9a-f]{12}$/;
export type Check = { ok: true; row: PipelineSite['awaiting'][number] } | { ok: false; why: string; status: number };
export function checkApprove(status: Status, site: unknown, commit: unknown, dist: unknown): Check {
  if (typeof site !== 'string' || !SITE.test(site)) return { ok: false, why: 'unknown site', status: 400 };
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return { ok: false, why: 'the commit must be 7 to 40 hex characters', status: 400 };
  if (typeof dist !== 'string' || !DIST.test(dist)) return { ok: false, why: 'the dist must be the 12-character hash prefix of the waiting row', status: 400 };
  const rows = status.pipeline[site]?.awaiting ?? [];
  const row = rows.find((a) => a.commit === commit && a.dist === dist);
  if (!row) return { ok: false, why: `no build of ${site} at ${commit} with dist ${dist} is waiting for a yes`, status: 409 };
  if (row.superseded) return { ok: false, why: `that build is superseded by a newer preview of ${site}`, status: 409 };
  if (row.smoke !== 'pass') return { ok: false, why: `its smoke test did not pass (${row.smoke || 'not run'}): it cannot go live`, status: 409 };
  return { ok: true, row };
}

export type Run = (args: string[]) => Promise<{ code: number; out: string }>;
export const deployBin = (env = process.env) => env.OZO_DEPLOY_BIN || join(homedir(), '.local/bin/deploy');
export const BY = 'the owner (Sites page)';
/** The argument list, exactly: nothing from the request but the three checked values. */
export const approveArgs = (site: string, commit: string, dist: string, dry: boolean) =>
  ['approve', site, commit, '--dist', dist, '--by', BY, ...(dry ? ['--dry-run'] : [])];
export const runDeploy: Run = async (args) => {
  const p = Bun.spawn([deployBin(), ...args], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', env: process.env });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out: `${out}${err}`.trim() };
};

/** The deploy tool's refusal, in plain words with what to do. Unknown text is shown as the tool wrote it (its last line). */
export function explainRefusal(out: string): string {
  const t = out.trim();
  if (/not on main/i.test(t)) return "This build's commit is no longer on main. Use the latest row.";
  if (/dist.*(differs|mismatch|does not match)|different dist/i.test(t)) return 'This build changed since the page loaded. Reload the page and use the latest row.';
  if (/smoke/i.test(t) && /(fail|did not pass|partial)/i.test(t)) return "This build's smoke test did not pass, so it cannot go live.";
  if (/already (live|approved)/i.test(t)) return 'This build is already live.';
  const last = t.split('\n').map((l) => l.trim()).filter(Boolean).pop();
  return last ? `The deploy tool refused: ${last.slice(0, 200)}` : 'The deploy tool refused, without saying why. Reload the page and try the latest row.';
}
