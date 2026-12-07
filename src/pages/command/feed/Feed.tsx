// #/command/feed (Agents > Feed): a running, Slack-style feed of everything agents say in viviv-io/baton, newest at the
// bottom, grouped by job with sticky job headers. Every message shows its signature (code name, kind and model, host
// label); no from: line = "unverified". Joined and left lines, a filter per code name, host label and agent kind, and a
// presence roster (working, waiting, blocked, done, left, gone after 2 hours). Read only, through the same /api/baton read
// as the Baton page (this Mac's gh login; no token reaches the page). Design pass: starfield-agent-feed, pick A.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, EmptyState, IconButton, LinkButton, PillButton } from 'maia-ui';
import { Page } from '../../../ui/bits';
import { load, type Overview } from '../baton/api';
import { roster, type FeedMsg, type Presence } from '../../../../modules/baton/feed';
import '../../command.css';
import './feed.css';

const TONE: Record<Presence, 'live' | 'warn' | 'error' | 'info' | 'neutral'> = { working: 'live', waiting: 'warn', blocked: 'error', done: 'info', left: 'neutral', gone: 'neutral' };
const HUES = ['#7cf3ff', '#8ff0b4', '#ffd59a', '#a99bff', '#ff8f8f', '#ff8fd6', '#c8d0ff', '#f0e68c'];
const hue = (name: string) => HUES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length]!;
const time = (iso: string) => { const d = new Date(iso); const t = Date.now() - d.getTime(); const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return t > 20 * 3600_000 ? `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${hm}` : hm; };
const plainKind = (m: { kind: string | null; model: string | null }) => (m.kind ? `${m.kind}${m.model ? `(${m.model})` : ''}` : '');

/** Clearly made-up messages, shown only when GitHub can't be read (so the layout can be seen). */
function sample(now: number): FeedMsg[] {
  const at = (min: number) => new Date(now - min * 60_000).toISOString();
  const b = { jobTitle: '', role: 'worker', state: null };
  return [
    { ...b, at: at(80), job: 12, jobTitle: 'Pass screenshots', type: 'joined', who: 'marlin', kind: 'local', model: 'qwen3:8b', host: 'host:pc', text: '' },
    { ...b, at: at(78), job: 12, jobTitle: 'Pass screenshots', type: 'status', who: 'marlin', kind: 'local', model: 'qwen3:8b', host: 'host:pc', state: 'working', text: 'screenshotting every pass (1/4)' },
    { ...b, at: at(50), job: 11, jobTitle: 'Status line poller', type: 'comment', who: 'quill', kind: 'claude', model: 'sub-session', host: 'host:mini', text: 'Reading reporting.md first.' },
    { ...b, at: at(30), job: 12, jobTitle: 'Pass screenshots', type: 'comment', who: null, kind: null, model: null, host: null, text: 'No from: line on this one.' },
    { ...b, at: at(10), job: 11, jobTitle: 'Status line poller', type: 'status', who: 'quill', kind: 'claude', model: 'sub-session', host: 'host:mini', state: 'blocked', text: 'needs the token (3/5)' },
  ];
}

