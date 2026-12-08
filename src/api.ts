// The page's way to the server: JSON in and out, run streams (SSE), and audio URLs.

export async function get<T = any>(path: string): Promise<T> {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as T;
}
export async function post<T = any>(path: string, body: unknown = {}, headers: Record<string, string> = {}): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as T;
}
/** The Streams page's writes: the header the owner's devices on the tailnet must send (modules/streams/access.ts). */
export const STEER_HEADERS = { 'X-Starfield-Confirm': '1' } as const;
export const steer = <T = any>(path: string, body: unknown = {}) => post<T>(path, body, STEER_HEADERS);
/** Project-relative path → audio URL. */
export const audioUrl = (p: string) => `/api/audio?p=${encodeURIComponent(p)}`;
export const rootAudioUrl = (root: string, p: string) => `/api/audio?root=${encodeURIComponent(root)}&p=${encodeURIComponent(p)}`;

export interface Job { id: number; tool: string; title: string; status: 'running' | 'done' | 'failed' | 'stopped'; started: number; ended?: number; last?: string; count?: number; lines?: string[] }

/** Follows a run's output line by line until it ends. Returns a stop function. */
export function follow(id: number, onLine: (l: string) => void, onEnd?: (status: string) => void): () => void {
  const es = new EventSource(`/api/jobs/${id}/events`);
  let ended = false;
  es.onmessage = (e) => {
    const m = JSON.parse(e.data) as { line?: string; end?: string };
    if (m.line !== undefined) onLine(m.line);
    if (m.end) { ended = true; es.close(); onEnd?.(m.end); }
  };
  es.onerror = () => { es.close(); if (!ended) onEnd?.('closed'); };
  return () => es.close();
}

/** Small store of app-wide events: runs started, the console opening, a sound selected. */
type Ev = { type: 'job'; job: Job } | { type: 'nav'; to: string } | { type: 'smear'; files: string[] } | { type: 'toast'; text: string; tone?: 'ok' | 'warn' | 'error' } | { type: 'palette'; q?: string };
const subs = new Set<(e: Ev) => void>();
export const emit = (e: Ev) => subs.forEach((f) => f(e));
export const on = (f: (e: Ev) => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const toast = (text: string, tone: 'ok' | 'warn' | 'error' = 'ok') => emit({ type: 'toast', text, tone });
export const go = (to: string) => emit({ type: 'nav', to });
