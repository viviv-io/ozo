// #/command/browser, the Browser place (design pass starfield-browser, A "Tab Rail" with C's "Preview Bench", picked 7 Dec
// 2026): a rail on the left (pinned pages, the pages docked in starfield's floating browser, and each site's preview with a
// status dot) that collapses to slim glyphs on an iPad and narrow widths, and in the main area a card per site preview:
// local and tailnet address with copy buttons, Start Preview and Stop, and a holographic QR code to open it on an iPhone
// or iPad. Starting a preview runs only the command the owner set in previews.json (modules/previews); nothing is
// invented. Inside the starfield Mac app a link opens in the floating browser, anywhere else in a new tab. Controls are maia-ui's.
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Badge, CopyButton, GlyphMark, GlassCard, IconButton, LinkButton, mountHoloQr, type GlyphPart } from 'maia-ui';
import { Page } from '../../../ui/bits';
import { get } from '../../../api';
import { grouped, type RailItem, type RailStore } from '../../../../modules/web-rail/model';
import type { Item } from '../../../../modules/previews';
import '../../command.css';
import './browser.css';

const P = (el: GlyphPart['el'], a: GlyphPart['a']): GlyphPart => ({ el, a });
const WEB: GlyphPart[] = [P('circle', { cx: 24, cy: 24, r: 15 }), P('path', { d: 'M9 24 H39 M24 9 C17 17 17 31 24 39 C31 31 31 17 24 9' })];
const PLAY: GlyphPart[] = [P('path', { d: 'M16 10 L38 24 L16 38 Z' })];
const STOP: GlyphPart[] = [P('rect', { x: 12, y: 12, width: 24, height: 24, rx: 5 })];
const OPEN: GlyphPart[] = [P('path', { d: 'M18 10 H38 V30' }), P('path', { d: 'M38 10 L12 36' })];
const PHONE: GlyphPart[] = [P('rect', { x: 14, y: 6, width: 20, height: 36, rx: 5 }), P('path', { d: 'M21 36 H27' })];
const PIN: GlyphPart[] = [P('path', { d: 'M18 8 H30 L28 22 L34 28 H14 L20 22 Z M24 28 V41' })];
const g = (parts: GlyphPart[], size = 15, tint = 'currentColor') => <GlyphMark parts={parts} size={size} tint={tint} look="line" />;

/** The pages that are always one click away (standing local services); the docked pages come from the shared rail file. */
const PINNED: { title: string; url: string }[] = [
  { title: 'viviv-docs', url: 'http://127.0.0.1:1112/' },
  { title: 'Design Queue', url: 'http://127.0.0.1:4377/' },
];

type Handler = { postMessage(m: unknown): void };
const app = (): Handler | undefined => (globalThis as { webkit?: { messageHandlers?: { starfieldSky?: Handler } } }).webkit?.messageHandlers?.starfieldSky;
const openIn = (url: string) => (e: MouseEvent) => { const h = app(); if (!h) return; e.preventDefault(); h.postMessage({ type: 'float', url }); };
const hostOf = (u: string) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } };

function Qr({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { const h = mountHoloQr(el, text, { size: 96, still, label: 'Code to open this preview on an iPhone or iPad' }); return () => h.destroy(); } catch { return; }
  }, [text]);
  return <div ref={ref} className="br-qr" />;
}

function Dot({ s }: { s: 'run' | 'off' | 'none' }) { return <span className="br-dot" data-s={s} aria-hidden="true" />; }

function RailLink({ label, sub, url, glyph, active, onClick }: { label: string; sub?: string; url?: string; glyph?: ReactNode; active?: boolean; onClick?: () => void }) {
  const inner = <>{glyph ?? g(WEB)}<span className="br-rl-text"><span>{label}</span>{sub ? <span className="faint">{sub}</span> : null}</span></>;
  return url
    ? <a className="br-rl" href={url} target="_blank" rel="noopener noreferrer" title={`${label} (${url})`} data-on={active || undefined} onClick={openIn(url)}>{inner}</a>
    : <button type="button" className="br-rl" title={label} data-on={active || undefined} onClick={onClick}>{inner}</button>;
}

