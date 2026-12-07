// The Site PIN's page logic, shared by the Site PIN card and the Command Center's Pins card: what the server knows (never the
// PIN), Reveal (reads this Mac's Keychain through a loopback-only route; hides again after 30 s or when the page is hidden),
// Reset and Push (the caller asks for the owner's confirm first). A PIN is held only while it is shown.
import { useCallback, useEffect, useRef, useState } from 'react';
import { get } from '../../api';

export interface SitePush { project: string; env: string; ok: boolean; at: string; note?: string }
export interface SiteState { at: string | null; action: string | null; pushes: SitePush[]; guestExpires?: string }
export interface SiteOverview { hasPin: boolean; length: number; service: string; projects: string[]; state: SiteState; guest?: { has: boolean; expires: string | null } }
export const SHOW_MS = 30_000;

export const sendPin = async <T,>(path: string): Promise<T> => {
  const r = await fetch(path, { method: 'POST', headers: { 'X-Site-Pin': '1', 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as T;
};
export const whenText = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export type Which = 'site' | 'guest';
export type Busy = '' | 'reveal' | 'reset' | 'push';

export function useSitePin() {
  const [o, setO] = useState<SiteOverview | null>(null);
  const [err, setErr] = useState('');
  const [shown, setShown] = useState<{ which: Which; pin: string } | null>(null);
  const [busy, setBusy] = useState<Busy>('');
  const timer = useRef(0);
  const load = useCallback(() => get<SiteOverview>('/api/site-pin').then(setO).catch((e) => setErr(String(e.message ?? e))), []);
  const hide = useCallback(() => { clearTimeout(timer.current); setShown(null); }, []);
  useEffect(() => {
    void load();
    const away = () => { if (document.hidden) hide(); };
    document.addEventListener('visibilitychange', away);
    return () => { clearTimeout(timer.current); document.removeEventListener('visibilitychange', away); };
  }, [load, hide]);

  /** Shows the PIN (or hides it when it is already shown). */
  const reveal = async (which: Which = 'site') => {
    if (shown?.which === which) { hide(); return; }
    setBusy('reveal'); setErr(''); hide();
    try {
      const r = await sendPin<{ pin: string }>(which === 'guest' ? '/api/site-pin/reveal-guest' : '/api/site-pin/reveal');
      setShown({ which, pin: r.pin });
      timer.current = window.setTimeout(() => setShown(null), SHOW_MS);
    } catch (e) { setErr(String((e as Error).message)); }
    setBusy('');
  };
  const act = async (what: 'reset' | 'push') => {
    setBusy(what); setErr(''); hide();
    try { const s = await sendPin<SiteState>(`/api/site-pin/${what}`); setO((x) => (x ? { ...x, hasPin: true, length: 4, state: s } : x)); void load(); }
    catch (e) { setErr(String((e as Error).message)); }
    setBusy('');
  };
  return { o, err, shown, busy, reveal, act, hide, setErr, load };
}

export type LiveState = 'failed' | 'waiting' | 'deploying' | 'live' | 'unknown';
export interface SiteLive { project: string; env: string; state: LiveState; pushedAt: string | null; deployedAt: string | null; note: string; seconds?: number }
export interface GuestLive { mode: 'instant' | 'secrets'; ready: boolean; sites: SiteLive[] }

export const sendEnd = () => sendPin<SiteState>('/api/site-pin/guest-end');

/** Sends the guest code in the request body (never a URL), then forgets it. */
export const sendGuest = async (code: string, hours: number): Promise<SiteState> => {
  const r = await fetch('/api/site-pin/guest', { method: 'POST', headers: { 'X-Site-Pin': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ code, hours }), cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as SiteState;
};

/** "in 3 h 20 min", "in 12 min", "in under a minute", or "ended" once the time has passed. */
export const countdown = (iso: string | null | undefined, now: number): string => {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const left = t - now;
  if (left <= 0) return 'ended';
  const min = Math.ceil(left / 60_000);
  if (min < 1) return 'in under a minute';
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return 'in ' + (d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`);
};

/** What each site says about the guest code: measured from Cloudflare deployments, refreshed while a push is waiting. */
export function useGuestLive(active: boolean) {
  const [r, setR] = useState<GuestLive>({ mode: 'secrets', ready: false, sites: [] });
  const [err, setErr] = useState('');
  const load = useCallback(() => get<GuestLive>('/api/site-pin/status').then((x) => { setR(x); setErr(''); }).catch((e) => setErr(String(e.message ?? e))), []);
  // Instant mode answers in seconds, so ask every 3 s until every site shows the new state; otherwise a slow check.
  const pending = r.mode === 'instant' && r.sites.some((s) => s.state !== 'live' && s.state !== 'failed');
  useEffect(() => {
    if (!active) return;
    void load();
    const t = window.setInterval(() => { if (!document.hidden) void load(); }, pending ? 3_000 : 20_000);
    return () => clearInterval(t);
  }, [active, load, pending]);
  return { sites: r.sites, mode: r.mode, ready: r.ready, err, reload: load };
}
