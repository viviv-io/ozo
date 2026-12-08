// The Sites page's way to /api/sites (modules/sites): GET only, read only.
import { get, post } from '../../../api';
import type { Overview, Row, Run, Site, Status, Step } from '../../../../modules/sites/index';
import { shortDateTime, timeAgo } from 'maia-ui';
export type { Overview, Row, Run, Site, Status, Step };

export const load = () => get<Overview>('/api/sites');
export const loadStatus = () => get<Status>('/api/sites/status');
/** Poll fast while a deploy runs, slowly otherwise. */
export const pollMs = (s: Status | null) => (s?.running ? 3_000 : 30_000);

/** "6 Dec 18:01", with "≈" in front when the record says the time is approximate (a backfilled row). */
export const when = (iso: string | null | undefined, approx = false) => shortDateTime(iso, approx);
export const grams = (g: number | null | undefined) => (g === null || g === undefined ? null : g < 0.001 ? `${g} g` : `${g.toFixed(3)} g`);
export const behindText = (n: number | null) => (n === null ? null : n === 0 ? 'Everything deployed' : `${n} commit${n === 1 ? '' : 's'} not deployed`);
export const TITLES: Record<string, string> = { 'ozo-site': 'ozo', 'ozo-fm': 'ozo fm', 'viviv-site': 'viviv.io', 'ozo-studio': 'ozo studio' };
export const CHECKS: [string, string][] = [['tests', 'Tests'], ['umbra', 'Umbra'], ['privateGrep', 'Private grep']];

/** The Approve And Go Live press: ask for this page load's nonce, then post it with the row's own site, commit and dist. */
export type Awaiting = NonNullable<Site['pipeline']>['awaiting'][number];
export const askNonce = () => get<{ nonce: string }>('/api/sites/nonce').then((r) => r.nonce);
export async function approveBuild(site: string, a: Awaiting): Promise<{ ok: boolean; dryRun: boolean; message: string; url: string | null }> {
  return post('/api/sites/approve', { site, commit: a.commit, dist: a.dist, nonce: await askNonce() });
}
/** What Approve says while the deploy tool waits its turn: null when the pipeline is idle (it is just going live). */
export const waitingText = (run: Run | null | undefined) => (run ? `Waiting for the pipeline (building ${TITLES[run.site] ?? run.site} ${run.target || 'preview'})…` : null);
/** Why a waiting build cannot go live, or null when it can. */
export const refusal = (a: Awaiting) => (a.onMain === false ? "This build's commit is no longer on main. Use the latest row." : a.superseded ? 'A newer preview is waiting: approve that one.' : a.smoke !== 'pass' ? `Its smoke test did not pass (${a.smoke || 'not run'}).` : null);

/** "12 min ago", "3 h ago", "2 d ago", "just now". */
export const age = (iso: string | null | undefined, now = Date.now()): string => (iso ? timeAgo(iso, now) : '');
/** The waiting builds, newest first; the first is "Latest". Older builds are folded away. */
export function splitWaiting<T extends { at: string; superseded: boolean; onMain?: boolean | null }>(list: readonly T[]): { latest: T | null; older: T[] } {
  // Stale builds (commit no longer on main) never lead, even when they look newest.
  const sorted = [...list].sort((a, b) => Number(b.onMain === false ? 0 : 1) - Number(a.onMain === false ? 0 : 1) || Date.parse(b.at) - Date.parse(a.at) || 0);
  return { latest: sorted[0] ?? null, older: sorted.slice(1) };
}