function Rail({ docked, previews, sel, onSel }: { docked: RailItem[]; previews: Item[]; sel: string; onSel: (id: string) => void }) {
  const [more, setMore] = useState(false);
  const shown = more ? docked : docked.slice(0, 3);
  return (
    <nav className="br-rail" aria-label="Pages and previews">
      <h3 className="br-h">Pinned</h3>
      {PINNED.map((p) => <RailLink key={p.url} label={p.title} sub={hostOf(p.url)} url={p.url} glyph={g(PIN)} />)}
      <h3 className="br-h">Docked <span className="faint">{docked.length}</span></h3>
      {shown.map((d) => <RailLink key={d.id} label={d.title} sub={hostOf(d.url)} url={d.url} />)}
      {docked.length === 0 && <p className="faint br-none">Nothing docked yet.</p>}
      {docked.length > 3 && <button type="button" className="br-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fold' : `${docked.length - 3} more`}</button>}
      <h3 className="br-h">Previews <span className="faint">{previews.filter((p) => p.running).length} running</span></h3>
      {previews.map((p) => <RailLink key={p.id} label={p.title} active={sel === p.id} onClick={() => onSel(p.id)} glyph={<Dot s={!p.configured ? 'none' : p.running ? 'run' : 'off'} />} />)}
    </nav>
  );
}

function Card({ p, busy, onStart, onStop, selected }: { p: Item; busy: boolean; onStart: () => void; onStop: () => void; selected: boolean }) {
  return (
    <div id={`preview-${p.id}`} data-selected={selected || undefined} className="br-wrap"><GlassCard variant="panel" className="br-card">
      <header className="br-chead">
        <Dot s={!p.configured ? 'none' : p.running ? 'run' : 'off'} /><b>{p.title}</b>
        {p.port ? <span className="faint mono">:{p.port}</span> : null}
        <span className="br-sp"><Badge tone={!p.configured ? 'neutral' : p.running ? 'live' : 'warn'} dot>{!p.configured ? 'not set up' : p.running ? 'running' : 'stopped'}</Badge></span>
      </header>
      {!p.configured ? <p className="faint si-small">No preview command is set for this site. Add it to <span className="mono">~/.config/ozo/previews.json</span> (an id, a folder, a command list and a port).</p> : (
        <div className="br-body">
          {p.running && p.tailnet ? <Qr text={p.tailnet} /> : <div className="br-qr br-qr-empty">{p.running ? 'No tailnet name found' : 'Start to get a code'}</div>}
          <dl className="br-addr">
            <dt>Local</dt><dd className="mono">{p.local?.replace(/^https?:\/\//, '')}</dd><CopyButton text={p.local ?? ''} label="Copy" doneLabel="Copied" />
            <dt>Tailnet</dt><dd className="mono">{p.tailnet ? p.tailnet.replace(/^https?:\/\//, '') : <span className="faint">not found</span>}</dd>{p.tailnet ? <CopyButton text={p.tailnet} label="Copy" doneLabel="Copied" /> : <span />}
          </dl>
        </div>
      )}
      {p.configured && (
        <div className="br-actions">
          {p.running
            ? <IconButton size="sm" className="br-gbtn" aria-label={`Stop ${p.title}`} title={p.started ? 'Stop' : 'Only a preview started from here can be stopped from here'} disabled={busy || !p.started} onClick={onStop}>{g(STOP, 13)}</IconButton>
            : <button type="button" className="br-start" disabled={busy} aria-busy={busy} onClick={onStart}>{g(PLAY, 13)}Start Preview</button>}
          {p.running && p.local && <LinkButton href={p.local} variant="pill" size="sm" external className="br-gbtn" aria-label={`Open ${p.title}`} title="Open in a tab">{g(OPEN, 13)}</LinkButton>}
          {p.running && p.tailnet && <span className="faint br-hint">{g(PHONE, 13)} scan to open on a phone or iPad</span>}
        </div>
      )}
    </GlassCard></div>
  );
}

export default function Browser() {
  const [docked, setDocked] = useState<RailItem[]>([]);
  const [previews, setPreviews] = useState<Item[] | null>(null), [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null), [note, setNote] = useState(''), [sel, setSel] = useState('');
  const load = useCallback(() => {
    get<{ previews: Item[] }>('/api/previews').then((x) => { setPreviews(x.previews); setErr(''); }, (e) => setErr(String(e.message ?? e)));
    get<RailStore>('/api/web-rail').then((s) => setDocked(grouped(s).flatMap((x) => x.items)), () => {});
  }, []);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000); window.addEventListener('focus', load); return () => { clearInterval(t); window.removeEventListener('focus', load); }; }, [load]);
  const act = async (what: 'start' | 'stop', id: string) => {
    setBusy(id); setNote('');
    try {
      const r = await fetch(`/api/previews/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Previews': '1' }, body: JSON.stringify({ id }) });
      const j = await r.json().catch(() => ({})) as { done?: boolean; message?: string; error?: string };
      setNote(j.message ?? j.error ?? `HTTP ${r.status}`);
    } catch (e) { setNote(String((e as Error).message ?? e)); }
    setBusy(null); load(); setTimeout(load, 1500); setTimeout(load, 4000);
  };
  const pick = (id: string) => { setSel(id); document.getElementById(`preview-${id}`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  const running = (previews ?? []).filter((p) => p.running).length;
  return (
    <div className="cc-page">
      <Page title="Browser" line={<>Pages to keep close and a preview of each site before it is published. <a href="#/command">Back to the Command Center</a>.</>}
        actions={previews ? <Badge tone={running ? 'live' : 'neutral'} dot>{running} running</Badge> : undefined}>
        <div className="br-layout">
          <Rail docked={docked} previews={previews ?? []} sel={sel} onSel={pick} />
          <div className="br-main">
            {err && <p className="cf-err si-small">{err}</p>}
            {!previews && !err && <p className="faint">Looking for previews…</p>}
            {note && <p className="cf-done si-small" role="status">{note} <button type="button" className="text-button" onClick={() => setNote('')}>Dismiss</button></p>}
            <div className="br-bench">{(previews ?? []).map((p) => <Card key={p.id} p={p} selected={sel === p.id} busy={busy === p.id} onStart={() => void act('start', p.id)} onStop={() => void act('stop', p.id)} />)}</div>
          </div>
        </div>
      </Page>
    </div>
  );
}
