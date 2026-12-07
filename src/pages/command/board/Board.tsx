// The Command Center's Card Board (design pass starfield-command-center, variant C, 7 Dec 2026). One uniform board of
// cards, one per job: Voice Queue, Last Fingerprint, Sign In a Device, Needs You, Deploys, Baton, Designs, Go To.
// Glyphs stand for words (every glyph button keeps its accessible name and tooltip, and a 36 px hit area); the QR is
// maia-ui's holographic one; the cards carry maia-ui's HoloFoil behind the Experimental switch (on here, off elsewhere).
// Reads only what the page already read before: /api/voice-queue, /api/command/needs, /api/sites, /api/baton, plus
// /api/command-board (the last fingerprint and the design passes waiting). No token is ever made or shown here: the code
// is this page's own tailnet address, the same link the old "On your phone" card showed.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, CodeField, Collapsible, ConfirmDialog, NumberField, Segmented, GlyphMark, HoloFoil, IconButton, LinkButton, mountHoloQr, type GlyphPart } from 'maia-ui';
import { FlaskIcon } from 'maia-ui';
import { get } from '../../../api';
import { RAIL_MAP, visibleTabs } from '../../../railMap';
import { Glyph } from '../../../ui/glyphs';
import { phoneUrl, useTailnet } from '../../../ui/tailnet';
import { leftLine, load as loadVq, PARCEL_URL, start, type Counts, type Launched } from '../voicequeue/api';
import { load as loadSites, type Overview as SitesOverview } from '../sites/api';
import { load as loadBaton, type Overview as BatonOverview } from '../baton/api';
import type { Board as BoardData } from '../../../../modules/command-board/index';
import { countdown, sendEnd, sendGuest, useGuestLive, useSitePin, whenText, type SiteLive } from '../sitepin';
import { foilProps } from 'maia-ui';
import { holo, useCardFoil, useHoloPrefs } from './holoPref';
import './board.css';

const P = (el: GlyphPart['el'], a: GlyphPart['a'], fill = false): GlyphPart => ({ el, a, fill });
const MIC: GlyphPart[] = [P('rect', { x: 18, y: 6, width: 12, height: 22, rx: 6 }), P('path', { d: 'M11 24 A13 13 0 0 0 37 24' }), P('path', { d: 'M24 37 V43' })];
const QRG: GlyphPart[] = [P('rect', { x: 7, y: 7, width: 14, height: 14, rx: 2 }), P('rect', { x: 27, y: 7, width: 14, height: 14, rx: 2 }), P('rect', { x: 7, y: 27, width: 14, height: 14, rx: 2 }), P('path', { d: 'M27 27 H33 V33 M41 27 V41 H27' })];
const PRINT: GlyphPart[] = [P('path', { d: 'M14 8 H30 L36 14 V40 H14 Z' }), P('path', { d: 'M20 22 H30 M20 29 H30 M20 36 H26' })];
const COPY: GlyphPart[] = [P('rect', { x: 15, y: 15, width: 22, height: 26, rx: 3 }), P('path', { d: 'M11 33 V9 Q11 7 13 7 H31' })];
const OPEN: GlyphPart[] = [P('path', { d: 'M18 10 H38 V30' }), P('path', { d: 'M38 10 L12 36' })];
const KEY: GlyphPart[] = [P('circle', { cx: 15, cy: 24, r: 8 }), P('path', { d: 'M23 24 H42 M35 24 V31 M42 24 V29' })];
const CLOSE: GlyphPart[] = [P('path', { d: 'M12 12 L36 36 M36 12 L12 36' })];
const PLUS: GlyphPart[] = [P('path', { d: 'M24 10 V38 M10 24 H38' })];
const g = (parts: GlyphPart[], size = 17, tint = 'currentColor') => <GlyphMark parts={parts} size={size} tint={tint} look="line" />;

interface Need { id: string; tone: 'act' | 'look'; title: string; detail: string }
const DESIGN_URL = 'http://127.0.0.1:1111';

