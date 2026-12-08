// #/command/baton: the agents' job queue (viviv-io/baton) at a glance. Waiting on you first (issues labelled
// waiting-on-owner, with the question from the latest comment), then the board by state, the machines (what each holds,
// its last hand-off, how long it has been quiet) and the hand-offs, newest first. Filters by agent, host and repo, and a
// search. Read only, except two changes behind maia-ui's ChangeConfirm: re-label (open ↔ waiting-on-owner, → done,
// which closes; done → open, which reopens) and add a comment. Controls are maia-ui's.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Badge, ChangeConfirm, ProgressRing, EmptyState, FoldGroup, GlassCard, LinkButton, PillButton, SearchField, Select, TextArea, type ChangeRow, PageFrame, timeAgo, shortAge } from 'maia-ui';
import { Roster } from './Roster';
import {
  canMove, STATUS_TONE, comment, COMMENT_MAX, filterIssues, groupByState, HANDOFF_TONE, load, privacyProblem, relabel, STATE_LABEL, STATE_TITLE, STATE_TONE,
  type AgentRow, type AgentSub, type Handoff, type Issue, type Machine, type Overview, type State,
} from './api';
import '../../command.css';
import '../sites/sites.css';
import '../cloudflare/cloudflare.css';
import './baton.css';

const DATA_TONE = { live: 'live', partial: 'warn', missing: 'error' } as const;
const BOARD: readonly State[] = ['open', 'claimed', 'blocked', 'waiting', 'done'];
interface Pending { title: string; summary: ReactNode; changes: ChangeRow[]; confirmLabel: string; busyLabel: string; text?: boolean; run: (text: string) => Promise<{ done: boolean; message: string }> }

function Chips({ i }: { i: Issue }) {
  return (
    <span className="si-row bt-chips">
      {i.agents.map((a) => <Badge key={`a-${a}`} tone="info">{a}</Badge>)}
      {i.hosts.map((h) => <Badge key={`h-${h}`} tone="neutral">{h === 'any' ? 'any host' : h}</Badge>)}
      {i.repos.map((r) => <Badge key={`r-${r}`} tone="neutral" variant="outline">{r}</Badge>)}
    </span>
  );
}

function Actions({ i, ask }: { i: Issue; ask: (p: Pending) => void }) {
  const move = (to: State, label: string) => ask({
    title: `${label}: #${i.number}`,
    summary: to === 'done' ? 'Labels it done and closes the issue on GitHub. It can be opened again from here.'
      : to === 'waiting' ? 'Agents leave issues labelled waiting-on-owner alone until you move them back.'
      : i.state === 'done' ? 'Reopens the issue and labels it open, so an agent can claim it again.' : 'Labels it open, so an agent can claim it again.',
    changes: [{ label: `#${i.number} ${i.title}`, from: STATE_LABEL[i.state], to: `${STATE_LABEL[to]}${to === 'done' ? ' (closed)' : i.state === 'done' ? ' (reopened)' : ''}` }],
    confirmLabel: label, busyLabel: 'Changing labels…',
    run: () => relabel(i.number, i.state, to),
  });
  const say = () => ask({
    title: `Comment on #${i.number}`, summary: <>Posts on the issue as you, through this Mac's <span className="mono">gh</span> login. baton holds no personal data: no names, paths, addresses or keys.</>,
    changes: [{ label: `#${i.number} comments`, from: String(i.comments), to: String(i.comments + 1) }],
    confirmLabel: 'Post the comment', busyLabel: 'Posting…', text: true,
    run: (t) => comment(i.number, t),
  });
  return (
    <span className="si-row bt-actions">
      <PillButton size="sm" onClick={say}>Comment…</PillButton>
      {canMove(i.state, 'open') && <PillButton size="sm" onClick={() => move('open', i.state === 'done' ? 'Reopen' : 'Back to open')}>{i.state === 'done' ? 'Reopen…' : 'Back to open…'}</PillButton>}
      {canMove(i.state, 'waiting') && <PillButton size="sm" onClick={() => move('waiting', 'Mark waiting on me')}>Waiting on me…</PillButton>}
      {canMove(i.state, 'done') && <PillButton size="sm" onClick={() => move('done', 'Mark done and close')}>Done…</PillButton>}
    </span>
  );
}

