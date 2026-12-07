// Small shared formatting for the timeline page, its list and its card.
import type { Tone } from 'maia-ui';
import type { Feature, Status } from '../../../../modules/timeline/types';

export const STATUS_TONE: Record<Status, Tone> = { landed: 'live', 'in progress': 'info', 'waiting on you': 'warn', 'not checked in Live': 'neutral' };
export const PARCEL = (slug: string) => `http://127.0.0.1:1112/docs/parcels/${encodeURIComponent(slug)}`;

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** "Today", "Yesterday" or "Fri 5 Dec". */
export function dayLabel(key: string, now = Date.now()) {
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(now - 864e5)) return 'Yesterday';
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
export const fmtWhen = (f: Feature) => `${dayLabel(f.date)} ${f.time}`;
export const fmtLines = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
