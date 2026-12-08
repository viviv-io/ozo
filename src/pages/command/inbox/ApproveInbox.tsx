// Approve inbox: one row per thing that needs the owner's yes, each with its own button and a confirm that names the
// exact hash (modules/inbox). Sticky at the top of the Command center; the rail shows its count. Agents never press these:
// every press is a click here, and the server checks it again (same-origin, nonce, owner).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Badge, ChangeConfirm, GlassCard, PillButton, PrimaryButton } from 'maia-ui';
import { loadInbox, onThisMac, press, shortHash, type Inbox, type Item } from './api';
import './inbox.css';

/** Poll quietly: no toast, no sound; the count is all that changes. */
export function useInbox(everyMs = 30_000) {
  const [v, setV] = useState<Inbox | null>(null), [err, setErr] = useState('');
  const reload = useCallback(() => loadInbox().then((o) => { setV(o); setErr(''); }, (e) => setErr(String(e?.message ?? e))), []);
  useEffect(() => { void reload(); const t = setInterval(() => void reload(), everyMs); return () => clearInterval(t); }, [reload, everyMs]);
  return { v, err, reload };
}

const KIND: Record<Item['kind'], string> = { deploy: 'Site', station: 'Nova', pr: 'Merge', decision: 'Decision', promote: 'Promote' };
interface Ask { item: Item; choice?: string; dry?: boolean }

function confirmFor(item: Item, choice?: string, dry = false): { title: string; summary: ReactNode; rows: { label: string; to: ReactNode }[]; label: string } {
  const a = item.action as Record<string, any>, h = <span className="mono">{shortHash(item.hash)}</span>;
  if (a.type === 'promote') {
    const name = String(a.repo).split('/')[1], list = a.commits as { hash: string; subject: string }[];
    return { title: dry ? `Dry run: promote ${name}` : `Promote dev to main: ${name}`,
      summary: dry ? 'Every check a real press makes (fresh fetch, fast-forward, viviv-io and UTC on every commit), then it stops. Nothing changes.'
        : 'main fast-forwards to dev’s tip and is pushed through Umbra. Stable apps rebuild from it, and the deploy pipeline builds main; each site still waits for its own Go live here.',
      label: dry ? 'Run the checks' : `Yes, promote ${shortHash(item.hash)}`,
      rows: [{ label: 'main now', to: <span className="mono">{shortHash(a.from)}</span> }, { label: 'main after', to: h },
        { label: `${a.total} commit${a.total === 1 ? '' : 's'}`, to: <ul className="ai-commits">{list.map((c) => <li key={c.hash}><span className="mono">{c.hash.slice(0, 7)}</span> {c.subject}</li>)}{a.total > list.length ? <li className="faint">and {a.total - list.length} older</li> : null}</ul> }] };
  }
  if (a.type === 'deploy') return { title: `Say yes before ${a.site} goes live`, summary: 'Only this press says yes, to exactly this build.', label: `Yes, go live at ${shortHash(item.hash)}`, rows: [{ label: 'Site', to: a.site }, { label: 'Commit', to: h }, { label: 'Dist', to: <span className="mono">{a.dist}</span> }, { label: 'Smoke', to: a.smoke }] };
  if (a.type === 'station') return a.op === 'switch'
    ? { title: 'Switch the Nova station', summary: <>The station goes off air for about 1 to 2 minutes while it moves.{a.live?.length ? <> It stops the live stream ({a.live.join(', ')}), which comes back only when you go live again.</> : null}</>, label: `Yes, switch at ${shortHash(item.hash)}`, rows: [{ label: 'Runs now', to: a.from ?? '?' }, { label: 'Will run', to: <>{a.to ?? '?'} · main {h}</> }] }
    : { title: 'Prepare the Nova station source', summary: 'Clones or updates the checkout and builds it. Nothing restarts and the stream keeps going.', label: `Yes, prepare ${shortHash(item.hash)}`, rows: [{ label: 'Main', to: h }] };
  if (a.type === 'pr') return { title: `Merge ${a.repo}#${a.number}`, summary: 'A fast-forward merge on main, pushed through Umbra (author viviv-io, UTC). Never the GitHub merge button.', label: `Yes, merge ${shortHash(item.hash)}`, rows: [{ label: 'Pull request', to: `${a.repo}#${a.number}` }, { label: 'Commit', to: h }, { label: 'Checks', to: a.checks }] };
  const c = (a.choices as { id: string; label: string; effect: string }[]).find((x) => x.id === choice);
  return { title: item.title, summary: c?.effect || 'Your pick is written to the records file for the agent to read.', label: `Yes: ${c?.label ?? ''}`, rows: [{ label: 'Your pick', to: c?.label ?? '' }, ...(item.hash ? [{ label: 'Commit', to: h }] : [])] };
}

