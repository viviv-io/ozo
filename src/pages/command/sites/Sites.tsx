// #/command/sites: ozo's live sites. For each: the address, what's live (commit, Pages deployment, when, dist hash,
// maia-ui), the repo head and how far it is past the live commit, the gate (PIN, owner sign-in, the guest code's
// expiry as a date only) and a health dot from one cheap HEAD. Then the deploy pipeline (live while it runs) and every
// deploy, newest first, never hidden. Read only: it deploys nothing and holds no secret. Controls are maia-ui's.
import { useEffect, useRef, useState } from 'react';
import { Badge, Collapsible, CopyButton, EmptyState, GlassCard, LinkButton, PillButton, Tabs } from 'maia-ui';
import { Page } from '../../../ui/bits';
import Approve, { hostOf } from './Approve';
import { Attention, CardActions, GatePrompt, SitePreview } from './SiteCards';
import { age, behindText, CHECKS, grams, load, loadStatus, pollMs, refusal, splitWaiting, stateTone, TITLES, when, type Awaiting, type Overview, type Row, type Run, type Site, type Status } from './api';
import '../../command.css';
import './sites.css';

const title = (id: string) => TITLES[id] ?? id;
const HEALTH: Record<string, string> = { gated: 'Up, behind the gate', up: 'Up', down: 'Down', unknown: 'Not checked' };

function Fact({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="si-fact"><dt>{k}</dt><dd>{children}</dd></div>;
}

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`);
const secs = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s` : `${Math.round(ms / 1000)} s`);
const trend = (t: number) => `${t >= 0 ? '+' : ''}${t}%`;
/** The redeploy pipeline (deploy-pipeline): bundle and build stats, and previews waiting for the owner's yes with
 *  the exact approve command to copy (nothing here deploys). */
/** One waiting build: when it was built, how long ago, its commit's subject, its smoke state, and (only when it can go live) Approve.
 *  A build whose smoke did not pass, or that a newer one replaced, is greyed with the reason. */
function WaitingRow({ a, site, address, onDone, latest }: { a: Awaiting; site: string; address: string | null; onDone?: () => void; latest: boolean }) {
  const why = refusal(a);
  return (
    <div className={`si-wait-row${why ? ' is-off' : ''}${latest ? ' is-latest' : ''}`}>
      <span className="si-row">
        {latest ? <Badge tone="info" dot>Latest</Badge> : null}
        <span className="si-when">{when(a.at) || 'time unknown'}</span>
        <span className="faint">{a.at ? `built ${age(a.at)}` : ''}</span>
        <Badge tone={stateTone(a.smoke)} dot>smoke {a.smoke || 'not run'}</Badge>
        <a className="mono" href={a.url} target="_blank" rel="noreferrer">{a.commit}</a>
        {a.summary ? <span className="faint">{a.summary.split(' · ').slice(1).join(' · ')}</span> : null}
      </span>
      {a.subject ? <span className="si-subject">{a.subject}</span> : null}
      <span className="si-row">
        <CopyButton text={a.approve} label="Copy approve command" doneLabel="Copied" />
      </span>
      <Approve site={site} host={hostOf(address, site)} address={address} a={a} onDone={onDone} />   {/* shows why when it cannot go live */}
    </div>
  );
}
function Waiting({ p, site, address, onDone }: { p: NonNullable<Site['pipeline']>; site: string; address: string | null; onDone?: () => void }) {
  const { latest, older } = splitWaiting(p.awaiting);
  if (!latest) return null;
  return (
    <Fact k="Waiting for your yes">
      <WaitingRow a={latest} site={site} address={address} onDone={onDone} latest />
      {older.length > 0 && <Collapsible title={`Older builds (${older.length})`} storageKey={`si-older-${site}`}>{older.map((a) => <WaitingRow key={`${a.commit}-${a.dist}`} a={a} site={site} address={address} onDone={onDone} latest={false} />)}</Collapsible>}
    </Fact>
  );
}

