// Privacy audits (dev build only, #/command/privacy): Umbra's latest audit with totals per target, each target's
// findings by category (file:line, rule, the match cut to four characters), past audits with their markdown, and the
// command to run it again. Read-only: ozo never runs Umbra itself.
import { useEffect, useMemo, useState } from 'react';
import { Badge, CodeBlock, Collapsible, CopyButton, EmptyState, GlassCard, LinkButton, PillButton, Table, TabPanel, Tabs, type TableColumn } from 'maia-ui';
import { get } from '../../api';
import { Page } from '../../ui/bits';
import { reportUrl, type Finding, type Overview, type Summary, type Target } from './types';
import './privacy.css';

const CATS = ['files', 'never-distribute', 'history', 'git', 'remotes', 'hooks'] as const;
const CAT_LABEL: Record<string, string> = { files: 'Files', 'never-distribute': 'Never distribute', history: 'History', git: 'Git setup', remotes: 'Remotes', hooks: 'Hooks' };

function Totals({ block, warn }: { block: number; warn: number }) {
  return <span className="pv-badges">
    <Badge tone={block ? 'error' : 'live'} dot>{block} block</Badge>
    <Badge tone={warn ? 'warn' : 'neutral'}>{warn} warn</Badge>
  </span>;
}

const FINDING_COLS: TableColumn<Finding>[] = [
  { key: 'level', label: 'Level', width: 84, render: (f) => <Badge tone={f.level === 'block' ? 'error' : 'warn'}>{f.level}</Badge> },
  { key: 'file', label: 'Where', truncate: true, render: (f) => <span className="mono" title={f.line ? `${f.file}:${f.line}` : f.file}>{f.file}{f.line ? `:${f.line}` : ''}</span> },
  { key: 'rule', label: 'Rule', width: 150, render: (f) => <span className="mono">{f.rule}</span> },
  { key: 'match', label: 'Match', width: 130, render: (f) => <code className="mono">{f.match}</code> },
  { key: 'why', label: 'Why', truncate: true },
];

function TargetFindings({ t, i }: { t: Target; i: number }) {
  const cats = CATS.filter((c) => (t.counts[c]?.block ?? 0) + (t.counts[c]?.warn ?? 0) > 0);
  const [cat, setCat] = useState<string>(cats[0] ?? 'files');
  const [all, setAll] = useState(false);
  const rows = t.findings.filter((f) => f.category === cat).sort((a, b) => (a.level === b.level ? 0 : a.level === 'block' ? -1 : 1));
  const shown = all ? rows : rows.slice(0, 50);
  const id = `pv-t${i}`;
  return (
    <div className="pv-target-body">
      {t.notes.map((n) => <p key={n} className="faint pv-note">{n}</p>)}
      {!cats.length ? <EmptyState compact>Clean: nothing to fix or look at.</EmptyState> : <>
        <Tabs id={id} label={`Categories for ${t.target}`} value={cat} onChange={(v) => { setCat(v); setAll(false); }}
          tabs={cats.map((c) => ({ value: c, label: CAT_LABEL[c], meta: `${t.counts[c].block}/${t.counts[c].warn}` }))} />
        <TabPanel id={id} value={cat}>
          <Table label={`${CAT_LABEL[cat]} findings in ${t.target}`} columns={FINDING_COLS} rows={shown} rowKey={(f, k) => `${f.file}:${f.line}:${f.rule}:${k}`} stickyHeader={false} />
          {rows.length > shown.length && <PillButton size="sm" onClick={() => setAll(true)}>Show all {rows.length}</PillButton>}
        </TabPanel>
      </>}
    </div>
  );
}

