// The Sites page's way to /api/sites (modules/sites): GET only, read only.
import { get, post } from '../../../api';
import type { Overview, Row, Run, Site, Status, Step } from '../../../../modules/sites/index';
export type { Overview, Row, Run, Site, Status, Step };

export const load = () => get<Overview>('/api/sites');
export const loadStatus = () => get<Status>('/api/sites/status');
/** Poll fast while a deploy runs, slowly otherwise. */
export const pollMs = (s: Status | null) => (s?.running ? 3_000 : 30_000);

const two = (n: number) => String(n).padStart(2, '0');
/** "6 Dec 18:01", with "≈" in front when the record says the time is approximate (a backfilled row). */
export function when(iso: string | null | undefined, approx = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${approx ? '≈ ' : ''}${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const grams = (g: number | null | undefined) => (g === null || g === undefined ? null : g < 0.001 ? `${g} g` : `${g.toFixed(3)} g`);
export const behindText = (n: number | null) => (n === null ? null : n === 0 ? 'Everything deployed' : `${n} commit${n === 1 ? '' : 's'} not deployed`);
export const TITLES: Record<string, string> = { 'ozo-site': 'ozo', 'ozo-fm': 'ozo fm', 'viviv-site': 'viviv.io', 'ozo-studio': 'ozo studio' };
export const CHECKS: [string, string][] = [['tests', 'Tests'], ['umbra', 'Umbra'], ['privateGrep', 'Private grep']];
export type Tone = 'neutral' | 'live' | 'info' | 'warn' | 'error';
export const stateTone = (s: string): Tone => (s === 'pass' || s === 'on' || s === 'up' || s === 'gated' ? 'live' : s === 'fail' || s === 'failed' || s === 'down' ? 'error' : s === 'running' ? 'info' : s === 'waiting' ? 'warn' : 'neutral');

/** The Approve And Go Live press: ask for this page load's nonce, then post it with the row's own site, commit and dist. */
export type Awaiting = NonNullable<Site['pipeline']>['awaiting'][number];
export const askNonce = () => get<{ nonce: string }>('/api/sites/nonce').then((r) => r.nonce);
export async function approveBuild(site: string, a: Awaiting): Promise<{ ok: boolean; dryRun: boolean; message: string; url: string | null }> {
  return post('/api/sites/approve', { site, commit: a.commit, dist: a.dist, nonce: await askNonce() });
}
/** Why a waiting build cannot go live, or null when it can. */
export const refusal = (a: Awaiting) => (a.superseded ? 'A newer preview is waiting: approve that one.' : a.smoke !== 'pass' ? `Its smoke test did not pass (${a.smoke || 'not run'}).` : null);