function useLoad<T>(fn: () => Promise<T>, every = 30_000): { v: T | null; err: boolean } {
  const [v, setV] = useState<T | null>(null), [err, setErr] = useState(false);
  const run = useCallback(() => { fn().then((d) => { setV(d); setErr(false); }, () => setErr(true)); }, [fn]);
  useEffect(() => { run(); const t = setInterval(run, every); window.addEventListener('focus', run); return () => { clearInterval(t); window.removeEventListener('focus', run); }; }, [run, every]);
  return { v, err };
}

/** One card: a glyph and its title, a big number, then the card's own content. */
function Tile({ title, glyph, tint, big, className, children, aside }: { title: string; glyph: ReactNode; tint?: string; big?: ReactNode; className?: string; children?: ReactNode; aside?: ReactNode }) {
  const f = useCardFoil((className ?? '').trim().split(' ')[0]!.slice(3));
  return (
    <HoloFoil as="section" {...foilProps(f)} hue={f.hue} speed={f.speed} className={`cb-card ${className ?? ''}`} aria-label={title}>
      <header className="cb-head" style={tint ? { '--cb-tint': tint } as React.CSSProperties : undefined}>
        <span className="cb-glyph" aria-hidden>{glyph}</span><b>{title}</b>{aside}
      </header>
      {big !== undefined && <div className="cb-big"><b>{big}</b></div>}
      {children}
    </HoloFoil>
  );
}

/** A small glyph button: the glyph is the label, the name and tooltip say what it does, the hit area is 36 px. */
function GlyphBtn({ label, onClick, href, external, children, primary, busy, pressed }: { label: string; onClick?: () => void; href?: string; external?: boolean; children: ReactNode; primary?: boolean; busy?: boolean; pressed?: boolean }) {
  const cls = `cb-gbtn${primary ? ' cb-primary' : ''}`;
  if (href) return <LinkButton href={href} variant="pill" size="sm" external={external} className={cls} aria-label={label} title={label}>{children}</LinkButton>;
  return <IconButton size="sm" className={cls} aria-label={label} title={label} onClick={onClick} disabled={busy} aria-busy={busy} pressed={pressed}>{children}</IconButton>;
}

function VoiceCard() {
  const { v, err } = useLoad<Counts & { parcel: string }>(loadVq);
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Launched | null>(null);
  const go = async () => { setBusy(true); setDone(null); try { setDone(await start()); } finally { setBusy(false); } };
  const left = v?.data === 'ok' ? v.left : null;
  return (
    <Tile title="Voice Queue" glyph={g(MIC, 17, 'var(--sf-ecto, var(--info))')} tint="var(--sf-ecto, var(--info))" className="cb-voice"
      aside={left ? <Badge tone="warn" dot>{left} for triage</Badge> : null}>
      <div className="cb-voice-row">
        <GlyphBtn label="Start Voice Queue" primary onClick={go} busy={busy}>{g(MIC, 22)}</GlyphBtn>
        <GlyphBtn label="Open the Voice Queue" href={PARCEL_URL} external>{g(OPEN, 15)}</GlyphBtn>
      </div>
      <p className="cb-note" role="status">
        {done ? done.message : err ? 'Could not read the queue (is the dev server running with --dev?).' : !v ? 'Checking…' : v.data === 'missing' ? 'No queue yet.' : `${leftLine(v.left)}. Talk ideas in; nothing running stops.`}
      </p>
    </Tile>
  );
}

