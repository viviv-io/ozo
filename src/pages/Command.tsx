// Command center: the project's cheat sheet, grouped by what you're doing, with "Needs you now" worked out live on top.
// Every command can be copied; a Run button appears only where the runner may run it (a tools.json tool, never an
// owner's, never one touching a Live set; a confirm for anything that makes files). Runs stream like the Tools page.
import { useEffect, useState, type ReactNode } from 'react';
import { emit, follow, get, post, stopJob, type Job } from '../api';
import { Empty } from '../ui/bits';
import { TierBadge, TierSelect, shows, useTier } from '../ui/tier';
import './command.css';
import { Collapsible, PillButton, PrimaryButton, ShareLink, toast, PageFrame, confirm, openHref, phoneUrl, useTailnet, JobLog } from 'maia-ui';
import { TransportChip } from '../../modules/transport/TransportChip';

type Change = 'read' | 'files' | 'live' | 'server';
interface Item { id: string; title: string; what: string; cmd: string; changes: Change; runsOn: string; url?: string; needs?: string; verified?: string; tool?: { name: string }; run: 'confirm' | 'direct' | null; why?: string }
interface Group { id: string; title: string; line: string; items: Item[] }
interface Sheet { missing?: boolean; file: string; root: string; python: string | null; labels: { changes: Record<Change, string> }; groups: Group[] }
interface Fix { item: string; title: string; cmd: string; values?: Record<string, string>; run?: 'confirm' | 'direct' | null; why?: string; changes?: Change; url?: string }
interface Need { id: string; tone: 'act' | 'look'; title: string; detail: string; fixes: Fix[]; list?: { text: string; sub?: string; fix?: Fix }[]; more?: number }
interface Svc { id: string; name: string; port: number; up: boolean }

const EVERY = 10_000;
const CHANGE_SHORT: Record<Change, string> = { read: 'Looks only', files: 'Makes files', live: 'Needs you in Live', server: 'Starts a server' };

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <PillButton size="sm" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => toast('Copy failed: select the command instead', 'error'))}>{done ? 'Copied' : 'Copy'}</PillButton>;
}

/** Runs an item through the server (which checks everything again) and shows its output here and in Runs. */
type RunFn = (id: string, title: string, mode: 'confirm' | 'direct', cmd: string, set?: string, changes?: Change) => Promise<void>;
function makeRun() {
  return async (onJob: (j: Job) => void, id: string, title: string, mode: 'confirm' | 'direct', cmd: string, set?: string, changes?: Change) => {
    try {
      if (mode === 'confirm' && !(await confirm({ title: `Run ${title}?`, body: <>{changes === 'read' ? 'This one only looks (it changes nothing), but its tool can make files, so ozo asks first.' : changes === 'server' ? 'This starts or stops something that keeps running.' : 'This makes or changes files in the project.'}<br /><br /><span className="mono">{cmd}</span></>, ok: 'Run' }))) return;
      const j = await post<Job>('/api/command/run', { id, set, confirmed: mode === 'confirm' });
      onJob(j); emit({ type: 'job', job: j });
    } catch (e) { toast((e as Error).message, 'error'); }
  };
}

function Cmd({ cmd, url, run, onRun }: { cmd: string; url?: string; run?: 'confirm' | 'direct' | null; onRun?: () => void }) {
  const host = useTailnet({ enabled: __OZO_DEV__ });
  const phone = phoneUrl(url, host);
  return (
    <div className="cc-cmd">
      <code className="mono">{cmd}</code>
      <div className="row">
        <Copy text={cmd} />
        {run && onRun && <PrimaryButton size="sm" onClick={onRun}>Run</PrimaryButton>}
        {url && <a className="outline-pill btn-sm" href={openHref(url, host)} target="_blank" rel="noreferrer">Open</a>}
      </div>
      {phone && <ShareLink compact url={phone} label="phone" />}
    </div>
  );
}

function NeedCard({ n, runIt, job }: { n: Need; runIt: RunFn; job: Job | null }) {
  const [all, setAll] = useState(false);
  const list = n.list ?? [];
  const shown = all ? list : list.slice(0, 6);
  return (
    <div className={`cc-need ${n.tone}`}>
      <div className="cc-need-head"><span className={`dot ${n.tone === 'act' ? 'failed' : 'running'}`} /><b>{n.title}</b></div>
      <p className="dim">{n.detail}</p>
      {n.fixes.map((f) => (
        <div key={f.item} className="cc-fix">
          <small className="faint">{f.title}</small>
          <Cmd cmd={f.cmd} url={f.url} run={f.run} onRun={() => runIt(f.item, f.title, f.run!, f.cmd, undefined, f.changes)} />
        </div>
      ))}
      {list.length > 0 && <ul className="cc-list">
        {shown.map((l, i) => (
          <li key={i}>
            <span>{l.text}{l.sub && <small className="faint"> · {l.sub}</small>}</span>
            {l.fix && <span className="row">
              <Copy text={l.fix.cmd} />
              {l.fix.run && <PillButton size="sm" title={l.fix.cmd} onClick={() => runIt(l.fix!.item, l.fix!.title, l.fix!.run!, l.fix!.cmd, l.fix!.values?.set, l.fix!.changes)}>{l.fix.changes === 'read' ? 'Look' : 'Run'}</PillButton>}
            </span>}
          </li>
        ))}
      </ul>}
      {(list.length > 6 || (n.more ?? 0) > 0) && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}${n.more ? ` (and ${n.more} older)` : ''}`}</button>}
      <JobLog job={job} follow={follow} onStop={stopJob} />
    </div>
  );
}

function ItemCard({ i, runIt, job, labels }: { i: Item; runIt: RunFn; job: Job | null; labels: Record<Change, string> }) {
  return (
    <div className="card stack cc-item" id={`cmd-${i.id}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>{i.title}</h3>
        <span className="row"><span className={`cc-change ${i.changes}`} title={labels[i.changes]}>{CHANGE_SHORT[i.changes]}</span><TierBadge tier={i.runsOn} /></span>
      </div>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>{i.what}</p>
      <Cmd cmd={i.cmd} url={i.url} run={i.run} onRun={() => runIt(i.id, i.title, i.run!, i.cmd, undefined, i.changes)} />
      {i.needs && <p className="cc-needs"><b>Needs you:</b> {i.needs}</p>}
      <small className="faint">{i.verified ? `Checked ${i.verified}.` : 'Not verified yet.'}{i.tool && !i.run && i.why ? ` ozo doesn't run it: ${i.why}.` : ''}</small>
      <JobLog job={job} follow={follow} onStop={stopJob} />
    </div>
  );
}

