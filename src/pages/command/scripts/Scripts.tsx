// Scripts (dev build only, #/command/scripts): every script and tool from the project's registry, grouped, with search
// and filters by group and access. Each card has the plain description, every usage line with Copy, what it needs from
// you, and Run buttons only for the registry's read-only commands (list, check, plan, status), whose output streams in.
// Anything that makes, changes, deploys, streams or touches a key is copy only. The server decides what may run.
import { useMemo, useRef, useState } from 'react';
import { Badge, Chip, ChipRow, Collapsible, CopyButton, EmptyState, GlassCard, LinkButton, OutputLog, PillButton, SearchField, Select, type OutputLogStatus, type Tone } from 'maia-ui';
import { get } from '../../../api';
import { Page, useLoad } from '../../../ui/bits';
import type { Access, RunEvent, RunView, ScriptView, Scripts as ScriptsData } from '../../../../modules/scripts/types';
import './scripts.css';

export const ACCESS: Record<Access, { label: string; tone: Tone }> = {
  read: { label: 'looks only', tone: 'live' },
  make: { label: 'makes files', tone: 'info' },
  suggest: { label: 'suggests', tone: 'neutral' },
  owner: { label: 'yours only', tone: 'warn' },
};
const RUNS_ON: Record<string, string> = { script: 'script', 'local-model': 'local AI', 'free-cloud': 'free cloud', paid: 'paid' };

/** Does a script match every search word (name, description, commands, needs, path)? */
export function matches(s: ScriptView, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [s.id, s.name, s.what, s.group, s.path, s.repoTitle, s.outputs, ...s.needs_you, ...s.tools, ...s.usage.flatMap((u) => [u.cmd, u.note])].join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Streams one run's output from the server: one NDJSON event per line. */
async function runStream(script: string, run: string, signal: AbortSignal, onEvent: (e: RunEvent) => void) {
  const r = await fetch('/api/scripts/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ script, run }), signal });
  if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); throw new Error(j.error ?? `${r.status}`); }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += dec.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines) if (l.trim()) onEvent(JSON.parse(l) as RunEvent);
  }
  if (rest.trim()) onEvent(JSON.parse(rest) as RunEvent);
}

function Runner({ s }: { s: ScriptView }) {
  const [active, setActive] = useState<RunView | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState<OutputLogStatus>('idle');
  const [words, setWords] = useState<string | undefined>();
  const abort = useRef<AbortController | null>(null);
  const start = async (r: RunView) => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setActive(r); setLines([]); setStatus('running'); setWords(undefined);
    try {
      await runStream(s.id, r.id, ac.signal, (e) => {
        if ('line' in e) setLines((x) => (x.length > 2000 ? [...x.slice(-1500), e.line] : [...x, e.line]));
        else {
          const secs = `${(e.ms / 1000).toFixed(1)} s`;
          const held = e.withheld ? `, ${e.withheld} withheld` : '';
          setStatus(e.end === 0 ? 'done' : 'failed');
          setWords(e.timedOut ? `stopped: took too long (${secs})` : e.end === null ? `did not finish (${secs})` : `exit ${e.end} · ${secs}${held}`);
        }
      });
    } catch (e) {
      if (ac.signal.aborted) { setStatus('failed'); setWords('stopped'); return; }
      setStatus('failed'); setWords(e instanceof Error ? e.message : String(e));
    }
  };
  const stop = () => abort.current?.abort();
  return (
    <div className="sc-runs">
      <div className="sc-run-row" role="group" aria-label={`Read-only commands for ${s.name}`}>
        {s.run.map((r) => (
          <PillButton key={r.id} size="sm" onClick={() => void start(r)} disabled={status === 'running'} title={r.cmd} aria-label={`Run ${r.label} (${s.name})`}>
            Run: {r.label}
          </PillButton>
        ))}
        {status === 'running' && <PillButton size="sm" danger onClick={stop} aria-label={`Stop ${active?.label ?? ''} (${s.name})`}>Stop</PillButton>}
      </div>
      {active && <OutputLog label={active.cmd} lines={lines} status={status} statusText={words} empty="Starting…" maxHeight={280} />}
    </div>
  );
}