function IssueCard({ i, ask, now }: { i: Issue; ask: (p: Pending) => void; now: number }) {
  return (
    <article className="bt-issue" data-state={i.state}>
      <div className="bt-issue-head">
        <a className="bt-num mono" href={i.url} target="_blank" rel="noreferrer">#{i.number}</a>
        <a className="bt-title" href={i.url} target="_blank" rel="noreferrer">{i.title}</a>
      </div>
      <Chips i={i} />
      <div className="si-row bt-meta">
        <span className="faint" title={i.lastActivity}>{timeAgo(i.lastActivity, now)}</span>
        {i.comments ? <span className="faint">· {i.comments} comment{i.comments === 1 ? '' : 's'}</span> : null}
        {i.brief && <a className="bt-link" href={i.brief.url} target="_blank" rel="noreferrer">brief</a>}
      </div>
      <Actions i={i} ask={ask} />
    </article>
  );
}

function Waiting({ v, ask, now }: { v: Overview; ask: (p: Pending) => void; now: number }) {
  if (!v.waiting.length) return <p className="bt-clear si-small">Nothing in baton is waiting on you.</p>;
  return (
    <GlassCard variant="panel" className="bt-waiting">
      <div className="si-site-head"><h2>Waiting on you</h2><Badge tone="warn" dot>{v.waiting.length}</Badge></div>
      <ul className="bt-wlist">{v.waiting.map((i) => (
        <li key={i.number}>
          <div className="bt-issue-head">
            <a className="bt-num mono" href={i.url} target="_blank" rel="noreferrer">#{i.number}</a>
            <a className="bt-title" href={i.url} target="_blank" rel="noreferrer">{i.title}</a>
          </div>
          {i.question && <p className="bt-q">{i.question}</p>}
          <div className="si-row bt-meta"><Chips i={i} /><span className="faint">asked {timeAgo(i.lastComment?.at ?? i.lastActivity, now)}</span>{i.brief && <a className="bt-link" href={i.brief.url} target="_blank" rel="noreferrer">brief</a>}</div>
          <Actions i={i} ask={ask} />
        </li>
      ))}</ul>
    </GlassCard>
  );
}

function Step({ step, steps, label }: { step: number | null; steps: number | null; label: string }) {
  if (step === null || !steps) return <span className="faint bt-step">—</span>;
  return <span className="bt-step"><ProgressRing label={label} value={step / steps} size={18} glow={false} effects={false} display="" /><span className="mono">{step}/{steps}</span></span>;
}

function SubRow({ s, n }: { s: AgentSub; n: number }) {
  return (
    <li className="bt-arow bt-sub" data-stale={s.stale || undefined}>
      <span className="bt-astate"><Badge tone={s.stale ? 'warn' : STATUS_TONE[s.state]} dot>{s.stale ? 'stale' : s.state}</Badge></span>
      <span className="bt-who"><span className="faint" aria-hidden="true">└ </span><b>{s.kind}</b> <span className="faint">({s.model})</span></span>
      <Step step={s.step} steps={s.steps} label={`#${n} sub-session ${s.kind} step`} />
      <span className="bt-line">{s.line}</span>
      <span className="bt-age faint" title={s.at}>{shortAge(s.ageMin * 60_000)}{s.source === 'heartbeat' ? ' · live' : ''}</span>
    </li>
  );
}

function Agents({ rows }: { rows: AgentRow[] }) {
  return (
    <GlassCard variant="panel" className="bt-agents">
      <div className="si-site-head">
        <h2>Agents</h2>
        <span className="si-row">
          <Badge tone="live" dot>{rows.filter((r) => !r.stale && r.status === 'working').length} working</Badge>
          {rows.some((r) => r.stale) && <Badge tone="warn" dot>{rows.filter((r) => r.stale).length} stale</Badge>}
        </span>
      </div>
      {!rows.length ? <p className="faint si-small">No agent holds a job right now. Claimed jobs show here with their latest status line; quiet for 2 hours means stale.</p> : (
        <ul className="bt-alist">{rows.map((r) => (
          <li key={r.number} className="bt-agroup">
            <ul className="bt-alist">
              <li className="bt-arow" data-stale={r.stale || undefined}>
                <span className="bt-astate">{r.stale ? <Badge tone="warn" dot>stale</Badge> : r.status ? <Badge tone={STATUS_TONE[r.status]} dot>{r.status}</Badge> : <Badge tone="neutral">no status</Badge>}</span>
                <span className="bt-who"><b>{r.kind}</b>{r.model ? <span className="faint"> ({r.model})</span> : null} <Badge tone="neutral">{r.host.replace(/^host:/, '')}</Badge></span>
                <Step step={r.step} steps={r.steps} label={`#${r.number} step`} />
                <span className="bt-line"><a className="bt-num mono" href={r.url} target="_blank" rel="noreferrer">#{r.number}</a> {r.line ?? <span className="faint">{r.title} (claimed, no status line yet)</span>}</span>
                <span className="bt-age faint" title={r.at}>{shortAge(r.ageMin * 60_000)}{r.source === 'heartbeat' ? ' · live' : ''}</span>
              </li>
              {r.subs.map((s) => <SubRow key={`${s.kind}-${s.model}`} s={s} n={r.number} />)}
            </ul>
          </li>
        ))}</ul>
      )}
    </GlassCard>
  );
}