function Row({ item, onAsk }: { item: Item; onAsk: (a: Ask) => void }) {
  const a = item.action as Record<string, any>;
  const phone = (a.type === 'station' || a.type === 'promote') && !onThisMac();
  const off = item.blocked ?? (phone ? `${a.type === 'promote' ? 'Promote dev' : 'Moving the station'} works only from this Mac (the server allows it from this Mac’s own page only).` : undefined);
  return (
    <li className="ai-row">
      <div className="ai-main">
        <div className="ai-head"><Badge tone={item.kind === 'decision' ? 'warn' : 'info'}>{KIND[item.kind]}</Badge><b>{item.title}</b>{item.hash && <span className="mono ai-hash">{shortHash(item.hash)}</span>}</div>
        {item.detail && <p className="ai-detail">{item.detail}</p>}
        {item.older ? <p className="ai-detail faint">{item.older} older build{item.older === 1 ? '' : 's'} folded under this one.</p> : null}
        {off && <p className="ai-detail ai-off">{off}</p>}
      </div>
      <div className="ai-act">
        {a.type === 'decision'
          ? (a.choices as { id: string; label: string }[]).map((c, i) => (i === 0 ? <PrimaryButton key={c.id} size="sm" onClick={() => onAsk({ item, choice: c.id })}>{c.label}</PrimaryButton> : <PillButton key={c.id} size="sm" onClick={() => onAsk({ item, choice: c.id })}>{c.label}</PillButton>))
          : a.type === 'promote'
            ? <><PillButton size="sm" disabled={!!off} title={off} onClick={() => onAsk({ item, dry: true })}>Dry run</PillButton><PrimaryButton size="sm" disabled={!!off} title={off} onClick={() => onAsk({ item })}>Promote dev</PrimaryButton></>
            : <PrimaryButton size="sm" disabled={!!off} title={off} onClick={() => onAsk({ item })}>{a.type === 'deploy' ? 'Approve and Go Live' : a.type === 'pr' ? 'Merge' : a.op === 'switch' ? 'Switch' : 'Prepare'}</PrimaryButton>}
      </div>
    </li>
  );
}

export default function ApproveInbox() {
  const { v, err, reload } = useInbox();
  const [ask, setAsk] = useState<Ask | null>(null), [busy, setBusy] = useState(false), [cErr, setCErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null);
  const go = async () => {
    if (!ask) return;
    setBusy(true); setCErr(null);
    const r = await press(ask.item, ask.choice, ask.dry);
    setBusy(false);
    if (r.ok) { setAsk(null); setNote(r.message); void reload(); } else { setCErr(r.message); void reload(); }
  };
  const c = ask ? confirmFor(ask.item, ask.choice, ask.dry) : null;
  const n = v?.count ?? 0;
  return (
    <section className="ai-bar" aria-label="Approve inbox" id="approve">
      <GlassCard variant="panel">
        <div className="ai-title"><h2>Approve{v ? ` (${n})` : ''}</h2>{err && <span className="faint">Could not read the inbox: {err}</span>}{v && !v.items.length && <span className="faint">Nothing waits for your yes.</span>}</div>
        {v?.stationNote && <p className="ai-detail faint">{v.stationNote}</p>}
        {note && <p className="ai-detail" role="status">{note}</p>}
        {v && v.items.length > 0 && <ul className="ai-list">{v.items.map((i) => <Row key={i.id} item={i} onAsk={(a) => { setCErr(null); setAsk(a); }} />)}</ul>}
      </GlassCard>
      {c && <ChangeConfirm open title={c.title} summary={c.summary} changes={c.rows} confirmLabel={c.label} busy={busy} busyLabel="Working…" error={cErr} onConfirm={go} onCancel={() => setAsk(null)} />}
    </section>
  );
}
