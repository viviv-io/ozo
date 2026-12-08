// Small shared formatting for the timeline page, its list and its card.
import { dayLabel } from 'maia-ui';
import type { Feature } from '../../../../modules/timeline/types';

export const PARCEL = (slug: string) => `http://127.0.0.1:1112/docs/parcels/${encodeURIComponent(slug)}`;

export const fmtWhen = (f: Feature) => `${dayLabel(f.date)} ${f.time}`;
export const fmtLines = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