function Fingerprint({ b }: { b: BoardData | null }) {
  const f = b?.fingerprint;
  return (
    <Tile title="Last Fingerprint" glyph={g(PRINT, 17, 'var(--sf-violet, var(--info))')} tint="var(--sf-violet, var(--info))" className="cb-fp"
      aside={f?.date ? <span className="cb-dim">{f.date}</span> : null}
      big={f?.data === 'ok' ? f.landed.count : '—'}>
      {f?.data === 'ok' ? <>
        <Collapsible title="Still Running" storageKey="cb-fp-running" meta={<span className="cb-dim">{f.stillRunning.startsWith('Nothing') ? 'none' : 'some'}</span>}><p className="cb-note">{f.stillRunning || 'Nothing'}</p></Collapsible>
        <Collapsible title="What Landed" storageKey="cb-fp-landed" meta={<span className="cb-dim">{f.landed.count}</span>}><ul className="cb-list">{f.landed.items.map((l) => <li key={l}>{l}</li>)}</ul></Collapsible>
        <Collapsible title="Waiting on You" storageKey="cb-fp-waiting" meta={<span className="cb-dim">{f.waiting.count}</span>}><ul className="cb-list">{f.waiting.items.map((l) => <li key={l}>{l}</li>)}</ul></Collapsible>
      </> : <p className="cb-note">{b ? 'No fingerprint yet: the end of a voice session writes one.' : 'Checking…'}</p>}
      <div className="cb-actions"><GlyphBtn label="Open the Full Fingerprint" href={PARCEL_URL} external>{g(OPEN, 15)}</GlyphBtn></div>
    </Tile>
  );
}

/** Sign in a device: this page's own tailnet address as maia-ui's holographic QR (the link the old phone card showed). */
function SignIn() {
  const host = useTailnet();
  const url = typeof location === 'undefined' ? null : (phoneUrl(location.href, host) ?? (host && location.hostname === host ? location.href : null));
  const el = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!el.current || !url) return;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const h = mountHoloQr(el.current, url, { size: 132, still, label: 'Sign-in code for this page on your tailnet' });
    return () => h.destroy();
  }, [url]);
  const copy = () => { if (url) navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); };
  return (
    <Tile title="Sign In a Device" glyph={g(QRG, 17, 'var(--sf-ecto, var(--info))')} tint="var(--sf-ecto, var(--info))" className="cb-qr">
      {url ? <>
        <div ref={el} className="cb-qr-code" />
        <div className="cb-actions"><GlyphBtn label={copied ? 'Copied' : 'Copy the Link'} onClick={copy}>{g(COPY, 15)}</GlyphBtn></div>
        <p className="cb-note">Point the phone or iPad camera at it. Tailnet only.</p>
      </> : <p className="cb-note">{host ? '' : 'Tailscale is not on, so there is no link for a phone yet.'}</p>}
    </Tile>
  );
}


/** Pins: the PINs and codes the owner uses, in one small card. Masked until the owner presses show (30 s, then hidden again);
 *  copy once shown; Make a New PIN asks first. Same logic as the Site PIN card (useSitePin). */
function PinRow({ label, hasIt, shown, pin, onShow, busy, note }: { label: string; hasIt: boolean; shown: boolean; pin?: string; onShow: () => void; busy: boolean; note?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { if (pin) navigator.clipboard.writeText(pin).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); };
  return (
    <div className="cb-pin-row">
      <span className="cb-dim cb-pin-label">{label}</span>
      <span className="cb-pin" aria-live="polite" aria-label={shown && pin ? `${label} ${pin.split('').join(' ')}` : `${label} hidden`}>{shown && pin ? pin : hasIt ? '••••' : '----'}</span>
      <GlyphBtn label={shown ? `Hide the ${label}` : `Show the ${label}`} onClick={onShow} busy={busy} pressed={shown}><Glyph name="eye" size={16} /></GlyphBtn>
      {shown && pin ? <GlyphBtn label={copied ? 'Copied' : `Copy the ${label}`} onClick={copy}>{g(COPY, 15)}</GlyphBtn> : null}
      {note ? <span className="cb-dim cb-pin-note">{note}</span> : null}
    </div>
  );
}

