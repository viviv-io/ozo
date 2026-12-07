// Health (dev build only, #/command/health): everything this project leans on, in one read-only look. Services (up or down,
// a latency dot, Open), design-pass servers, login items, git state per repo with the latest commits, disk space, Keychain
// presence (names only), the newest backup's age and the waiting-on-you count. From /api/health/all (modules/health); the
// VS Code health view reads the same endpoint. Refreshes every 15 seconds while open.
import { useEffect } from 'react';
import { Badge, EmptyState, GlassCard, LinkButton, PillButton, ShareLink, Table, type TableColumn, type Tone } from 'maia-ui';
import { openHref, phoneUrl, useTailnet } from '../../../ui/tailnet';
import { get } from '../../../api';
import { Page, useLoad } from '../../../ui/bits';
import type { DesignPassState, DiskState, Health as HealthData, KeychainState, LoginState, RepoState, ServiceState } from '../../../../modules/health/types';
import './health.css';

/** A latency's tone: under 150 ms live, under 600 ms info, slower warn. */
export function latencyTone(ms: number | null): Tone { return ms === null ? 'error' : ms < 150 ? 'live' : ms < 600 ? 'info' : 'warn'; }
export const ago = (ms: number, now = Date.now()) => { const m = Math.round((now - ms) / 60000); return m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

const serviceCols = (host: string | null): TableColumn<ServiceState>[] => [
  { key: 'name', label: 'Service', render: (s) => <span>{s.name}{s.optional && <span className="dim"> (optional)</span>}</span> },
  { key: 'group', label: 'Group', width: 110, render: (s) => <span className="dim">{s.group}</span> },
  { key: 'port', label: 'Port', width: 80, numeric: true, render: (s) => <span className="mono">{s.port}</span> },
  { key: 'up', label: 'State', width: 120, render: (s) => s.up ? <Badge tone="live" dot>up</Badge> : <Badge tone={s.optional ? 'neutral' : 'error'} dot title={s.note}>{s.optional ? 'off' : 'down'}</Badge> },
  { key: 'ms', label: 'Latency', width: 110, render: (s) => s.up ? <Badge tone={latencyTone(s.ms)} dot variant="outline">{s.ms} ms</Badge> : <span className="dim">{s.note ?? ''}</span> },
  { key: 'open', label: <span className="visually-hidden">Open</span>, width: 90, align: 'end', render: (s) => <LinkButton href={s.up ? openHref(s.url, host) : undefined} disabledReason="Not running" external variant="pill" size="sm" aria-label={`Open ${s.name}`}>Open</LinkButton> },
  ...phoneCol<ServiceState>(host, (s) => (s.up && s.how === 'http' && s.tailnet !== false ? s.url : undefined), (s) => s.name),
];
/** The phone link column (link, Copy, QR), when this Mac is on a tailnet. */
function phoneCol<T>(host: string | null, url: (r: T) => string | undefined, name: (r: T) => string): TableColumn<T>[] {
  if (!host) return [];
  return [{ key: 'phone', label: 'On your phone', render: (r) => { const p = phoneUrl(url(r), host); return p ? <ShareLink compact url={p} label={name(r)} /> : <span className="dim">—</span>; } }];
}
const passCols = (host: string | null): TableColumn<DesignPassState>[] => [
  { key: 'pass', label: 'Pass', render: (p) => <span className="mono">{p.pass}</span> },
  { key: 'port', label: 'Port', width: 80, numeric: true, render: (p) => <span className="mono">{p.port}</span> },
  { key: 'open', label: <span className="visually-hidden">Open</span>, width: 90, align: 'end', render: (p) => <LinkButton href={openHref(p.url, host)} external variant="pill" size="sm" aria-label={`Open design pass ${p.pass}`}>Open</LinkButton> },
  ...phoneCol<DesignPassState>(host, (p) => p.url, (p) => `design pass ${p.pass}`),
];
const LOGIN_COLS: TableColumn<LoginState>[] = [
  { key: 'name', label: 'Login item' },
  { key: 'label', label: 'Label', render: (l) => <span className="mono dim">{l.label}</span> },
  { key: 'state', label: 'State', width: 130, render: (l) => <Badge tone={!l.loaded ? 'error' : l.state === 'running' ? 'live' : 'warn'} dot>{l.loaded ? l.state : 'not loaded'}</Badge> },
  { key: 'pid', label: 'pid', width: 80, numeric: true, render: (l) => <span className="mono dim">{l.pid ?? ''}</span> },
];
const REPO_COLS: TableColumn<RepoState>[] = [
  { key: 'name', label: 'Repo', render: (r) => <span>{r.name}<span className="dim hl-side"> {r.side}</span></span> },
  { key: 'branch', label: 'Branch', width: 120, render: (r) => r.ok ? <span className="mono">{r.branch}</span> : <Badge tone="error" dot>{r.error}</Badge> },
  { key: 'dirty', label: 'Changed', width: 100, render: (r) => r.ok ? (r.dirty ? <Badge tone="warn" dot>{r.dirty}</Badge> : <Badge tone="live" dot>clean</Badge>) : null },
  { key: 'ab', label: 'Ahead / behind', width: 130, render: (r) => r.ahead === null ? <span className="dim">no upstream</span> : <span className="mono">↑{r.ahead} ↓{r.behind}</span> },
  { key: 'last', label: 'Latest commits', render: (r) => <ul className="hl-commits">{r.commits.map((c) => <li key={c.hash}><span className="mono dim">{c.hash.slice(0, 7)}</span> <span className="hl-subject" title={c.subject}>{c.subject}</span> <span className="dim">{ago(c.at)}</span></li>)}</ul> },
];
const DISK_COLS: TableColumn<DiskState>[] = [
  { key: 'name', label: 'Disk', render: (d) => <span>{d.name} <span className="mono dim">{d.path}</span></span> },
  { key: 'free', label: 'Free', width: 120, render: (d) => d.ok ? <Badge tone={d.freeGB < 20 ? 'error' : d.freeGB < 60 ? 'warn' : 'live'} dot>{d.freeGB} GB</Badge> : <Badge tone="neutral" dot>{d.error}</Badge> },
  { key: 'used', label: 'Used', width: 90, numeric: true, render: (d) => d.ok ? <span className="mono">{d.usedPct}%</span> : null },
  { key: 'total', label: 'Size', width: 100, numeric: true, render: (d) => d.ok ? <span className="mono dim">{Math.round(d.totalGB)} GB</span> : null },
];
const KEY_COLS: TableColumn<KeychainState>[] = [
  { key: 'what', label: 'What' },
  { key: 'service', label: 'Keychain service', render: (k) => <code className="mono">{k.service}</code> },
  { key: 'present', label: 'Keychain', width: 130, render: (k) => k.present === null ? <Badge tone="neutral" dot>not checked</Badge> : k.present ? <Badge tone="live" dot>present</Badge> : <Badge tone="warn" dot>missing</Badge> },
];

function Section({ title, meta, children }: { title: string; meta?: React.ReactNode; children: React.ReactNode }) {
  return <GlassCard variant="panel" className="hl-section"><section aria-label={title}><header className="hl-head"><h2>{title}</h2>{meta}</header>{children}</section></GlassCard>;
}

export default function Health() {
  const { data, error, loading, reload } = useLoad(() => get<HealthData>('/api/health/all'));
  const host = useTailnet();
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t); }, []);
  const up = data?.services.filter((s) => s.up).length ?? 0;
  return (
    <Page title="Health"
      line={<>Every server, login item, repo, disk and Keychain item this work leans on, checked read-only. Ports answer an HTTP ping with a {1.5} second limit; Keychain items show only whether they exist. Settings in <span className="mono">{data?.config ?? 'Docs/health.json'}</span>. VS Code shows the same in its viviv Health view.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><PillButton size="sm" onClick={reload} disabled={loading}>{loading ? 'Checking…' : 'Refresh'}</PillButton></>}>
      {error && <EmptyState title="Could not check">{error} (is the dev server running with --dev?)</EmptyState>}
      {!data && !error && <EmptyState compact>Checking…</EmptyState>}
      {data && <>
        <div className="hl-summary" aria-live="polite">
          {data.ok ? <Badge tone="live" dot>All good</Badge> : <Badge tone="warn" dot>{data.problems.length} to look at</Badge>}
          <span className="dim">{up} of {data.services.length} services up · checked {new Date(data.at).toLocaleTimeString()}</span>
          {data.waiting && <LinkButton href={openHref('http://127.0.0.1:1112/docs/parcels/waiting-on-you', host)} external variant="pill" size="sm">{data.waiting.count} waiting on you</LinkButton>}
          {data.backup && <Badge tone={data.backup.ok ? 'live' : 'warn'} dot title={data.backup.latest ?? undefined}>{data.backup.latest ? `backup ${Math.round(data.backup.ageHours ?? 0)} h old` : 'no backup'}</Badge>}
        </div>
        {data.problems.length > 0 && <GlassCard variant="panel" className="hl-section hl-problems"><ul>{data.problems.map((p) => <li key={p}>{p}</li>)}</ul></GlassCard>}
        <Section title="Services" meta={<span className="dim">{up} of {data.services.length} up</span>}><Table label="Services" columns={serviceCols(host)} rows={data.services} rowKey={(s) => s.id} stickyHeader={false} /></Section>
        <Section title="Design passes" meta={<span className="dim">found among this Mac's listeners</span>}><Table label="Design-pass servers" columns={passCols(host)} rows={data.designPass} rowKey={(p) => String(p.port)} empty="No design pass is being served." stickyHeader={false} /></Section>
        <Section title="Login items"><Table label="Login items" columns={LOGIN_COLS} rows={data.loginItems} rowKey={(l) => l.label} stickyHeader={false} /></Section>
        <Section title="Repos" meta={<span className="dim">branch, changed count, ahead/behind; never file names</span>}><Table label="Repos" columns={REPO_COLS} rows={data.repos} rowKey={(r) => r.name} stickyHeader={false} /></Section>
        <Section title="Disks"><Table label="Disk space" columns={DISK_COLS} rows={data.disks} rowKey={(d) => d.name} stickyHeader={false} /></Section>
        <Section title="Keychain" meta={<span className="dim">names from the records; values never read</span>}><Table label="Keychain items: presence only" columns={KEY_COLS} rows={data.keychain} rowKey={(k) => k.service} empty="The records name no secrets." stickyHeader={false} /></Section>
      </>}
    </Page>
  );
}
