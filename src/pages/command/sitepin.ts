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
  return { o, err, shown, busy, reveal, act, hide };
}