const PAST_COLS: TableColumn<Summary>[] = [
  { key: 'started', label: 'When', width: 170, render: (a) => a.started || new Date(a.mtime).toLocaleString() },
  { key: 'targets', label: 'Targets', numeric: true, width: 80, align: 'end', render: (a) => a.targets.length },
  { key: 'totals', label: 'Totals', width: 190, render: (a) => <Totals block={a.block} warn={a.warn} /> },
  { key: 'name', label: 'Report', truncate: true, render: (a) => <span className="mono">{a.name}</span> },
  { key: 'open', label: 'Open', width: 150, render: (a) => <span className="pv-badges">
    {a.md && <LinkButton href={reportUrl(a.md)} external variant="pill" size="sm">Markdown</LinkButton>}
    {a.json && <LinkButton href={reportUrl(a.json)} external variant="pill" size="sm">JSON</LinkButton>}
  </span> },
];

export default function Privacy() {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const load = () => get<Overview>('/api/privacy').then((x) => { setO(x); setErr(''); }).catch((e) => setErr((e as Error).message));
  useEffect(() => { void load(); }, []);
  const latest = o?.latest ?? null;
  const tgtCols = useMemo<TableColumn<Target>[]>(() => [
    { key: 'target', label: 'Target', truncate: true, render: (t) => <span className="mono">{t.target}</span> },
    { key: 'totals', label: 'Totals', width: 190, render: (t) => <Totals block={t.block} warn={t.warn} /> },
    ...CATS.map((c): TableColumn<Target> => ({ key: c, label: CAT_LABEL[c], numeric: true, align: 'end', width: 92, render: (t) => { const n = t.counts[c]; return n && (n.block || n.warn) ? <span className={n.block ? 'pv-n block' : 'pv-n'}>{n.block}/{n.warn}</span> : <span className="faint">·</span>; } })),
  ], []);

  return (
    <Page title="Privacy audits" line={<>What Umbra found the last time it audited the open-source repos. Matches show their first four characters only. Read from <span className="mono">{o?.dir ?? '~/.cache/umbra/audits'}</span>; ozo only reads.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><PillButton size="sm" onClick={() => void load()}>Refresh</PillButton></>}>
      {err && <EmptyState title="Could not read the audits">{err}</EmptyState>}
      {!o && !err && <EmptyState compact>Looking…</EmptyState>}
      {o && !o.audits.length && <EmptyState title="No audit yet">Run the command below to make the first one.</EmptyState>}

      {o && o.audits.length > 0 && !latest && <EmptyState title="No detailed audit yet">The audits here are markdown only. Run the command below (it adds <span className="mono">--json</span>) for totals and findings on this page.</EmptyState>}

      {latest && <GlassCard variant="panel" className="pv-latest">
        <div className="pv-head">
          <div><h2>Latest audit</h2><p className="dim">{latest.started} · {latest.detail.length} targets · <span className="mono">{latest.name}</span></p></div>
          <div className="pv-badges"><Totals block={latest.block} warn={latest.warn} />{latest.md && <LinkButton href={reportUrl(latest.md)} external variant="pill" size="sm">Markdown</LinkButton>}</div>
        </div>
        <Table label="Totals per target (block/warn per category)" columns={tgtCols} rows={latest.detail} rowKey={(t) => t.target} stickyHeader={false} />
        <p className="faint pv-note">Per category, block/warn. Open a target below for its findings.</p>
        <div className="pv-targets">
          {latest.detail.map((t, i) => (
            <Collapsible key={t.target} title={`${t.target} · ${t.block} block, ${t.warn} warn`}>
              <TargetFindings t={t} i={i} />
            </Collapsible>
          ))}
        </div>
      </GlassCard>}

      {o?.command && <GlassCard variant="panel" className="pv-run">
        <div className="pv-head"><h2>Run it again</h2><CopyButton text={o.command} label="Copy command" /></div>
        <CodeBlock label="Terminal">{o.command}</CodeBlock>
        <p className="faint pv-note">Writes a new report (markdown and JSON) to the audits folder; refresh this page when it is done. ozo does not run Umbra itself.</p>
      </GlassCard>}

      {o && o.audits.length > 0 && <GlassCard variant="panel" className="pv-past">
        <h2>Past audits</h2>
        <Table label="Past audits, newest first" columns={PAST_COLS} rows={o.audits} rowKey={(a) => a.name} stickyHeader={false} />
      </GlassCard>}
    </Page>
  );
}
