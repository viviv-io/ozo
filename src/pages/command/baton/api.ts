// The baton page's way to /api/baton (modules/baton). Reads are GETs; the two changes are POSTs with the
// X-Starfield-Confirm header, sent only from a ChangeConfirm the owner said yes to. `gh` keeps its own login on the
// server; no token ever reaches the page.
import { get } from '../../../api';
import type { AgentRow, AgentSub, Done, Handoff, Issue, Machine, Overview, State } from '../../../../modules/baton/index';
export type { AgentRow, AgentSub, Done, Handoff, Issue, Machine, Overview, State };
export { canMove, filterIssues, groupByState, HOST_NAME, MOVES, privacyProblem, STATE_LABEL, COMMENT_MAX } from '../../../../modules/baton/index';

export const load = (o: { fresh?: boolean } = {}) => get<Overview>(`/api/baton${o.fresh ? '?fresh=1' : ''}`);

async function post(what: 'label' | 'comment', body: Record<string, unknown>): Promise<Done> {
  const r = await fetch(`/api/baton/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Starfield-Confirm': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})) as Partial<Done> & { error?: string };
  if (typeof j.done === 'boolean') return { done: j.done, message: j.message ?? '' };
  return { done: false, message: j.error ?? `HTTP ${r.status}` };
}
export const relabel = (number: number, from: State, to: State) => post('label', { number, from, to });
export const comment = (number: number, body: string) => post('comment', { number, body });

/** "3 h ago", "2 d ago", "just now". */
export function ago(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 2) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** The names the page uses for each state (the column headings). */
export const STATE_TITLE: Record<State, string> = { waiting: 'Waiting on you', open: 'Open', claimed: 'Claimed', blocked: 'Blocked', done: 'Done' };
export const STATE_TONE: Record<State, 'neutral' | 'live' | 'info' | 'warn' | 'error'> = { waiting: 'warn', open: 'info', claimed: 'live', blocked: 'error', done: 'neutral' };
export const HANDOFF_TONE = { done: 'live', partial: 'info', blocked: 'error' } as const;

export const STATUS_TONE = { working: 'live', waiting: 'warn', blocked: 'error', done: 'neutral' } as const;
/** "12 min", "3 h", "2 d" from minutes. */
export const age = (min: number) => (min < 1 ? 'now' : min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`);
