// The Cloudflare page's way to /api/cloudflare (modules/cloudflare). Reads are GETs; the four changes are POSTs with
// the X-Starfield-Confirm header, sent only from a ChangeConfirm the owner said yes to. No token ever reaches the page.
import { get } from '../../../api';

const two = (n: number) => String(n).padStart(2, '0');
import type { AnalyticsSite, Bucket, Deployment, Domain, DnsRecord, Done, Overview, Project, ZoneInfo } from '../../../../modules/cloudflare/index';
export type { AnalyticsSite, Bucket, Deployment, Domain, DnsRecord, Done, Overview, Project, ZoneInfo };
import type { Analytics, Range, SiteStats, ZoneStats, Top, Need } from '../../../../modules/cloudflare/analytics';
import { liveLinks, type LiveLink } from '../../../../modules/cloudflare/links';
export type { Analytics, Range, SiteStats, ZoneStats, Top, Need, LiveLink };
export { liveLinks };
export type View = Overview & { demo?: boolean };
import type { Health, SiteHealth, ZoneBrief, DeployBrief, Attention } from '../../../../modules/cloudflare/health';
export type { SiteHealth, ZoneBrief, DeployBrief, Attention };
export type HealthView = Health & { ready: boolean; why: string | null; demo?: boolean };
export const loadHealth = (o: { fresh?: boolean; demo?: boolean } = {}) =>
  get<HealthView>(`/api/cloudflare/health${o.demo ? '?demo=1' : o.fresh ? '?fresh=1' : ''}`);
export type AnalyticsView = Analytics & { demo?: boolean };

export const loadAnalytics = (o: { range?: Range; fresh?: boolean; demo?: boolean } = {}) =>
  get<AnalyticsView>(`/api/cloudflare/analytics?range=${o.range ?? '7d'}${o.demo ? '&demo=1' : o.fresh ? '&fresh=1' : ''}`);

/** A bucket's x label: the hour in local time for 24 h (14:00), the day otherwise (7 Dec). */
export function bucketLabel(t: string, range: Range) {
  if (range === '24h') { const d = new Date(t); return Number.isNaN(d.getTime()) ? t : `${two(d.getHours())}:00`; }
  const d = new Date(`${t}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? t : `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
}
let regions: Intl.DisplayNames | null = null;
/** A country code as its name (US → United States); T1 is Tor, XX unknown. */
export function countryName(code: string) {
  if (code === 'T1') return 'Tor';
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX') return code === 'XX' ? 'Unknown' : code;
  try { regions ??= new Intl.DisplayNames(['en'], { type: 'region' }); return regions.of(code) ?? code; } catch { return code; }
}

export const load = (o: { fresh?: boolean; demo?: boolean } = {}) =>
  get<View>(`/api/cloudflare${o.demo ? '?demo=1' : o.fresh ? '?fresh=1' : ''}`);

export async function change(what: 'rollback' | 'domain' | 'delete' | 'analytics-off', body: Record<string, string>): Promise<Done> {
  const r = await fetch(`/api/cloudflare/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Starfield-Confirm': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as Partial<Done> & { error?: string };
  if (typeof j.done === 'boolean') return { done: j.done, message: j.message ?? '' };
  return { done: false, message: j.error ?? `HTTP ${r.status}` };
}

export function when(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
export type Tone = 'neutral' | 'live' | 'info' | 'warn' | 'error';
export const domainTone = (s: string): Tone => (s === 'active' ? 'live' : s === 'pending' || s === 'initializing' ? 'warn' : s === 'error' || s === 'blocked' || s === 'deactivated' ? 'error' : 'neutral');
export const stageTone = (s: string | null): Tone => (s === 'success' ? 'live' : s === 'failure' || s === 'canceled' ? 'error' : s === 'active' || s === 'idle' ? 'info' : 'neutral');
/** What a deployment row may offer: Roll back (an older, finished production deployment), Delete (a preview with no alias). */
export const canRollBack = (d: Deployment) => d.environment === 'production' && !d.live && (d.status === null || d.status === 'success');
export const canDelete = (d: Deployment) => d.environment !== 'production' && !d.live && d.aliases.length === 0;
export const dep = (d: Deployment | null) => (d ? `${d.shortId}${d.commit ? ` · ${d.commit.slice(0, 7)}` : ''} · ${when(d.created)}` : 'none');
