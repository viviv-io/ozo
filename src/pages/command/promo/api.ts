// The Promo page's way to /api/promo (modules/promo). Hand ticks carry the X-Promo header the server asks for.
import { get } from '../../../api';
import type { CalRow, Piece, Platform, Status } from '../../../../modules/promo/index';
export type { CalRow, Piece, Platform, Status };
export interface PromoData { dir: string; exists: boolean; pieces: Piece[]; calendar: CalRow[]; passes: { name: string; picks: number; last: string | null }[]; platforms: Platform[]; here: boolean }

export const load = () => get<PromoData>('/api/promo');
export const fileUrl = (piece: string, file: string, download = false) => `/api/promo/file?piece=${encodeURIComponent(piece)}&file=${encodeURIComponent(file)}${download ? '&download=1' : ''}`;
export async function send<T = any>(path: string, body: Record<string, unknown>): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Promo': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as T;
}
export const change = (c: Record<string, unknown>) => send('/api/promo/state', c);
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