function ScriptCard({ s }: { s: ScriptView }) {
  const head = `sc-${s.id}`;
  const a = ACCESS[s.access];
  return (
    <GlassCard variant="panel" className="sc-script">
      <article aria-labelledby={head}>
        <header className="sc-head">
          <div>
            <h3 id={head}>{s.name}</h3>
            <p className="dim sc-meta"><span className="mono">{s.repoTitle}/{s.path}</span></p>
          </div>
          <div className="sc-badges">
            <Badge tone={a.tone} dot>{a.label}</Badge>
            {s.runs_on !== 'script' && <Badge tone="info" variant="outline" title={s.model}>{RUNS_ON[s.runs_on] ?? s.runs_on}</Badge>}
            {!s.exists && <Badge tone="error" dot>not on disk</Badge>}
          </div>
        </header>
        <p className="sc-what">{s.what}</p>
        {s.needs_you.length > 0 && (
          <div className="sc-needs" role="note">
            <Badge tone="warn" dot>needs you</Badge>
            <ul>{s.needs_you.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
        <ul className="sc-usage" aria-label={`How to run ${s.name}`}>
          {s.usage.map((u, i) => (
            <li key={`${u.cmd}:${i}`}>
              <code className="mono">{u.cmd}</code>
              {/^(called by|started by|import )/i.test(u.cmd) ? <span /> : <CopyButton text={u.copy} ariaLabel={`Copy: ${u.note} (${s.name})`} />}
              <p className="dim sc-note"><Badge tone={ACCESS[u.access].tone} variant="outline">{ACCESS[u.access].label}</Badge> {u.note}</p>
            </li>
          ))}
        </ul>
        {s.run.length > 0 ? <Runner s={s} /> : <p className="dim sc-copyonly">Copy only: run it in Terminal.</p>}
        {(s.args.length > 0 || s.outputs || s.tools.length > 0 || s.model) && (
          <div className="sc-details">
            <Collapsible title={`Details for ${s.name}`}>
              <dl>
                {s.args.map((x) => <div key={x.name} style={{ display: 'contents' }}><dt className="mono">{x.name}</dt><dd>{x.what}</dd></div>)}
                {s.outputs && <><dt>Writes</dt><dd>{s.outputs}</dd></>}
                {s.model && <><dt>Model</dt><dd>{s.model}</dd></>}
                {s.tools.length > 0 && <><dt>Agent tools</dt><dd className="mono">{s.tools.join(', ')}</dd></>}
              </dl>
            </Collapsible>
          </div>
        )}
      </article>
    </GlassCard>
  );
}

type AccessFilter = 'all' | Access | 'runnable';

export default function Scripts() {
  const { data, error, reload } = useLoad(() => get<ScriptsData>('/api/scripts'));
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');
  const [access, setAccess] = useState<AccessFilter>('all');
  const all = data?.scripts ?? [];
  const byText = useMemo(() => all.filter((s) => matches(s, q) && (access === 'all' || (access === 'runnable' ? s.run.length > 0 : s.access === access))), [all, q, access]);
  const shown = byText.filter((s) => group === 'all' || s.group === group);
  const groups = (data?.groups ?? []).filter((g) => group === 'all' || g.id === group);
  return (
    <Page title="Scripts"
      line={<>Every script and tool we have made, from <span className="mono">{data?.file ?? 'Tools/scripts.json'}</span>. Copy any command. Run appears only on read-only commands (list, check, plan, status); anything that makes, changes, streams or touches a key is copy only.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><PillButton size="sm" onClick={reload}>Refresh</PillButton></>}>
      {error && <EmptyState title="Could not read the scripts list">{error} (is the dev server running with --dev?)</EmptyState>}
      {!data && !error && <EmptyState compact>Reading…</EmptyState>}
      {data && <>
        <div className="sc-tools">
          <div className="sc-tools-row">
            <SearchField value={q} onChange={setQ} label="Search scripts" placeholder="Search names, commands, what they need" />
            <Select label="Access" value={access} onChange={setAccess} options={[
              { value: 'all', label: 'Any access' }, { value: 'runnable', label: 'Has a Run button' },
              ...(Object.keys(ACCESS) as Access[]).map((k) => ({ value: k, label: ACCESS[k].label[0].toUpperCase() + ACCESS[k].label.slice(1) }))]} />
            <span className="dim sc-count" aria-live="polite">{shown.length} of {all.length} scripts</span>
          </div>
          <ChipRow>
            <Chip label="All groups" count={byText.length} active={group === 'all'} onClick={() => setGroup('all')} />
            {data.groups.map((g) => <Chip key={g.id} label={g.title} count={byText.filter((s) => s.group === g.id).length} active={group === g.id} onClick={() => setGroup(g.id)} />)}
          </ChipRow>
        </div>
        {data.problems.length > 0 && <GlassCard variant="panel" className="sc-script">
          <h2>Registry problems</h2>
          {data.problems.map((p) => <p key={p} className="sc-copyonly" role="note"><Badge tone="error">problem</Badge> {p}</p>)}
          <p className="dim sc-copyonly">Fix them in Tools/scripts.json, then run <span className="mono">python3.11 Tools/scripts_registry.py sync</span>.</p>
        </GlassCard>}
        {!shown.length && <EmptyState compact>Nothing matches.</EmptyState>}
        {groups.map((g) => {
          const rows = shown.filter((s) => s.group === g.id);
          if (!rows.length) return null;
          return (
            <section key={g.id} className="sc-group" aria-labelledby={`scg-${g.id}`}>
              <h2 id={`scg-${g.id}`}>{g.title}</h2>
              <p className="dim">{g.line}</p>
              <div className="sc-list">{rows.map((s) => <ScriptCard key={s.id} s={s} />)}</div>
            </section>
          );
        })}
      </>}
    </Page>
  );
}
