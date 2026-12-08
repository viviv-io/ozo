// The Sites page's Site Cards pieces (design pass starfield-sites, C): a gate prompt, a Needs Attention list that opens to
// the rest, glyph actions on each card, and a Start Preview that shows a local and a tailnet address (the previews module
// behind the Browser place). Small glyph buttons, no words where a glyph will do.
import { useCallback, useEffect, useState } from 'react';
import { Badge, CopyButton, IconButton, LineGlyph, PillButton, PrimaryButton } from 'maia-ui';
import { get } from '../../../api';
import { attentionOf, type Item as Attn } from '../../../../modules/sites/attention';
import type { Item as PreviewItem } from '../../../../modules/previews';
import { refusal, type Overview } from './api';
import { hostOf } from './Approve';

/** The clear question before anything goes live: one line per build that can be approved right now. */
export function GatePrompt({ d }: { d: Overview }) {
  const rows = d.sites.flatMap((s) => (s.pipeline?.awaiting ?? []).filter((a) => !refusal(a)).map((a) => ({ s, a })));
  if (!rows.length) return null;
  return (
    <section className="si-gate" aria-label="Gate: builds waiting for your yes">
      {rows.map(({ s, a }) => (
        <div key={`${s.id}-${a.dist}`} className="si-gate-row">
          <span className="si-gate-t"><LineGlyph name="gate" size={20} tint="var(--warn, #ffd59a)" /><b>Say yes before {hostOf(s.address, s.id)} goes live</b></span>
          <span className="faint si-small">Build <span className="mono">{a.commit}</span> is waiting. The yes is a press on its card below, after the check. It is never given by voice or from a link.</span>
          <a className="si-gate-go" href={`#site-${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`site-${s.id}`)?.scrollIntoView({ block: 'center' }); }}>Go to the card</a>
        </div>
      ))}
    </section>
  );
}

/** What is failing now, three at first, the rest on request. */
export function Attention({ d, max = 3 }: { d: Overview; max?: number }) {
  const [all, setAll] = useState(false);
  const items = attentionOf(d);
  if (!items.length) return <p className="faint si-small" role="status">Nothing is failing in the records.</p>;
  const shown: Attn[] = all ? items : items.slice(0, max);
  return (
    <section className="si-attn" aria-label="Needs attention">
      <h2>Needs Attention <Badge tone="error" dot>{items.filter((i) => i.sev === 'bad').length} failing</Badge></h2>
      <ul>{shown.map((i) => <li key={i.id}><Badge tone={i.sev === 'bad' ? 'error' : 'warn'} dot>{i.kind}</Badge><span><b>{i.title}</b> <span className="faint">{i.detail}</span></span></li>)}</ul>
      {items.length > max && <PillButton size="sm" onClick={() => setAll(!all)}>{all ? 'Show Less' : `Show ${items.length - max} More`}</PillButton>}
    </section>
  );
}

/** Start Preview: a local server for the site, with its local and tailnet address. Uses the previews module. */
export function SitePreview({ id }: { id: string }) {
  const [p, setP] = useState<PreviewItem | null | undefined>(undefined), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const refresh = useCallback(() => get<{ previews: PreviewItem[] }>('/api/previews').then((x) => { setP(x.previews.find((q) => q.id === id) ?? null); setErr(''); }, (e) => { setP(null); setErr(String(e.message ?? e)); }), [id]);
  useEffect(() => { void refresh(); }, [refresh]);
  const act = async (what: 'start' | 'stop') => {
    setBusy(true);
    try {
      const r = await fetch(`/api/previews/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Previews': '1' }, body: JSON.stringify({ id }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setErr(j.error ?? `${r.status}`);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false); void refresh();
  };
  if (p === undefined) return <p className="faint si-small">Looking for a preview…</p>;
  if (!p || !p.configured) return <p className="faint si-small">{err || 'No preview command is set for this site. Add it to ~/.config/ozo/previews.json.'}</p>;
  return (
    <div className="si-prev" role="group" aria-label={`Preview of ${id}`}>
      <div className="si-row">
        <Badge tone={p.running ? 'live' : 'neutral'} dot>{p.running ? 'running' : 'stopped'}</Badge>
        {p.running ? <PillButton size="sm" disabled={busy} onClick={() => void act('stop')}>Stop</PillButton>
          : <PrimaryButton size="sm" disabled={busy} onClick={() => void act('start')}><span className="si-btn"><LineGlyph name="play" size={13} />Start Preview</span></PrimaryButton>}
      </div>
      {p.running ? (
        <dl className="si-paddr">
          {p.local && <><dt>Local</dt><dd className="mono">{p.local}</dd><CopyButton text={p.local} label="Copy" ariaLabel="Copy the local address" /></>}
          {p.tailnet && <><dt>Tailnet</dt><dd className="mono">{p.tailnet}</dd><CopyButton text={p.tailnet} label="Copy" ariaLabel="Copy the tailnet address" /></>}
        </dl>
      ) : <p className="faint si-small">Starts the site on this Mac so it can be seen before it is published. Tailnet only, never public.</p>}
      {err && <p className="si-fail-note" role="alert">{err}</p>}
    </div>
  );
}

/** The glyph actions on a card: Preview (opens the preview panel), Cloudflare, Deploy history. */
export function CardActions({ id, open, onPreview, onHistory }: { id: string; open: boolean; onPreview: () => void; onHistory: () => void }) {
  return (
    <div className="si-row si-acts" role="group" aria-label={`${id} actions`}>
      <IconButton aria-label={`Preview ${id}`} title="Start Preview" size="sm" pressed={open} onClick={onPreview}><LineGlyph name="eye" size={15} /></IconButton>
      <IconButton aria-label={`Cloudflare for ${id}`} title="Cloudflare" size="sm" onClick={() => { location.hash = '#/command/cloudflare'; }}><LineGlyph name="cloud" size={15} /></IconButton>
      <IconButton aria-label={`Deploy history of ${id}`} title="Deploy history" size="sm" onClick={onHistory}><LineGlyph name="clock" size={15} /></IconButton>
    </div>
  );
}
