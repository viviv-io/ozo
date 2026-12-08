// The Approve inbox's way to /api/inbox (modules/inbox) and to the presses it reuses (sites approve, station source).
import { get } from '../../../api';
import type { Item } from '../../../../modules/inbox/index';
import { approveBuild, askNonce } from '../sites/api';
export type { Item };
export interface Inbox { count: number; items: Item[]; stationNote: string | null }
export const loadInbox = () => get<Inbox>('/api/inbox');

const post = async <T,>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && !('message' in j) && !('why' in j)) throw new Error(j.error ?? `${r.status}`);
  return j as T;
};
/** The station presses come only from this Mac's own page (the server checks loopback); a phone sees why instead. */
export const onThisMac = (host = location.hostname) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
export const shortHash = (h: string | null) => (h ? h.slice(0, 9) : 'unknown');

export type Result = { ok: boolean; message: string };
/** Press one row. Everything the server needs to check again is sent: the row's own site, hash, repo, choice. */
export async function press(item: Item, choice?: string, dry = false): Promise<Result> {
  const a = item.action as Record<string, any>;
  try {
    if (a.type === 'deploy') {
      const r = await approveBuild(a.site, { commit: a.commit, dist: a.dist } as never);
      return { ok: r.ok, message: r.message };
    }
    if (a.type === 'station') {
      const r = await post<{ job: unknown; why: string | null }>(`/api/station-source/${a.op}`, { stopLive: (a.live?.length ?? 0) > 0 }, { 'X-Starfield-Confirm': '1' });
      return r.why ? { ok: false, message: r.why } : { ok: true, message: `${a.op === 'switch' ? 'Switching' : 'Preparing'} started. Follow it on the Station source page.` };
    }
    if (a.type === 'promote') return await post<Result>('/api/inbox/promote', { repo: a.repo, hash: item.hash, dry, nonce: await askNonce() }, { 'X-Starfield-Confirm': '1' });
    if (a.type === 'pr') return await post<Result>('/api/inbox/merge', { id: item.id, hash: item.hash, nonce: await askNonce() });
    if (a.type === 'decision') {
      const r = await post<{ ok?: boolean; label?: string; error?: string }>('/api/inbox/decide', { id: item.id, choice, nonce: await askNonce() });
      return r.ok ? { ok: true, message: `Recorded: ${r.label}. The agent reads it from the records file.` } : { ok: false, message: r.error ?? 'not recorded' };
    }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : String(e) }; }
  return { ok: false, message: 'unknown row' };
}
