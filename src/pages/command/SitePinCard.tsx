// The Command center's Site PIN card (dev build only): the one PIN for ozo's private sites (ozo.viviv.io,
// fm.ozo.viviv.io, viviv.io). Masked until Reveal (which reads this Mac's Keychain through a loopback-only route and
// hides again after 30 s), Copy once revealed, Reset behind a confirm dialog (new PIN, its hash to every Pages project,
// everyone logged out), and where and when the hash last went. Same as `bun tools/site-pin.ts`.
import { useEffect, useRef, useState } from 'react';
import { Badge, ConfirmDialog, CopyButton, GlassCard, PillButton } from 'maia-ui';
import { get, toast } from '../../api';
import { intents } from '../../../modules/fetef/stationRun';
import './site-pin.css';

interface Push { project: string; env: string; ok: boolean; at: string; note?: string }
interface State { at: string | null; action: 'reset' | 'push' | null; pushes: Push[] }
interface Overview { hasPin: boolean; length: number; service: string; projects: string[]; state: State }

const send = async <T,>(path: string): Promise<T> => {
  const r = await fetch(path, { method: 'POST', headers: { 'X-Site-Pin': '1', 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `${r.status}`);
  return j as T;
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function SitePinCard() {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [pin, setPin] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'reveal' | 'reset' | 'push'>('');
  const [confirm, setConfirm] = useState(false);
  const hide = useRef(0);
  const [copyAsked, setCopyAsked] = useState(false);
  const load = () => get<Overview>('/api/site-pin').then(setO).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => { void load(); return () => clearTimeout(hide.current); }, []);
  // fetef's Site PIN actions (modules/fetef/stationRun.ts). They do what the buttons do: Show reads the Keychain,
  // Copy copies, Reset only opens the confirm below. Nothing runs on its own.
  const ask = useRef<() => void>(() => {});
  ask.current = () => {
    const a = intents.takePin();
    if (a === 'reset') setConfirm(true);
    else if (a === 'show') void reveal(true);
    else if (a === 'copy') void copyPin();
  };
  useEffect(() => { ask.current(); return intents.subscribe(() => ask.current()); }, []);
  // Copy from fetef: reads the Keychain and copies without showing the PIN. If the page may not touch the clipboard
  // without a tap, the PIN is shown with a "Tap to copy" button instead, and hides again after 30 s as usual.
  const copyPin = async () => {
    setBusy('reveal'); setErr('');
    try {
      const r = await send<{ pin: string }>('/api/site-pin/reveal');
      try { await navigator.clipboard.writeText(r.pin); toast('Site PIN copied'); }
      catch { setCopyAsked(true); setPin(r.pin); clearTimeout(hide.current); hide.current = window.setTimeout(() => { setPin(null); setCopyAsked(false); }, 30_000); }
    } catch (e) { setErr(String((e as Error).message)); }
    setBusy('');
  };

  const reveal = async (force = false): Promise<string | null> => {
    if (pin && !force) { setPin(null); return null; }
    setBusy('reveal'); setErr('');
    let got: string | null = null;
    try {
      const r = await send<{ pin: string }>('/api/site-pin/reveal');
      got = r.pin; setPin(r.pin);
      clearTimeout(hide.current); hide.current = window.setTimeout(() => setPin(null), 30_000);
    } catch (e) { setErr(String((e as Error).message)); }
    setBusy('');
    return got;
  };
  const act = async (what: 'reset' | 'push') => {
    setConfirm(false); setBusy(what); setErr(''); setPin(null);
    try { const s = await send<State>(`/api/site-pin/${what}`); setO((x) => (x ? { ...x, hasPin: true, length: 4, state: s } : x)); void load(); }
    catch (e) { setErr(String((e as Error).message)); }
    setBusy('');
  };

  const pushes = o?.state.pushes ?? [];
  const failed = pushes.filter((p) => !p.ok);
  const byProject = (o?.projects ?? []).map((name) => ({ name, rows: pushes.filter((p) => p.project === name) }));
  return (
    <GlassCard variant="panel" className="sp-card">
      <div className="sp-row">
        <div>
          <b>Site PIN</b>
          <p className="dim sp-line">The one PIN for ozo.viviv.io, fm.ozo.viviv.io and viviv.io. It lives only in this Mac's Keychain ({o?.service ?? 'ozo-site-pin'}).</p>
        </div>
        <div className="sp-row">
          <span className="sp-pin" aria-live="polite" aria-label={pin ? `PIN ${pin.split('').join(' ')}` : 'PIN hidden'}>{pin ?? (o?.hasPin ? '••••' : '----')}</span>
          <PillButton size="sm" onClick={() => void reveal()} disabled={!o?.hasPin || busy !== ''} pressed={!!pin}>{busy === 'reveal' ? 'Reading…' : pin ? 'Hide' : 'Reveal'}</PillButton>
          {pin && <CopyButton text={pin} label={copyAsked ? 'Tap to copy' : 'Copy'} ariaLabel="Copy the site PIN" />}
          <PillButton size="sm" danger onClick={() => setConfirm(true)} disabled={busy !== ''}>{busy === 'reset' ? 'Resetting…' : 'Reset'}</PillButton>
        </div>
      </div>
      {err && <p className="sp-err" role="alert">{err}</p>}
      <div className="sp-pushes">
        <span className="dim">{o?.state.at ? `Last ${o.state.action} ${when(o.state.at)}:` : o ? 'No PIN pushed from this Mac yet.' : 'Looking…'}</span>
        {byProject.map(({ name, rows }) => (
          <Badge key={name} tone={!rows.length ? 'neutral' : rows.every((r) => r.ok) ? 'live' : 'error'} dot>
            {name}{rows.length ? ` · ${rows.filter((r) => r.ok).map((r) => r.env).join(' + ') || 'failed'}` : ' · not yet'}
          </Badge>
        ))}
        {failed.length > 0 && <PillButton size="sm" onClick={() => act('push')} disabled={busy !== ''}>{busy === 'push' ? 'Pushing…' : 'Push again'}</PillButton>}
      </div>
      {failed.map((f) => <p key={`${f.project}/${f.env}`} className="dim sp-line">{f.project} ({f.env}): {f.note ?? 'failed'}</p>)}
      <ConfirmDialog
        open={confirm}
        title="Reset the site PIN?"
        body="A new random 4-digit PIN goes into the Keychain (the old one is kept as ozo-site-pin-previous), and its hash goes to ozo-site, ozo-fm and viviv-site, production and preview. Everyone who is signed in to those sites has to type the new PIN."
        confirmLabel="Reset PIN"
        danger
        onConfirm={() => act('reset')}
        onCancel={() => setConfirm(false)}
      />
    </GlassCard>
  );
}
