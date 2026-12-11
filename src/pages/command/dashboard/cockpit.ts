// The Dashboard place's cockpit (design pass starfield-dashboard, A: Cockpit Grid). Pure: the pops the owner can put on
// their own cockpit, built from what the other places already read; the order they chose, kept on this Mac; and Live Now,
// the list of anything streaming or broadcasting. A pop whose source could not be read says so (never made-up numbers).
import { attentionOf } from '../../../../modules/sites/attention';
import type { Overview as SitesOverview } from '../../../../modules/sites';
import type { Overview as BatonOverview } from '../../../../modules/baton';
import type { Counts } from '../../../../modules/voice-queue/model';
import type { StationStatus } from '../../../../modules/broadcast/types';
import type { Item as PreviewItem } from '../../../../modules/previews';

export type Tone = 'bad' | 'warn' | 'ok' | 'none';
export interface PopData { id: PopId; title: string; count: number | null; tone: Tone; lines: string[]; more: string[]; href: string }
export const POP_IDS = ['attention', 'deploys', 'voice', 'baton', 'agents', 'health', 'previews', 'broadcast'] as const;
export type PopId = (typeof POP_IDS)[number];
export const DEFAULT_COCKPIT: readonly PopId[] = ['attention', 'deploys', 'voice', 'baton', 'agents'];
/** How many lines a pop shows before "Show More". */
export const SHOWN = 3;

export interface Feeds {
  sites?: SitesOverview | null; voice?: Counts | null; baton?: BatonOverview | null; station?: StationStatus | null; previews?: PreviewItem[] | null;
}
const unread = (id: PopId, title: string, href: string): PopData => ({ id, title, count: null, tone: 'none', lines: ['Could not read this yet.'], more: [], href });
const split = (all: string[]): { lines: string[]; more: string[] } => ({ lines: all.slice(0, SHOWN), more: all.slice(SHOWN) });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function popsOf(f: Feeds): Record<PopId, PopData> {
  const out = {} as Record<PopId, PopData>;
  // Attention: what is failing now (the Sites list).
  if (f.sites) {
    const items = attentionOf(f.sites);
    out.attention = { id: 'attention', title: 'Attention', count: items.length, tone: items.some((i) => i.sev === 'bad') ? 'bad' : items.length ? 'warn' : 'ok', ...split(items.length ? items.map((i) => i.title) : ['Nothing is failing in the records.']), href: '#/command/sites' };
    // Deploys waiting: builds that can go live, and commits not deployed.
    const rows = f.sites.sites.flatMap((s) => {
      const ready = (s.pipeline?.awaiting ?? []).some((a) => !a.superseded && a.smoke === 'pass');
      const behind = s.repo.behind ?? 0;
      return ready || behind > 0 ? [{ s: s.id, ready, behind }] : [];
    });
    out.deploys = { id: 'deploys', title: 'Deploys Waiting', count: rows.length, tone: rows.some((r) => r.ready) ? 'warn' : rows.length ? 'ok' : 'ok', ...split(rows.length ? rows.map((r) => `${r.s}: ${r.ready ? 'a build waits for your yes' : plural(r.behind, 'commit') + ' not deployed'}`) : ['Everything is deployed.']), href: '#/command/sites' };
    const down = f.sites.sites.filter((s) => s.health.state === 'down');
    out.health = { id: 'health', title: 'Site Health', count: f.sites.sites.length - down.length, tone: down.length ? 'bad' : 'ok', ...split(f.sites.sites.map((s) => `${s.id}: ${s.health.state}${s.health.code ? ` (${s.health.code})` : ''}`)), href: '#/command/health' };
  } else {
    out.attention = unread('attention', 'Attention', '#/command/sites'); out.deploys = unread('deploys', 'Deploys Waiting', '#/command/sites'); out.health = unread('health', 'Site Health', '#/command/health');
  }
  out.voice = f.voice && f.voice.data === 'ok'
    ? { id: 'voice', title: 'Voice Queue', count: f.voice.left, tone: f.voice.left ? 'warn' : 'ok', lines: [f.voice.left === 0 ? 'Nothing left for triage' : `${f.voice.left} left for triage`, `${f.voice.heard} heard`, `${f.voice.total} in all`], more: [], href: '#/command/baton' }
    : unread('voice', 'Voice Queue', '#/command/baton');
  if (f.baton && f.baton.data !== 'missing') {
    const c = f.baton.counts;
    out.baton = { id: 'baton', title: 'Baton Jobs', count: c.waiting, tone: c.blocked ? 'bad' : c.waiting ? 'warn' : 'ok', lines: [`${c.waiting} waiting on you`, `${c.claimed} claimed, ${c.open} open`, `${c.blocked} blocked, ${c.done} done`], more: [], href: '#/command/baton' };
    const rows = f.baton.agents;
    const working = rows.filter((r) => !r.stale && (r.status ?? 'working') === 'working').length;
    out.agents = { id: 'agents', title: 'Agents', count: rows.length, tone: rows.some((r) => r.status === 'blocked') ? 'bad' : 'ok', ...split(rows.length ? [`${working} working, ${rows.filter((r) => r.stale).length} quiet`, ...rows.map((r) => `#${r.number} ${r.title}${r.line ? `: ${r.line}` : ''}`)] : ['No agent is claiming a job.']), href: '#/command/baton' };
  } else { out.baton = unread('baton', 'Baton Jobs', '#/command/baton'); out.agents = unread('agents', 'Agents', '#/command/baton'); }
  if (f.previews) {
    const run = f.previews.filter((p) => p.running);
    out.previews = { id: 'previews', title: 'Previews', count: run.length, tone: 'ok', ...split(run.length ? run.map((p) => `${p.title}: ${p.local ?? ''}`) : ['No preview is running.']), href: '#/command/browser' };
  } else out.previews = unread('previews', 'Previews', '#/command/browser');
  if (f.station) {
    const s = f.station;
    out.broadcast = { id: 'broadcast', title: 'Broadcast', count: s.state === 'live' ? 1 : 0, tone: s.state === 'live' ? 'warn' : 'ok', ...split([`Station: ${s.state}`, ...s.destinations.map((d) => `${d.id}: ${d.state}`)]), href: '#/command/broadcast' };
  } else out.broadcast = unread('broadcast', 'Broadcast', '#/command/broadcast');
  return out;
}