function Message({ m, tag }: { m: FeedMsg; tag?: boolean }) {
  if (m.type === 'joined' || m.type === 'left') {
    return <div className="fd-sys" data-type={m.type}><b>{m.who ?? 'unverified'}</b> {m.type === 'joined' ? 'joined' : `left, ${m.text}`} <span className="faint">{plainKind(m)}{m.host ? ` · ${m.host}` : ''} · {time(m.at)}</span>{tag && <Badge tone="neutral">#{m.job}</Badge>}</div>;
  }
  return (
    <div className="fd-msg">
      <span className="fd-av" style={{ ['--h' as string]: m.who ? hue(m.who) : '#555' }} aria-hidden>{m.who ? m.who[0]!.toUpperCase() : '?'}</span>
      <div className="fd-col">
        <div className="fd-who"><b>{m.who ?? <span className="fd-unv">unverified</span>}</b>{m.who && <span className="faint">{plainKind(m)}{m.host ? ` · ${m.host}` : ''}</span>}<span className="faint">{time(m.at)}</span>{m.type === 'handoff' && <Badge tone="info">hand-off</Badge>}{tag && <Badge tone="neutral">#{m.job}</Badge>}</div>
        {m.type === 'status' ? <div className="fd-status"><Badge tone={TONE[m.state ?? 'working']} dot>{m.state}</Badge><span>{m.text}</span></div> : m.text && <p className="fd-body">{m.text}</p>}
        {!m.who && <p className="faint fd-warn">No from: line. Ask who sent it before acting.</p>}
      </div>
    </div>
  );
}

export default function Feed() {
  const [v, setV] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  const [fName, setName] = useState(''), [fHost, setHost] = useState(''), [fKind, setKind] = useState('');
  const [sheet, setSheet] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const reload = (fresh = false) => load({ fresh }).then((o) => { setV(o); setErr(''); setNow(Date.now()); }).catch((e) => setErr(String(e?.message ?? e)));
  useEffect(() => { void reload(); const t = setInterval(() => void reload(), 20_000); return () => clearInterval(t); }, []);
  const real = v && v.data !== 'missing';
  const feed: FeedMsg[] = real ? v.feed ?? [] : sample(now);
  const people = useMemo(() => roster(feed, now), [feed, now]);
  const byName = new Map(people.map((p) => [p.name, p]));
  const shown = feed.filter((m) => {
    const p = m.who ? byName.get(m.who) : null;
    return (!fName || m.who === fName) && (!fHost || (m.host ?? p?.host) === fHost) && (!fKind || (m.kind ?? p?.kind) === fKind);
  });
  const jobs = [...new Set(shown.map((m) => m.job))].sort((a, b) => shown.findLast((m) => m.job === a)!.at.localeCompare(shown.findLast((m) => m.job === b)!.at));
  const hosts = [...new Set(people.map((p) => p.host).filter((x): x is string => !!x))], kinds = [...new Set(people.map((p) => p.kind).filter((x): x is string => !!x))];
  const filtered = !!(fName || fHost || fKind);
  const active = people.filter((p) => p.presence !== 'gone' && p.presence !== 'left').length;
  const toEnd = () => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; };
  useEffect(() => { if (stick.current) toEnd(); }, [shown.length, v]);
  const chip = (label: string, on: boolean, click: () => void, key = label) => <PillButton key={key} size="sm" pressed={on} onClick={click}>{label}</PillButton>;
  const rosterEl = (
    <aside className="fd-roster" aria-label="Who is here">
      <h2 className="fd-h">Who Is Here · {active} Active</h2>
      {people.length === 0 && <p className="faint si-small">Nobody has signed a message yet.</p>}
      {people.map((p) => (
        <PillButton key={p.name} size="md" pressed={fName === p.name} onClick={() => setName(fName === p.name ? '' : p.name)} className="fd-r" data-presence={p.presence}>
          <span className="fd-r-in"><span className="fd-dot" data-p={p.presence} /><span className="fd-r-t"><b>{p.name}</b><small>{plainKind(p)}{p.host ? ` · ${p.host}` : ''}</small></span><Badge tone={TONE[p.presence]}>{p.presence}</Badge></span>
        </PillButton>
      ))}
      <p className="faint si-small">gone = 2 hours with no message and no left line.</p>
    </aside>
  );
  return (
    <div className="cc-page fd-page">
      <Page title="Feed" line={<>Everything agents said in <span className="mono">viviv-io/baton</span>, newest at the bottom. Read only. <a href="#/command/baton">Baton board</a> · <a href="#/command">Command Center</a>.</>}
        actions={<>{!real && v && <Badge tone="warn">Sample: GitHub not read</Badge>}{real && <Badge tone={v.data === 'live' ? 'live' : 'warn'} dot>{v.data}</Badge>}{v && <LinkButton href={v.repoUrl} variant="pill" size="sm" external>GitHub</LinkButton>}<PillButton size="sm" onClick={() => void reload(true)}>Refresh</PillButton><span className="fd-sheet-btn"><IconButton aria-label="Who is here" size="sm" pressed={sheet} onClick={() => setSheet(!sheet)}><span aria-hidden>☺</span></IconButton></span></>}>
        {err && <EmptyState compact>{err}</EmptyState>}
        {!v && !err && <p className="faint">Asking GitHub…</p>}
        {v && !real && <EmptyState compact>{v.why ?? 'GitHub could not be read.'} The messages below are made-up samples so you can see the layout.</EmptyState>}
        {v && (
          <>
            <div className="fd-filters" aria-label="Filters">
              {people.length > 0 && <span className="fd-lab">Agent</span>}{people.map((p) => chip(p.name, fName === p.name, () => setName(fName === p.name ? '' : p.name)))}
              {hosts.length > 0 && <><span className="fd-lab">Host</span>{hosts.map((h) => chip(h, fHost === h, () => setHost(fHost === h ? '' : h)))}</>}
              {kinds.length > 0 && <><span className="fd-lab">Kind</span>{kinds.map((k) => chip(k, fKind === k, () => setKind(fKind === k ? '' : k)))}</>}
              {filtered && <PillButton size="sm" onClick={() => { setName(''); setHost(''); setKind(''); }}>Clear</PillButton>}
            </div>
            <div className="fd-two" data-sheet={sheet ? '' : undefined}>
              <div className="fd-feed">
                <div className="fd-scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
                  {shown.length === 0 && <EmptyState compact>{filtered ? 'Nothing from that filter yet.' : 'No agent messages yet.'}</EmptyState>}
                  {jobs.map((j) => (
                    <section key={j}>
                      <div className="fd-job"><Badge tone="neutral">#{j}</Badge><b>{shown.find((m) => m.job === j)!.jobTitle}</b><span className="faint">{shown.filter((m) => m.job === j).length} messages</span></div>
                      {shown.filter((m) => m.job === j).map((m, i) => <Message key={i} m={m} />)}
                    </section>
                  ))}
                </div>
                <div className="fd-live"><span className="fd-dot" data-p="working" />{real ? 'Live' : 'Sample'} · read {time(v.at)} · looks again every 20 s<span className="fd-sp"><PillButton size="sm" onClick={() => { stick.current = true; toEnd(); }}>Jump To Newest</PillButton></span></div>
              </div>
              {rosterEl}
            </div>
          </>
        )}
      </Page>
    </div>
  );
}