function Machines({ ms, now }: { ms: Machine[]; now: number }) {
  return (
    <div className="bt-machines">{ms.map((m) => (
      <GlassCard key={m.host} variant="panel" className="bt-machine">
        <div className="si-site-head">
          <h3>{m.name[0]!.toUpperCase() + m.name.slice(1)}</h3>
          {m.quietHours !== null ? <Badge tone="warn" dot>quiet for {m.quietHours} h</Badge> : m.lastMoved ? <Badge tone="live" dot>moved {timeAgo(m.lastMoved, now)}</Badge> : <Badge tone="neutral">nothing yet</Badge>}
        </div>
        <dl className="si-facts">
          <div className="si-fact"><dt>Holding</dt><dd>{m.claimed.length ? m.claimed.map((c) => <a key={c.number} className="bt-link" href={c.url} target="_blank" rel="noreferrer">#{c.number} {c.title}</a>) : <span className="faint">nothing claimed</span>}</dd></div>
          <div className="si-fact"><dt>Open for it</dt><dd>{m.open}</dd></div>
          <div className="si-fact"><dt>Last hand-off</dt><dd>{m.lastHandoff ? <span title={m.lastHandoff}>{timeAgo(m.lastHandoff, now)}</span> : <span className="faint">none yet</span>}</dd></div>
        </dl>
      </GlassCard>
    ))}</div>
  );
}

function Handoffs({ hs, now }: { hs: Handoff[]; now: number }) {
  if (!hs.length) return <EmptyState compact>No hand-offs yet.</EmptyState>;
  return (
    <ul className="si-hist">{hs.map((h) => (
      <li key={h.id} className="si-hrow">
        <span className="si-time" title={h.at}>{timeAgo(h.at, now)}</span>
        <div className="si-hmain">
          <span className="si-row">
            {h.state ? <Badge tone={HANDOFF_TONE[h.state]} dot>{h.state}</Badge> : <Badge tone="neutral">no state</Badge>}
            <a className="bt-title" href={h.url} target="_blank" rel="noreferrer">{h.title}</a>
            {h.issue && <span className="faint mono">#{h.issue}</span>}
            <span className="faint si-small">{h.source === 'file' ? 'file' : 'comment'}</span>
          </span>
          {h.summary && <span className="si-note dim si-small">{h.summary}</span>}
        </div>
      </li>
    ))}</ul>
  );
}

type View = 'live' | 'jobs' | 'handoffs';
const viewFromHash = (): View => (/^#\/command\/baton\/jobs\b/.test(location.hash) ? 'jobs' : /^#\/command\/baton\/handoffs\b/.test(location.hash) ? 'handoffs' : 'live');
const VIEW_TITLE: Record<View, string> = { live: 'Agents', jobs: 'Jobs', handoffs: 'Hand-offs' };

export default function Baton() {
  const [view, setView] = useState<View>(viewFromHash);
  useEffect(() => { const f = () => setView(viewFromHash()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const [v, setV] = useState<Overview | null>(null), [err, setErr] = useState('');
  const [agent, setAgent] = useState(''), [host, setHost] = useState(''), [repo, setRepo] = useState(''), [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<State, boolean>>({ open: true, claimed: true, blocked: true, waiting: true, done: false });
  const [pending, setPending] = useState<Pending | null>(null), [busy, setBusy] = useState(false), [cErr, setCErr] = useState(''), [text, setText] = useState('');
  const [note, setNote] = useState('');
  const reload = (fresh = false) => load({ fresh }).then((x) => { setV(x); setErr(''); }).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => {
    void reload();
    // Heartbeats land between GitHub reads: look again every 20 s while the page is shown (GitHub stays cached 60 s).
    const t = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, 20_000);
    return () => clearInterval(t);
  }, []);
  const now = v ? Date.parse(v.at) || Date.now() : Date.now();
  const shown = useMemo(() => (v ? filterIssues(v.issues, { agent: agent || undefined, host: host || undefined, repo: repo || undefined, q }) : []), [v, agent, host, repo, q]);
  const groups = useMemo(() => groupByState(shown), [shown]);
  const filtered = Boolean(agent || host || repo || q.trim());
  const ask = (p: Pending) => { setPending(p); setCErr(''); setText(''); };
  const confirm = async () => {
    if (!pending) return;
    if (pending.text) {
      if (!text.trim()) { setCErr('Write the comment first.'); return; }
      const p = privacyProblem(text);
      if (p) { setCErr(`baton holds no personal data, and this has ${p}. Say it another way.`); return; }
    }
    setBusy(true); setCErr('');
    const r = await pending.run(text.trim()).catch((e) => ({ done: false, message: String(e) }));
    setBusy(false);
    if (!r.done) { setCErr(r.message); return; }
    setPending(null); setNote(r.message);
    void reload(true);
  };
  const opts = (xs: string[], all: string) => [{ value: '', label: all }, ...xs.map((x) => ({ value: x, label: x }))];
  return (
    <div className="cc-page">
      <PageFrame title={VIEW_TITLE[view]} line={<>The agents' job queue: what's waiting on you, who holds what, and where each job stopped. Read through this Mac's <span className="mono">gh</span> login, kept for a minute. <a href="#/command">Back to the Command Center</a>.</>}
        actions={<>{v && <Badge tone={DATA_TONE[v.data]} dot title={v.why ?? undefined}>{v.data}</Badge>}{v && <LinkButton href={v.repoUrl} variant="pill" size="sm" external>GitHub</LinkButton>}<PillButton size="sm" onClick={() => void reload(true)}>Refresh</PillButton></>}>
        <div className="si-stack">
          {err && <EmptyState compact>{err}</EmptyState>}
          {!v && !err && <p className="faint">Asking GitHub…</p>}
          {v?.data === 'missing' && <EmptyState compact>{v.why}</EmptyState>}
          {note && <p className="cf-done si-small" role="status">{note} <button type="button" className="text-button" onClick={() => setNote('')}>Dismiss</button></p>}
          {v && v.data !== 'missing' && (
            <>
              {v.errors.length > 0 && <p className="cf-err si-small">Partly read: {v.errors.join(' · ')}</p>}
              {view === 'live' && <Roster v={v} now={now} />}
              {view === 'jobs' && <Waiting v={v} ask={ask} now={now} />}
              {view === 'jobs' && <section className="bt-section" aria-label="Board">
                <div className="bt-filters">
                  <SearchField value={q} onChange={setQ} placeholder="Search jobs" label="Search jobs" />
                  <Select label="Agent" value={agent} options={opts(v.facets.agents, 'Every agent')} onChange={setAgent} layout="bare" />
                  <Select label="Host" value={host} options={opts(v.facets.hosts, 'Every host')} onChange={setHost} layout="bare" />
                  <Select label="Repo" value={repo} options={opts(v.facets.repos, 'Every repo')} onChange={setRepo} layout="bare" />
                  {filtered && <PillButton size="sm" onClick={() => { setAgent(''); setHost(''); setRepo(''); setQ(''); }}>Clear</PillButton>}
                  <span className="faint si-small">{shown.length} of {v.issues.length}</span>
                </div>
                <div className="bt-board">{BOARD.map((s) => (
                  <FoldGroup key={s} className="bt-col" title={STATE_TITLE[s]} open={open[s]} onOpen={(o) => setOpen({ ...open, [s]: o })} meta={<Badge tone={STATE_TONE[s]} dot>{groups[s].length}</Badge>}>
                    {groups[s].length ? groups[s].map((i) => <IssueCard key={i.number} i={i} ask={ask} now={now} />) : <p className="faint si-small bt-none">{filtered ? 'None match.' : 'None.'}</p>}
                  </FoldGroup>
                ))}</div>
              </section>}
              {view === 'handoffs' && <section className="bt-section" aria-labelledby="bt-machines"><h2 id="bt-machines" className="bt-h2">Machines</h2><Machines ms={v.machines} now={now} /></section>}
              {view === 'handoffs' && <GlassCard variant="panel" className="si-history">
                <div className="si-site-head"><h2>Hand-offs</h2><span className="faint si-small">newest first · files in handoffs/ and hand-off comments</span></div>
                <Handoffs hs={v.handoffs} now={now} />
              </GlassCard>}
              <p className="faint si-small">Read {timeAgo(v.at)}; kept for 60 s. Changes run through this Mac's gh login after you confirm.</p>
            </>
          )}
        </div>
      </PageFrame>
      <ChangeConfirm open={!!pending} title={pending?.title ?? ''} summary={pending?.summary} changes={pending?.changes ?? []}
        confirmLabel={pending?.confirmLabel ?? 'Confirm'} busy={busy} busyLabel={pending?.busyLabel} error={cErr || undefined}
        onConfirm={() => void confirm()} onCancel={() => { if (!busy) setPending(null); }}>
        {pending?.text && <><TextArea label="Comment" value={text} onChange={(t) => setText(t.slice(0, COMMENT_MAX))} rows={5} placeholder="Go ahead with option B." /><p className="faint si-small">{text.length} / {COMMENT_MAX}</p></>}
      </ChangeConfirm>
    </div>
  );
}