function PipelineFacts({ p, site, address, onDone }: { p: NonNullable<Site['pipeline']>; site: string; address: string | null; onDone?: () => void }) {
  return (
    <dl className="si-facts">
      {p.gzip && <Fact k="Bundle (gz)"><span className="si-row"><span className="mono">{kb(p.gzip.last)}</span><span className="faint">median {kb(p.gzip.median)}, p90 {kb(p.gzip.p90)}, trend {trend(p.gzip.trendPct)} over {p.gzip.n}</span>{p.gzip.n > 1 && p.gzip.trendPct > 10 ? <Badge tone="warn" dot>growing</Badge> : null}</span></Fact>}
      {p.build && <Fact k="Build time"><span className="si-row"><span className="mono">{secs(p.build.last)}</span><span className="faint">median {secs(p.build.median)}, p90 {secs(p.build.p90)}, trend {trend(p.build.trendPct)}</span></span></Fact>}
      {p.error && <Fact k="Pipeline"><Badge tone="error" dot>{p.error}</Badge></Fact>}
      <Waiting p={p} site={site} address={address} onDone={onDone} />
    </dl>
  );
}

function SiteCard({ s, onHistory }: { s: Site; onHistory: (id: string) => void }) {
  const l = s.live;
  const [prev, setPrev] = useState(false);
  const behind = behindText(s.repo.behind);
  return (
    <GlassCard variant="panel" className="si-site">
      <span id={`site-${s.id}`} className="si-anchor" />
      <header className="si-site-head">
        <div className="si-min">
          <h2>{title(s.id)} <span className="faint mono si-id">{s.id}</span></h2>
          {s.address ? <a className="mono si-addr" href={s.address} target="_blank" rel="noreferrer">{s.address.replace(/^https:\/\//, '')}</a> : <span className="faint">No address yet</span>}
        </div>
        <Badge tone={stateTone(s.health.state)} dot title={s.health.at ? `Checked ${when(s.health.at)}${s.health.ms !== null ? `, ${s.health.ms} ms` : ''}` : undefined}>
          {HEALTH[s.health.state]}{s.health.code ? ` · ${s.health.code}` : ''}
        </Badge>
      </header>
      <CardActions id={s.id} open={prev} onPreview={() => setPrev(!prev)} onHistory={() => onHistory(s.id)} />
      {prev && <SitePreview id={s.id} />}
      {!l ? <EmptyState compact>No production deploy in the records yet.</EmptyState> : (
        <dl className="si-facts">
          <Fact k="Live commit"><span className="mono">{l.commit ?? '—'}</span></Fact>
          <Fact k="Deployment"><span className="mono">{l.deploymentId ?? '—'}</span></Fact>
          <Fact k="Deployed">{when(l.at, l.approx)}{l.approvedBy ? <span className="faint">, yes from {l.approvedBy}</span> : null}</Fact>
          <Fact k="maia-ui"><span className="mono si-wrap">{l.maiaUi ?? '—'}</span></Fact>
          <Fact k="Dist sha256">{l.distSha256 ? <span className="si-row"><span className="mono" title={l.distSha256}>{l.distSha256.slice(0, 12)}…</span><CopyButton text={l.distSha256} label="Copy" doneLabel="Copied" /></span> : '—'}</Fact>
          <Fact k="Smoke">{l.smoke ? <span className="si-row"><Badge tone={stateTone(l.smoke.result)} dot>{l.smoke.result}</Badge>{l.carbon?.gramsFirst !== null && l.carbon?.gramsFirst !== undefined ? <span className="faint">{grams(l.carbon.gramsFirst)} CO₂e first visit</span> : null}</span> : <span className="faint">not yet</span>}</Fact>
        </dl>
      )}
      {s.pipeline && <PipelineFacts p={s.pipeline} site={s.id} address={s.address} />}
      <div className="si-row si-badges">
        {behind ? <Badge tone={s.repo.behind ? 'warn' : 'neutral'} dot title={`${s.repo.name ?? ''} head ${s.repo.head ?? ''}${s.repo.path ? `, counting ${s.repo.path} only` : ''}`}>{behind}</Badge>
          : <Badge tone="neutral" title={s.repo.why}>Repo: {s.repo.why || 'unknown'}</Badge>}
        {s.repo.head && <span className="faint si-small">head <span className="mono">{s.repo.head}</span>{s.repo.path ? <> ({s.repo.path})</> : null}</span>}
      </div>
      <div className="si-row si-badges" aria-label="Gate">
        <Badge tone={stateTone(s.gate.pin)} dot>PIN {s.gate.pin}</Badge>
        <Badge tone={stateTone(s.gate.owner)} dot>Owner sign-in {s.gate.owner}</Badge>
        <Badge tone={s.gate.guestExpired ? 'warn' : 'neutral'}>Guest code {s.gate.guestExpires ? `${s.gate.guestExpired ? 'expired' : 'expires'} ${s.gate.guestExpires}` : 'expiry unknown'}</Badge>
      </div>
    </GlassCard>
  );
}

function Steps({ run }: { run: Run }) {
  return (
    <ol className="si-steps">
      {run.steps.map((st, i) => (
        <li key={`${st.name}-${i}`} className={st.waiting ? 'is-waiting' : undefined}>
          <Badge tone={stateTone(st.waiting ? 'waiting' : st.state)} dot>{st.waiting ? 'waiting for your yes' : st.state}</Badge>
          <b>{st.name}</b>
          <span className="faint si-small">{when(st.at)}</span>
          {st.note && <span className={st.state === 'fail' ? 'si-fail-note' : 'faint si-small'}>{st.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function Pipeline({ status }: { status: Status | null }) {
  const run = status?.running, last = status?.last;
  return (
    <GlassCard variant="panel" className="si-pipe">
      <div className="si-site-head">
        <h2>Pipeline</h2>
        <span className="faint si-small">{run ? 'Checking every 3 s' : 'Checking every 30 s'}{status?.updatedAt ? `, updated ${when(status.updatedAt)}` : ''}</span>
      </div>
      {run ? (
        <>
          {run.waiting && <div className="si-wait" role="status"><b>Waiting for your yes:</b> {title(run.site)} {run.target} <span className="mono">{run.commit}</span>, step {run.waiting.name}.{run.waiting.note ? ` ${run.waiting.note}` : ''}</div>}
          <p className="si-small">Deploying <b>{title(run.site)}</b> ({run.target}) at <span className="mono">{run.commit}</span>, started {when(run.startedAt)}.</p>
          <Steps run={run} />
        </>
      ) : (
        <>
          <p className="faint si-small">No deploy running.</p>
          {last && <Collapsible title={`Last run: ${title(last.site)} ${last.target} ${last.commit}`} meta={<Badge tone={stateTone(last.step === 'done' ? 'pass' : last.step === 'failed' ? 'fail' : 'neutral')} dot>{last.step}</Badge>}><Steps run={last} /></Collapsible>}
        </>
      )}
    </GlassCard>
  );
}

function HistoryRow({ r }: { r: Row }) {
  if (r.kind === 'fail') {
    return (
      <li className="si-hrow is-fail">
        <span className="si-time">{when(r.at, r.approx)}</span>
        <div className="si-hmain">
          <div className="si-row"><Badge tone="error" dot>failed</Badge>{r.target && <Badge tone="neutral">{r.target}</Badge>}<span className="mono">{r.commit}</span>{r.step && <span className="faint si-small">at {r.step}</span>}</div>
          {r.note && <p className="si-fail-note">{r.note}</p>}
        </div>
      </li>
    );
  }
  if (r.kind === 'rollback') {
    return (
      <li className="si-hrow">
        <span className="si-time">{when(r.at, r.approx)}</span>
        <div className="si-hmain"><div className="si-row"><Badge tone="warn" dot>rolled back</Badge><Badge tone="neutral">{r.target}</Badge><span className="mono">{r.commit}</span><span className="faint si-small">to {r.deploymentId?.slice(0, 8)} by {r.by || 'the owner'}</span></div></div>
      </li>
    );
  }
  if (r.kind === 'smoke') {
    return (
      <li className="si-hrow">
        <span className="si-time">{when(r.at, r.approx)}</span>
        <div className="si-hmain"><div className="si-row"><Badge tone={stateTone(r.smoke?.result ?? '')} dot>smoke {r.smoke?.result}</Badge><span className="mono">{r.deploymentId}</span><span className="faint si-small">no deploy line for it</span></div></div>
      </li>
    );
  }
  return (
    <li className="si-hrow">
      <span className="si-time" title={r.approx ? 'Backfilled: the time is approximate' : undefined}>{when(r.at, r.approx)}</span>
      <div className="si-hmain">
        <div className="si-row">
          <Badge tone={r.target === 'production' ? 'live' : 'neutral'}>{r.target ?? '?'}</Badge>
          <span className="mono">{r.commit}</span>
          <span className="faint mono si-small">{r.deploymentId}</span>
          <span className="si-small">{r.approvedBy ? <>yes from {r.approvedBy}</> : <span className="faint">no approval needed</span>}</span>
        </div>
        <div className="si-row">
          {r.smoke ? <Badge tone={stateTone(r.smoke.result)} dot>smoke {r.smoke.result}</Badge> : <Badge tone="neutral">no smoke</Badge>}
          {CHECKS.map(([k, label]) => r.checks[k] ? <Badge key={k} tone={stateTone(r.checks[k]!)} variant="outline">{label} {r.checks[k]}</Badge> : null)}
          {grams(r.carbon?.gramsFirst) && <span className="faint si-small">{grams(r.carbon?.gramsFirst)} CO₂e</span>}
        </div>
        {r.smoke?.note && <p className="faint si-small si-note">{r.smoke.note}</p>}
      </div>
    </li>
  );
}

export default function Sites() {
  const [d, setD] = useState<Overview | null>(null), [err, setErr] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [tab, setTab] = useState('');
  const wasRunning = useRef(false);
  const reload = () => load().then((o) => { setD(o); setStatus(o.status); setErr(''); setTab((t) => t || o.sites.find((s) => o.history[s.id]?.length)?.id || ''); }).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => { void reload(); }, []);
  // The pipeline: every 3 s while a deploy runs, every 30 s otherwise; a finished run reloads the rest.
  useEffect(() => {
    if (!d) return;
    const t = window.setTimeout(() => {
      loadStatus().then((s) => {
        setStatus(s);
        if (wasRunning.current && !s.running) void reload();
        wasRunning.current = Boolean(s.running);
      }).catch(() => setStatus((x) => (x ? { ...x } : x)));
    }, pollMs(status));
    return () => clearTimeout(t);
  }, [d, status]);

  const ids = d ? d.sites.map((s) => s.id).filter((id) => d.history[id]?.length) : [];
  const rows = d?.history[tab] ?? [];
  return (
    <div className="cc-page">
      <Page title="Sites" line={<>What's live on each of ozo's sites, the deploy pipeline and every deploy, from the deploy records{d ? <> in <span className="mono si-wrap">{d.dir}</span></> : null}. Reading is free; going live asks for your press on a card first. <a href="#/command">Back to the Command Center</a>.</>}
        actions={<PillButton size="sm" onClick={() => void reload()}>Refresh</PillButton>}>
        <div className="si-stack">
          {err && <EmptyState compact>{err}</EmptyState>}
          {!d && !err && <p className="faint">Reading the records…</p>}
          <Pipeline status={status} />
          {d && <GatePrompt d={d} />}
          {d && <Attention d={d} />}
          {d && <div className="si-grid">{d.sites.map((s) => <SiteCard key={s.id} s={s} onHistory={(id) => { setTab(id); document.querySelector('.si-history')?.scrollIntoView({ block: 'start' }); }} />)}</div>}
          {d && (
            <GlassCard variant="panel" className="si-history">
              <div className="si-site-head">
                <h2>Deploy history</h2>
                <span className="faint si-small">Newest first. ≈ marks a backfilled row with an approximate time.</span>
              </div>
              {!ids.length ? <EmptyState compact>No deploys recorded yet.</EmptyState> : (
                <>
                  <div className="si-tabs"><Tabs label="Site" value={tab} tabs={ids.map((id) => ({ value: id, label: title(id), meta: d.history[id]!.length }))} onChange={setTab} /></div>
                  <ul className="si-hist">{rows.map((r, i) => <HistoryRow key={`${r.at}-${r.deploymentId ?? r.kind}-${i}`} r={r} />)}</ul>
                  {d.sites.find((s) => s.id === tab)?.address && <LinkButton href={d.sites.find((s) => s.id === tab)!.address!} external variant="pill" size="sm">Open {title(tab)}</LinkButton>}
                </>
              )}
            </GlassCard>
          )}
        </div>
      </Page>
    </div>
  );
}