const LENGTHS = [{ value: '1', label: '1 h' }, { value: '4', label: '4 h' }, { value: '24', label: '24 h' }, { value: '72', label: '3 d' }, { value: 'x', label: 'Custom' }] as const;
const STATE_TEXT: Record<SiteLive['state'], string> = { live: 'Live', deploying: 'Deploying', waiting: 'Pushed, needs a deploy', failed: 'Failed', unknown: 'Not checked' };
const stateText = (s: SiteLive, mode: string) => (s.state === 'live' && s.seconds !== undefined ? `Live in ${s.seconds} s` : s.state === 'waiting' && mode === 'instant' ? 'Not showing it yet' : STATE_TEXT[s.state]);
const siteName = (p: string) => p.replace(/^ozo-/, '');

/** Set Guest Code: the code goes in the request body once, the field is cleared, and each site reports pushed, deploying, live. */
function GuestCode({ expires, onChanged, err }: { expires: string | null; onChanged: () => void; err: (m: string) => void }) {
  const [code, setCode] = useState('');
  const [len, setLen] = useState<(typeof LENGTHS)[number]['value']>('4');
  const [custom, setCustom] = useState(8);
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const left = countdown(expires, now);
  const open = !!expires && left !== 'ended';
  const { sites, mode, ready, err: liveErr, reload } = useGuestLive(!!expires);
  const hours = len === 'x' ? custom : Number(len);
  const ok = /^\d{4}$/.test(code) && hours >= 1 && hours <= 168;
  const set = async () => {
    setSending(true); err('');
    try { await sendGuest(code, hours); setCode(''); onChanged(); void reload(); } catch (e) { err(String((e as Error).message)); }
    setSending(false);
  };
  const end = async () => {
    setEnding(false); setSending(true); err('');
    try { await sendEnd(); onChanged(); void reload(); } catch (e) { err(String((e as Error).message)); }
    setSending(false);
  };
  const live = sites.filter((s) => s.state === 'live').length;
  const needsDeploy = sites.some((s) => s.state === 'waiting');
  return (
    <div className="cb-guest">
      <h4 className="cb-sub">Set Guest Code</h4>
      <CodeField label="Guest code" value={code} onChange={setCode} length={4} onSubmit={() => ok && !sending && void set()} disabled={sending} />
      <Segmented label="How long it lasts" value={len} options={LENGTHS} onChange={setLen} />
      {len === 'x' && <NumberField label="Hours (1 to 168)" value={custom} min={1} max={168} onChange={setCustom} />}
      <div className="cb-actions">
        <GlyphBtn label={sending ? 'Setting the Guest Code…' : 'Set Guest Code'} onClick={() => void set()} busy={sending || !ok}><Glyph name="rise" size={16} /></GlyphBtn>
        {open ? <GlyphBtn label="End Now" onClick={() => setEnding(true)} busy={sending}>{g(CLOSE, 15)}</GlyphBtn> : null}
      </div>
      {expires ? (
        <p className="cb-note" aria-live="polite">{open ? `Open until ${whenText(expires)} (${left}).` : `The guest code ended ${whenText(expires)}. It no longer opens the sites.`}</p>
      ) : null}
      {expires && sites.length > 0 ? (
        <>
          <p className="cb-note">{live} of {sites.length} live. {mode === 'instant' ? 'Each site is asked for its state every few seconds; no code is sent.' : ready ? "Set up for instant codes, but a site only reads it after its next deploy of the new gate." : "A new code reaches a site only with that site's next deployment. Instant codes need a one-time setup (the owner's yes)."}</p>
          <ul className="cb-sitelive">
            {sites.map((s) => <li key={`${s.project}/${s.env}`} data-state={s.state}><span aria-hidden>{s.state === 'live' ? '✓' : s.state === 'failed' ? '✗' : '…'}</span><b>{siteName(s.project)}</b><span className="cb-dim">{s.env}</span><span className="cb-live-state">{stateText(s, mode)}</span></li>)}
          </ul>
          {needsDeploy && mode !== 'instant' ? <div className="cb-actions"><GlyphBtn label="Open Sites to Deploy" href="#/command/sites">{g(OPEN, 15)}</GlyphBtn></div> : null}
        </>
      ) : null}
      {liveErr ? <p className="cb-note" role="alert">{liveErr}</p> : null}
      <ConfirmDialog open={ending} title="End the guest code now?" confirmLabel="End Now" danger
        body="The guest code stops working as soon as each site has its next deployment (the time is moved to the past on every Pages project, and the Keychain copy is removed)."
        onConfirm={() => void end()} onCancel={() => setEnding(false)} />
    </div>
  );
}