/** This page on the phone: its tailnet link with Copy and a QR code to scan. */
function PhoneLink() {
  const host = useTailnet({ enabled: __OZO_DEV__ });
  const url = phoneUrl(typeof location !== 'undefined' ? location.href : undefined, host) ?? (host && typeof location !== 'undefined' && location.hostname === host ? location.href : null);
  return url ? <section className="card cc-phone" aria-label="Open on your phone"><small className="faint">On your phone (tailnet only)</small><ShareLink url={url} label="Command Center" /></section> : null;
}

export default function Command({ cards, board }: { cards?: ReactNode; board?: ReactNode } = {}) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [needs, setNeeds] = useState<{ needs: Need[]; services: Svc[] } | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  useTier();
  useEffect(() => { get<Sheet>('/api/command').then(setSheet).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {
    const load = () => get<{ needs: Need[]; services: Svc[] }>('/api/command/needs').then(setNeeds).catch(() => {});
    load(); const t = setInterval(load, EVERY); return () => clearInterval(t);
  }, []);
  // A run is shown under the card it came from (keyed by item, or by need for a fix run from Needs you now).
  const runIt = makeRun();
  const runFrom = (key: string): RunFn => (...a) => runIt((j) => setJobs((m) => ({ ...m, [key]: j })), ...a);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (...s: (string | undefined)[]) => { const t = s.filter(Boolean).join(' ').toLowerCase(); return words.every((w) => t.includes(w)); };
  const groups = (sheet?.groups ?? []).map((g) => ({ ...g, items: g.items.filter((i) => shows(i.runsOn) && match(g.title, i.title, i.what, i.cmd, i.needs)) })).filter((g) => g.items.length);
  const needList = (needs?.needs ?? []).filter((n) => match(n.title, n.detail, ...(n.list ?? []).map((l) => `${l.text} ${l.sub ?? ''}`)));

  const nowSection = (
    <section className="card cc-now" aria-label="Needs you now">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Needs you now</h2>
          {needs && <span className="row cc-svcs">{needs.services.map((s) => <span key={s.id} className="cc-svc" title={`${s.name} on port ${s.port}: ${s.up ? 'running' : 'not running'}`}><span className={`dot ${s.up ? 'done' : ''}`} />{s.name}</span>)}</span>}
        </div>
        {!needs && <Empty>Looking…</Empty>}
        {needs && !needList.length && <Empty>{words.length ? 'Nothing here matches.' : 'Nothing needs you right now.'}</Empty>}
        <div className="cc-needs-grid">{needList.map((n) => <NeedCard key={n.id} n={n} runIt={runFrom(`need:${n.id}`)} job={jobs[`need:${n.id}`] ?? null} />)}</div>
      </section>
  );

  return (
    <div className="cc-page">
    <PageFrame title="Command Center" line={<>Every command you run here, by what you're doing, and what needs you now. Each works from any folder: copy it into Terminal, or press Run where ozo may run it.{sheet?.python ? <> Python is <span className="mono">{sheet.python}</span>.</> : null}</>}
      actions={<><TransportChip /><input className="inp cc-search" type="search" placeholder="Search commands" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search commands" autoFocus /><TierSelect /></>}>
      {err && <Empty>{err}</Empty>}
      {board}
      {cards && (board ? <Collapsible title="More Cards"><div className="cc-stack">{cards}</div></Collapsible> : <div className="cc-stack">{cards}</div>)}
      {!board && <PhoneLink />}
      {sheet?.missing && <Empty>This project has no command center file yet ({sheet.file}).</Empty>}

      {board ? <Collapsible title="All Needs and Fixes">{nowSection}</Collapsible> : nowSection}

      {sheet && !sheet.missing && <nav className="row cc-jump" aria-label="Groups">{groups.map((g) => <a key={g.id} className="outline-pill btn-sm rail-chip" href={`#/command`} onClick={(e) => { e.preventDefault(); document.getElementById(`grp-${g.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>{g.title} <small className="faint">{g.items.length}</small></a>)}</nav>}
      {groups.map((g) => (
        <div key={g.id} id={`grp-${g.id}`}>
          <div className="group-head"><b>{g.title}</b><span className="faint">{g.line}</span></div>
          <div className="grid wide">{g.items.map((i) => <ItemCard key={i.id} i={i} labels={sheet!.labels.changes} runIt={runFrom(i.id)} job={jobs[i.id] ?? null} />)}</div>
        </div>
      ))}
      {sheet && !sheet.missing && !groups.length && <Empty>No command matches “{q}”.</Empty>}
      {sheet && !sheet.missing && <p className="faint" style={{ fontSize: 12, marginTop: 18 }}>From <span className="mono">{sheet.file}</span>; the same list as a page to read is beside it (command-center.md).</p>}
    </PageFrame>
    </div>
  );
}
