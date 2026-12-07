// Progress (dev build only): what is in progress right now, at a glance, refreshed every few seconds.
// Agents at work with their plan share, the latest merges, the checklist, engines, the latest songs and what waits on you.
import { useEffect, useState } from 'react';
import { get } from '../api';
import { Empty, Page, Play } from '../ui/bits';
import './progress.css';

interface Agent { kind: 'session' | 'subagent'; id: string; name: string; mtime: number; started: number | null; activeMin: number; share: number; model: string; replies: number }
interface Section { name: string; done: number; building: number; total: number; open: { state: 'building' | 'todo'; text: string }[] }
interface Data {
  made: number;
  agents: { running: Agent[]; recent: Agent[]; sessions: number; subagents: number; folders: number };
  merges: { h: string; at: number; slug: string; subject: string }[];
  checklist: { file: string; sections: Section[] } | null;
  engines: { id: string; name: string; what: string; status: string; owner: string }[];
  songs: { name: string; modified: number; key: string; bpm: number | null; feel: string; preview: string | null; notes: boolean; provenance: { models: string[]; scripts: number; samples: number; yours: number } | null }[];
  waiting: { from: string; items: string[] } | null;
}

const EVERY = 5000;
const ago = (t: number | null, now: number) => {
  if (!t) return '—';
  const s = Math.max(0, now - t);
  return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
const mins = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
const shortModel = (m: string) => m.replace(/^claude-/, '').replace(/-\d{8}$/, '');
const ENGINE_DOT: Record<string, string> = { building: 'running', ready: 'done', planned: '', external: 'stopped' };

function AgentRow({ a, now, live }: { a: Agent; now: number; live: boolean }) {
  return (
    <div className="pg-agent">
      <span className={`dot ${live ? 'running' : 'done'}`} />
      <div className="pg-agent-name" title={a.name}>{a.name}<small className="faint">{a.kind === 'session' ? 'session' : 'subagent'} · {shortModel(a.model)}</small></div>
      <div className="pg-num" title="Time spent working (gaps over five minutes not counted)">{mins(a.activeMin)}<small>active</small></div>
      <div className="pg-num" title={a.started ? new Date(a.started * 1000).toLocaleString() : ''}>{ago(a.started, now)}<small>started</small></div>
      <div className="pg-num">{ago(a.mtime, now)}<small>last activity</small></div>
      <div className="pg-share" title={`${a.share}% of plan usage across these transcripts (a guide, not a meter)`}><i style={{ width: `${Math.min(100, a.share)}%` }} /><span>{a.share}%</span></div>
    </div>
  );
}

/** At a glance: what is in progress right now. */
export default function Progress() {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState('');
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => {
    let live = true;
    const load = () => get<Data>('/api/progress').then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(String(e.message ?? e)));
    load();
    const t = setInterval(load, EVERY), c = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => { live = false; clearInterval(t); clearInterval(c); };
  }, []);
  if (!data) return <Page title="Progress">{error ? <Empty>{error}</Empty> : <Empty>Reading transcripts, merges and the checklist…</Empty>}</Page>;

  const { agents, checklist } = data;
  const done = checklist?.sections.reduce((a, s) => a + s.done, 0) ?? 0, total = checklist?.sections.reduce((a, s) => a + s.total, 0) ?? 0;
  const today = data.merges.filter((m) => now - m.at < 86400).length;
  const building = data.engines.filter((e) => e.status === 'building').length;
  const inWork = checklist?.sections.filter((s) => s.building).sort((a, b) => b.building - a.building) ?? [];
  return (
    <Page title="Progress" line={<>What is in progress right now. Dev build only. <span className="faint">Updated {ago(data.made, now)}{error && ` · ${error}`}</span></>}>
      <div className="pg-stats">
        <div className="card"><div className="stat"><span className={`dot ${agents.running.length ? 'running' : ''}`} />{agents.running.length}<small>agents at work now</small></div></div>
        <div className="card"><div className="stat">{today}<small>merges on main today</small></div></div>
        <div className="card"><div className="stat">{total ? Math.round((100 * done) / total) : 0}%<small>checklist done ({done} of {total})</small></div></div>
        <div className="card"><div className="stat">{building}<small>engines building</small></div></div>
      </div>

      <div className="card">
        <h3>In progress now</h3>
        {agents.running.map((a) => <AgentRow key={a.id} a={a} now={now} live />)}
        {!agents.running.length && <Empty>No agent has written in the last five minutes.</Empty>}
        {agents.recent.length > 0 && <>
          <div className="pg-sub">Finished or quiet in the last hour</div>
          {agents.recent.map((a) => <AgentRow key={a.id} a={a} now={now} live={false} />)}
        </>}
        <p className="faint pg-foot">{agents.sessions} sessions and {agents.subagents} subagents in {agents.folders} transcript folder{agents.folders === 1 ? '' : 's'}. Share = this run’s part of all plan usage they record (out + new input ÷ 5 + cached input ÷ 50); a guide, not a meter. Only token counts and task names are read.</p>
      </div>

      <div className="pg-cols">
        <div className="card">
          <h3>Recent work</h3>
          {data.merges.map((m) => (
            <div key={m.h} className="pg-merge"><span className="faint pg-when">{ago(m.at, now)}</span><div><b>{m.slug}</b>{m.subject && <span className="dim"> {m.subject}</span>}</div></div>
          ))}
          {!data.merges.length && <Empty>No merges on main yet.</Empty>}
        </div>
        <div className="stack pg-side">
          {data.waiting && data.waiting.items.length > 0 && (
            <div className="card pg-waiting">
              <h3>Waiting on you <small className="faint">from {data.waiting.from}</small></h3>
              <ul>{data.waiting.items.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}
          <div className="card">
            <h3>Engines</h3>
            {data.engines.map((e) => (
              <div key={e.id} className="pg-engine" title={e.what}><span className={`dot ${ENGINE_DOT[e.status] ?? ''}`} /><span>{e.name}</span><small className="faint">{e.status}</small></div>
            ))}
            {!data.engines.length && <Empty>No engines listed.</Empty>}
          </div>
        </div>
      </div>

      {data.songs.length > 0 && <div className="card pg-songs-card">
        <h3>Songs <a className="link pg-more" href="#/songs">Song flow</a></h3>
        <div className="pg-songs">
          {data.songs.map((s) => (
            <div key={s.name} className="pg-song">
              <div className="row">{s.preview ? <Play path={s.preview} title={s.name} /> : <span className="faint pg-nopreview" title="No preview WAV yet">·</span>}<b className="pg-song-name" title={s.name}>{s.name}</b></div>
              <small className="faint">{[s.key, s.bpm && `${s.bpm} BPM`, s.feel].filter(Boolean).join(' · ') || 'no spec'} · {ago(s.modified, now)}</small>
              {s.provenance
                ? <small className="dim">{s.provenance.models.join(', ') || 'no model'} · {s.provenance.scripts} scripts · {s.provenance.samples} samples{s.provenance.yours ? ` (${s.provenance.yours} yours)` : ''}</small>
                : <small className="faint">no provenance yet</small>}
            </div>
          ))}
        </div>
      </div>}
      {checklist && <div className="card">
        <h3>Checklist <small className="faint">{checklist.file}</small></h3>
        <div className="pg-sections">
          {checklist.sections.map((s) => (
            <div key={s.name} className="pg-section" title={`${s.done} done, ${s.building} building, ${s.total - s.done - s.building} not started`}>
              <span className="pg-section-name">{s.name}</span>
              <span className="pg-bar"><i className="done" style={{ width: `${(100 * s.done) / s.total}%` }} /><i className="building" style={{ width: `${(100 * s.building) / s.total}%` }} /></span>
              <small className="faint">{s.done}/{s.total}</small>
            </div>
          ))}
        </div>
        {inWork.slice(0, 2).map((s) => (
          <div key={s.name} className="pg-open">
            <div className="pg-sub">{s.name}: open</div>
            {s.open.slice(0, 6).map((i) => <div key={i.text} className="pg-item"><span className={`dot ${i.state === 'building' ? 'running' : ''}`} />{i.text}</div>)}
            {s.open.length > 6 && <small className="faint">and {s.open.length - 6} more</small>}
          </div>
        ))}
      </div>}

    </Page>
  );
}