function Pins() {
  const { o, err, shown, busy, reveal, act, setErr, load } = useSitePin();
  const [confirm, setConfirm] = useState(false);
  const pushes = o?.state.pushes ?? [];
  const failed = pushes.filter((p) => !p.ok).length;
  const guest = o?.guest;
  return (
    <Tile title="Pins" glyph={g(KEY, 17, 'var(--sf-amber, var(--warn))')} tint="var(--sf-amber, var(--warn))" className="cb-pins"
      aside={failed ? <Badge tone="error" dot>{failed} push failed</Badge> : null}>
      <PinRow label="Site PIN" hasIt={!!o?.hasPin} shown={shown?.which === 'site'} pin={shown?.which === 'site' ? shown.pin : undefined} busy={busy !== ''} onShow={() => reveal('site')} />
      {guest?.has ? <PinRow label="Guest Code" hasIt shown={shown?.which === 'guest'} pin={shown?.which === 'guest' ? shown.pin : undefined} busy={busy !== ''} onShow={() => reveal('guest')} note={`until ${whenText(guest.expires)}`} /> : null}
      <p className="cb-note" role={err ? 'alert' : undefined}>{err ? err : o ? (o.state.at ? `Last ${o.state.action} ${whenText(o.state.at)}.` : 'No PIN pushed from this Mac yet.') : 'Looking…'}</p>
      <GuestCode expires={guest?.expires ?? o?.state.guestExpires ?? null} onChanged={() => void load()} err={setErr} />
      <div className="cb-actions">
        <GlyphBtn label={busy === 'reset' ? 'Making a New PIN…' : 'Make a New PIN'} onClick={() => setConfirm(true)} busy={busy !== ''}>{g(PLUS, 15)}</GlyphBtn>
        {failed > 0 ? <GlyphBtn label="Push Again" onClick={() => void act('push')} busy={busy !== ''}><Glyph name="rise" size={16} /></GlyphBtn> : null}
      </div>
      <ConfirmDialog open={confirm} title="Reset the site PIN?" confirmLabel="Reset PIN" danger
        body="A new random 4-digit PIN goes into the Keychain (the old one is kept as ozo-site-pin-previous), and its hash goes to every Pages project, production and preview. Everyone who is signed in to those sites has to type the new PIN."
        onConfirm={() => { setConfirm(false); void act('reset'); }} onCancel={() => setConfirm(false)} />
    </Tile>
  );
}

function Needs() {
  const { v, err } = useLoad(useCallback(() => get<{ needs: Need[] }>('/api/command/needs'), []), 10_000);
  const n = v?.needs ?? [];
  const row = (x: Need) => <li key={x.id} data-tone={x.tone}><b>{x.title}</b><span className="cb-dim">{x.detail}</span></li>;
  return (
    <Tile title="Needs You" glyph={<Glyph name="star" size={17} />} tint="var(--sf-pink, var(--warn))" big={v ? n.length : err ? '—' : '…'} className="cb-needs">
      <ul className="cb-needlist">{n.slice(0, 3).map(row)}</ul>
      {n.length > 3 && <Collapsible title="Show the Rest" storageKey="cb-needs-rest" meta={<span className="cb-dim">{n.length - 3} more</span>}><ul className="cb-needlist">{n.slice(3).map(row)}</ul></Collapsible>}
      {v && !n.length && <p className="cb-note">Nothing needs you right now.</p>}
    </Tile>
  );
}

