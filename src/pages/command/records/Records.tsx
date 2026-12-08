// Records (dev build only, #/command/records): the owner's setup facts (domains, DNS, services), one card per record with a
// status badge, a facts table with a copy button per value (for re-entering DNS), and the secrets each record names,
// shown only as their Keychain service with a present or missing dot. Read-only; values that look like keys never
// reach the page (the server withholds them and a warning row shows instead).
import { useMemo, useState } from 'react';
import { Badge, CodeBlock, CopyButton, EmptyState, GlassCard, LinkButton, PillButton, SearchField, Table, type TableColumn, PageFrame, useLoad, StatusDot, matchesAllWords } from 'maia-ui';
import { get } from '../../../api';
import type { Fact, RecordView, Records as RecordsData, SecretRef } from '../../../../modules/records/types';
import './records.css';

/** Does a record match the search words (all of them, anywhere in its visible text)? */
export const matches = (r: RecordView, q: string): boolean => matchesAllWords([r.title, r.kind, r.status, r.notes, r.id,
  ...r.facts.flatMap((f) => [f.label, f.value]), ...r.secrets.flatMap((s) => [s.what, s.service])], q);


const factCols = (title: string): TableColumn<Fact>[] => [
  { key: 'label', label: 'Label', width: '32%', render: (f) => <span className="rc-label">{f.label}{f.dns && <span className="dim rc-dns"> DNS</span>}</span> },
  { key: 'value', label: 'Value', render: (f) => f.value !== undefined
    ? <code className="mono rc-value">{f.value}</code>
    : <span className="rc-withheld" role="note"><Badge tone="warn" dot>withheld</Badge> <span className="dim">{f.withheld}</span></span> },
  { key: 'copy', label: <span className="visually-hidden">Copy</span>, width: 104, align: 'end', render: (f) => f.value !== undefined
    ? <CopyButton text={f.value} ariaLabel={`Copy ${f.label} (${title})`} /> : null },
];

const SECRET_COLS: TableColumn<SecretRef>[] = [
  { key: 'what', label: 'What' },
  { key: 'service', label: 'Where', render: (s) => <span>in Keychain: <code className="mono">{s.service}</code></span> },
  { key: 'present', label: 'Keychain', width: 130, render: (s) => <StatusDot state={s.present === null ? 'not checked' : s.present ? 'present' : 'missing'} title={s.present === null ? 'The Keychain could not be asked' : undefined} /> },
];

function RecordCard({ r }: { r: RecordView }) {
  const head = `rc-${r.id}`;
  const cols = useMemo(() => factCols(r.title), [r.title]);
  return (
    <GlassCard variant="panel" className="rc-record">
      <article aria-labelledby={head}>
        <header className="rc-head">
          <div>
            <h2 id={head}>{r.title}</h2>
            <p className="dim rc-meta"><span className="mono">{r.kind}</span> · updated {r.updated} · <span className="mono">{r.file}</span></p>
          </div>
          {r.status && <StatusDot state={r.status} />}
        </header>
        {r.warnings.map((w) => <p key={w} className="rc-warn" role="note"><Badge tone="warn">warning</Badge> {w}</p>)}
        {r.facts.length > 0 && <Table label={`Facts for ${r.title}`} columns={cols} rows={r.facts} rowKey={(f, i) => `${f.label}:${i}`} stickyHeader={false} />}
        {r.secrets.length > 0 && <section className="rc-secrets" aria-label={`Secrets for ${r.title}`}>
          <h3>Secrets</h3>
          <Table label={`Secrets for ${r.title}: Keychain service names only`} columns={SECRET_COLS} rows={r.secrets} rowKey={(s) => s.service} stickyHeader={false} />
        </section>}
        {r.notes && <p className="dim rc-notes">{r.notes}</p>}
      </article>
    </GlassCard>
  );
}

export default function Records() {
  const { data, error, reload } = useLoad(() => get<RecordsData>('/api/records'));
  const [q, setQ] = useState('');
  const shown = (data?.records ?? []).filter((r) => matches(r, q));
  const missing = (data?.records ?? []).flatMap((r) => r.secrets.filter((s) => s.present === false));
  return (
    <PageFrame title="Records"
      line={<>Setup facts for viviv: domains, DNS, services. Read from <span className="mono">{data?.dir ?? '~/singularity/viviv/personal/records'}</span>. Secrets show only where they live in the Keychain; their values are never read. Anything that looks like a key is withheld.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><PillButton size="sm" onClick={reload}>Refresh</PillButton></>}>
      {error && <EmptyState title="Could not read the records">{error} (is the dev server running with --dev?)</EmptyState>}
      {!data && !error && <EmptyState compact>Reading…</EmptyState>}
      {data && <>
        <div className="rc-tools">
          <SearchField value={q} onChange={setQ} label="Search records" placeholder="Search records, labels, values" />
          <span className="dim rc-count" aria-live="polite">{shown.length} of {data.records.length} record{data.records.length === 1 ? '' : 's'}</span>
          {missing.length > 0 && <Badge tone="warn" dot>{missing.length} secret{missing.length === 1 ? '' : 's'} missing from the Keychain</Badge>}
        </div>
        {data.problems.length > 0 && <GlassCard variant="panel" className="rc-record">
          <h2>Files that are not records</h2>
          {data.problems.map((p) => <p key={p.file} className="rc-warn" role="note"><Badge tone="error">skipped</Badge> <span className="mono">{p.file}</span>: {p.error}</p>)}
        </GlassCard>}
        {!data.records.length && <EmptyState title="No records yet">Add a JSON file to the records folder (its README has the shape).</EmptyState>}
        {data.records.length > 0 && !shown.length && <EmptyState compact>Nothing matches “{q}”.</EmptyState>}
        <div className="rc-list">{shown.map((r) => <RecordCard key={r.id} r={r} />)}</div>
        {missing.length > 0 && <GlassCard variant="panel" className="rc-record">
          <h2>Add a missing secret</h2>
          <p className="dim rc-notes">Run this in Terminal; it asks for the value, so nothing is typed into a page or a file.</p>
          <CodeBlock label="Terminal">{`security add-generic-password -a "$USER" -s ${missing[0].service} -w`}</CodeBlock>
        </GlassCard>}
      </>}
    </PageFrame>
  );
}