/** The order the owner chose, kept on this Mac: unknown ids and repeats are dropped; nothing stored means the default. */
export function parseCockpit(raw: string | null): PopId[] {
  if (!raw) return [...DEFAULT_COCKPIT];
  try {
    const j = JSON.parse(raw) as unknown;
    if (!Array.isArray(j)) return [...DEFAULT_COCKPIT];
    const ids = j.filter((x): x is PopId => typeof x === 'string' && (POP_IDS as readonly string[]).includes(x));
    return [...new Set(ids)];
  } catch { return [...DEFAULT_COCKPIT]; }
}
export const STORE_KEY = 'ozo.cockpit.v1';

/** Live Now: what is on air. Only what this server knows (the station's destinations); a screen share cannot be seen from a
 *  page, so it is never claimed either way. */
export interface Air { id: string; what: string; onAir: boolean }
export function liveNowOf(s: StationStatus | null | undefined): Air[] {
  if (!s) return [];
  const live = s.state === 'live' || s.state === 'reconnecting';
  const out: Air[] = [];
  for (const d of s.destinations) {
    // Platform label only — never ingest/target strings (those can carry keys or look like secrets on a captured dashboard).
    if (d.id === 'youtube' || d.id === 'twitch' || d.id === 'kick') {
      const label = d.id === 'youtube' ? 'YouTube' : d.id === 'twitch' ? 'Twitch' : 'Kick';
      out.push({ id: label, what: d.state === 'idle' ? 'idle' : d.state, onAir: live && d.state !== 'idle' });
    }
  }
  if (s.radio.on) out.push({ id: 'Radio', what: s.radio.dir ?? 'local radio', onAir: true });
  return out;
}