function Deploys() {
  const { v, err } = useLoad<SitesOverview>(loadSites);
  const live = v?.sites.filter((s) => s.live) ?? [];
  const waiting = v?.status.running?.waiting ? 1 : 0;
  return (
    <Tile title="Deploys" glyph={<Glyph name="grid" size={17} />} tint="var(--sf-amber, var(--warn))" big={v ? waiting : err ? '—' : '…'} className="cb-deploys"
      aside={waiting ? <Badge tone="warn" dot>Waiting for your yes</Badge> : null}>
      <p className="cb-note">Waiting for your yes. {live.length} Pages sites.</p>
      {live.length > 0 && <Collapsible title="Sites" storageKey="cb-deploys-sites" meta={<span className="cb-dim">{live.length}</span>}>
        <ul className="cb-sites">{live.map((s) => <li key={s.id}><span className="cb-site">{s.id}</span><span className="cb-dim">{s.repo.behind ? `${s.repo.behind} behind` : 'Up to date'}</span></li>)}</ul>
      </Collapsible>}
      <div className="cb-actions"><GlyphBtn label="Open Sites" href="#/command/sites">{g(OPEN, 15)}</GlyphBtn></div>
    </Tile>
  );
}

function Baton() {
  const { v, err } = useLoad<BatonOverview>(loadBaton);
  const ok = v && v.data !== 'missing';
  return (
    <Tile title="Baton" glyph={<Glyph name="bolt" size={17} />} tint="var(--sf-pink, var(--warn))" big={ok ? v.counts.waiting ?? 0 : err ? '—' : '…'} className="cb-baton">
      <p className="cb-note">{ok ? `Waiting on you, of ${v.issues.length} jobs.` : v ? (v.why ?? 'Could not read baton.') : err ? 'Could not ask.' : 'Checking…'}</p>
      <div className="cb-actions"><GlyphBtn label="Open Baton" href="#/command/baton">{g(OPEN, 15)}</GlyphBtn></div>
    </Tile>
  );
}

function Designs({ b }: { b: BoardData | null }) {
  return (
    <Tile title="Designs" glyph={<Glyph name="shard" size={17} />} tint="var(--sf-violet, var(--info))" big={b ? (b.designs.data === 'ok' ? b.designs.waiting : '—') : '…'} className="cb-designs">
      <p className="cb-note">Design passes waiting on a pick.</p>
      <div className="cb-actions"><GlyphBtn label="Open Designs" href={DESIGN_URL} external>{g(OPEN, 15)}</GlyphBtn></div>
    </Tile>
  );
}

function GoTo() {
  const places = visibleTabs(RAIL_MAP, { dev: __OZO_DEV__, station: __OZO_STATION__ }).filter((p) => p.to && !p.soon && p.id !== 'command');
  return (
    <Tile title="Go To" glyph={<Glyph name="ring" size={17} />} className="cb-go">
      <nav className="cb-places" aria-label="Go to">
        {places.map((p) => <GlyphBtn key={p.id} label={p.title} href={`#${p.to}`}><Glyph name={p.glyph ?? 'dot'} size={17} /></GlyphBtn>)}
      </nav>
    </Tile>
  );
}

export default function Board() {
  const foilOn = useHoloPrefs().all.enabled;
  const { v: b } = useLoad<BoardData>(useCallback(() => get<BoardData>('/api/command-board'), []));
  return (
    <div className="cb-wrap">
      <div className="cb-bar">
        <GlyphBtn label="Tune Holo Foil" href="#/preferences/look"><Glyph name="wave" size={16} /></GlyphBtn>
        <IconButton size="sm" className="cb-gbtn" aria-label="Holo Foil (Experimental)" title={`Holo Foil (Experimental): ${foilOn ? 'on' : 'off'}`} pressed={foilOn} onClick={() => holo.set(null, { enabled: !foilOn })}>
          <FlaskIcon size={15} />
        </IconButton>
      </div>
      <div className="cb-board">
        <VoiceCard />
        <Fingerprint b={b} />
        <SignIn />
        <Pins />
        <Needs />
        <Deploys />
        <Baton />
        <Designs b={b} />
        <GoTo />
      </div>
    </div>
  );
}
