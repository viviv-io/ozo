// The Sites page's way to /api/sites (modules/sites): GET only, read only.
import { get } from '../../../api';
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
