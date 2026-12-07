// #/command/cloudflare: what the owner used to click through Cloudflare's dashboard for. Pages projects with what is
// live and the recent deployments, custom domains and their status, the viviv.io DNS records (read only), Web
// Analytics auto-install, R2 buckets and lifecycle rules. Four changes, each behind a ChangeConfirm that names what
// changes: roll back, delete a preview deployment (permanent), attach a domain, turn Web Analytics auto-install off.
// Not set up (no Keychain items): the token's exact scopes and the two Keychain commands. Controls are maia-ui's.
import { useEffect, useState, type ReactNode } from 'react';
import { Badge, ChangeConfirm, CodeBlock, CopyButton, EmptyState, GlassCard, PillButton, Table, Tabs, TextField, type ChangeRow, type TableColumn } from 'maia-ui';
import { Page } from '../../../ui/bits';
import { replaceRoute } from '../../../router';
import { StatsTab } from './Analytics';
import { HealthTab } from './Health';
import { canDelete, canRollBack, change, dep, domainTone, liveLinks, load, stageTone, when, type AnalyticsSite, type Deployment, type DnsRecord, type Project, type View } from './api';
import '../../command.css';
import '../sites/sites.css';
import './cloudflare.css';

type Tab = 'health' | 'stats' | 'pages' | 'dns' | 'analytics' | 'r2';
const TABS: readonly Tab[] = ['health', 'stats', 'pages', 'dns', 'analytics', 'r2'];
/** #/command/cloudflare/analytics opens the Analytics tab (the Command center's Site visits card links there). */
const PATHS: Record<Tab, string> = { health: '', stats: '/analytics', pages: '/pages', dns: '/dns', analytics: '/web-analytics', r2: '/r2' };
const tabFromHash = (): Tab => (Object.entries(PATHS).find(([, p]) => p && new RegExp(`^#/command/cloudflare${p}\\b`).test(location.hash))?.[0] as Tab | undefined) ?? 'health';
interface Pending {
  title: string; summary: ReactNode; changes: ChangeRow[]; permanent?: boolean; permanentText?: string; confirmLabel: string; busyLabel: string;
  field?: 'domain'; run: (field: string) => Promise<{ done: boolean; message: string }>;
}
const DATA_TONE = { live: 'live', partial: 'warn', missing: 'error' } as const;

function NotSetUp({ v, onDemo }: { v: View; onDemo: () => void }) {
  return (
    <GlassCard variant="panel" className="cf-setup">
      <div className="si-site-head"><h2>Not set up</h2><Badge tone="warn" dot>{v.why ?? 'no token yet'}</Badge></div>
      <p className="si-small">starfield reads Cloudflare with an API token you make yourself, as narrow as it can be. It is read from this Mac's Keychain by the dev server for each call and never reaches this page.</p>
      <h3 className="cf-h3">Token permissions</h3>
      <ul className="cf-list">{v.setup.scopes.map((s) => <li key={s.scope}><b>{s.scope}</b> <span className="faint">{s.why}</span></li>)}</ul>
      <p className="faint si-small">Optional: {v.setup.optional.map((s) => <span key={s.scope}><b>{s.scope}</b>, to {s.why}.</span>)} Without it that one switch says Cloudflare refused; everything else works.</p>
      <h3 className="cf-h3">Steps</h3>
      <ol className="cf-list">{v.setup.steps.map((s) => (s.startsWith('security ')
        ? <li key={s} className="cf-cmd"><div className="si-row"><CodeBlock label={s.includes('account') ? 'Account id' : 'Token'}>{s}</CodeBlock><CopyButton text={s} label="Copy" doneLabel="Copied" /></div></li>
        : <li key={s}>{s}</li>))}</ol>
      <div className="si-row"><span className="faint si-small">Token {v.setup.token ? 'found' : 'missing'} · account id {v.setup.account ? 'found' : 'missing'}</span><PillButton size="sm" onClick={onDemo}>See it with demo data</PillButton></div>
    </GlassCard>
  );
}

/** Where the project is live, first thing on its card: each custom domain (a link once active, else its status), the
 *  pages.dev address, then the live deployment's own address. Links open in the default browser (or starfield's). */
function LiveAt({ p }: { p: Project }) {
  const links = liveLinks(p);
  if (!links.length) return <p className="faint si-small">Not live anywhere yet.</p>;
  return (
    <ul className="cf-live" aria-label={`${p.name} is live at`}>
      {links.map((l) => (
        <li key={`${l.kind}-${l.label}`} className="cf-live-row" data-kind={l.kind}>
          {l.url ? <a className="mono cf-live-link" href={l.url} target="_blank" rel="noreferrer">{l.url}<span aria-hidden="true"> ↗</span></a>
            : <span className="mono cf-live-off">{l.label}</span>}
          {l.url ? <CopyButton text={l.url} label="Copy" doneLabel="Copied" ariaLabel={`Copy ${l.url}`} /> : <Badge tone={domainTone(l.status ?? '')} dot>{l.status}</Badge>}
          <span className="faint si-small">{l.kind === 'domain' ? 'custom domain' : l.kind === 'pages' ? 'pages.dev' : 'this deployment'}</span>
        </li>
      ))}
    </ul>
  );
}

function ProjectCard({ p, ask }: { p: Project; ask: (x: Pending) => void }) {
  const live = p.live;
  const rollBack = (d: Deployment) => ask({
    title: `Roll back ${p.name}`, summary: <>The site starts serving this earlier production deployment at once. You can roll forward again the same way. The deploy record gets a rollback line, so Sites and <span className="mono">deploy status</span> show it.</>,
    changes: [{ label: 'Live deployment', from: `${dep(live)}${live?.message ? ` “${live.message}”` : ''}`, to: `${dep(d)}${d.message ? ` “${d.message}”` : ''}` }],
    confirmLabel: `Roll back ${p.name}`, busyLabel: 'Rolling back…',
    run: () => change('rollback', { project: p.name, to: d.id, expectLive: live?.id ?? '' }),
  });
  const remove = (d: Deployment) => ask({
    title: `Delete a preview of ${p.name}`, summary: 'Its address stops working. Production deployments and the newest one on a branch alias are never offered.', permanent: true,
    permanentText: "Permanent: Cloudflare deletes this deployment and its files. It can't be undone.",
    changes: [{ label: 'Deployment', from: `${dep(d)} (${d.environment}${d.branch ? `, ${d.branch}` : ''})`, to: 'deleted' }, ...(d.url ? [{ label: 'Address', from: d.url.replace(/^https:\/\//, ''), to: 'gone' }] : [])],
    confirmLabel: `Delete ${d.shortId}`, busyLabel: 'Deleting…',
    run: () => change('delete', { project: p.name, id: d.id }),
  });
  const attach = () => ask({
    title: `Attach a domain to ${p.name}`, summary: <>Adds the domain to the project. DNS is not changed from here: it goes active once a CNAME points at <span className="mono">{p.name}.pages.dev</span>.</>,
    changes: [{ label: 'Custom domains', from: p.domains.map((d) => d.name).join(', ') || 'none', to: 'plus the one you type below' }],
    confirmLabel: 'Attach domain', busyLabel: 'Attaching…', field: 'domain',
    run: (name) => change('domain', { project: p.name, name }),
  });
  const cols: TableColumn<Deployment>[] = [
    { key: 'created', label: 'When', render: (d) => when(d.created), width: 120 },
    { key: 'env', label: 'Where', render: (d) => <span className="si-row">{d.live ? <Badge tone="live" dot>live</Badge> : <Badge tone={d.environment === 'production' ? 'info' : 'neutral'}>{d.environment}</Badge>}</span> },
    { key: 'commit', label: 'Commit', render: (d) => <span className="mono">{d.commit?.slice(0, 7) ?? d.shortId}</span> },
    { key: 'message', label: 'Message', truncate: true, render: (d) => <span title={d.message ?? ''}>{d.branch ? <span className="faint">{d.branch} · </span> : null}{d.message ?? ''}</span> },
    { key: 'status', label: 'Build', render: (d) => <Badge tone={stageTone(d.status)} dot>{d.status ?? '—'}</Badge> },
    {
      key: 'actions', label: <span className="visually-hidden">Actions</span>, align: 'end',
      render: (d) => <span className="si-row cf-actions">
        {canRollBack(d) && <PillButton size="sm" disabled={!live} onClick={() => rollBack(d)}>Roll back</PillButton>}
        {canDelete(d) && <PillButton size="sm" danger onClick={() => remove(d)}>Delete</PillButton>}
      </span>,
    },
  ];
  return (
    <GlassCard variant="panel" className="si-site">
      <header className="si-site-head">
        <div className="si-min">
          <h2>{p.name} {p.pipeline ? <Badge tone="info">deploy pipeline</Badge> : null}</h2>
        </div>
        {live ? <Badge tone="live" dot title={live.url ?? undefined}>live {live.commit?.slice(0, 7) ?? live.shortId} · {when(live.created)}</Badge> : <Badge tone="neutral">nothing live</Badge>}
      </header>
      <LiveAt p={p} />
      <dl className="si-facts">
        <div className="si-fact"><dt>Production branch</dt><dd className="mono">{p.productionBranch ?? '—'}</dd></div>
        <div className="si-fact"><dt>Custom domains</dt><dd><span className="si-row">
          {p.domains.length ? p.domains.map((d) => <Badge key={d.name} tone={domainTone(d.status)} dot title={d.error ?? `validation ${d.validation ?? '—'}, verification ${d.verification ?? '—'}`}>{d.name} · {d.status}</Badge>) : <span className="faint">none</span>}
          <PillButton size="sm" onClick={attach}>Attach a domain…</PillButton>
        </span></dd></div>
      </dl>
      {p.errors.length ? <p className="cf-err si-small">{p.errors.join(' · ')}</p> : null}
      <Table label={`${p.name} recent deployments`} columns={cols} rows={p.deployments} rowKey={(d) => d.id} empty="No deployments listed." />
    </GlassCard>
  );
}

function DnsTab({ v }: { v: View }) {
  const cols: TableColumn<DnsRecord>[] = [
    { key: 'type', label: 'Type', width: 80, render: (r) => <span className="mono">{r.type}</span> },
    { key: 'name', label: 'Name', render: (r) => <span className="mono">{r.name}</span> },
    { key: 'content', label: 'Points at', truncate: true, render: (r) => <span className="mono" title={r.content}>{r.content}</span> },
    { key: 'proxied', label: 'Proxy', render: (r) => (r.proxied === null ? '—' : <Badge tone={r.proxied ? 'info' : 'neutral'}>{r.proxied ? 'proxied' : 'DNS only'}</Badge>) },
    { key: 'ttl', label: 'TTL', numeric: true, render: (r) => (r.ttl === 1 ? 'auto' : r.ttl ?? '—') },
    { key: 'comment', label: 'Comment', truncate: true, render: (r) => <span className="faint">{r.comment ?? ''}</span> },
  ];
  return <>{v.zones.map((z) => (
    <GlassCard key={z.name} variant="panel" className="si-site">
      <div className="si-site-head"><h2>{z.name}</h2>{z.error ? <Badge tone="error" dot>{z.error}</Badge> : <Badge tone="live" dot>{z.status ?? 'zone'} · {z.dns.length} records</Badge>}</div>
      <p className="faint si-small">Read only. DNS changes stay in Cloudflare's dashboard for now.</p>
      <Table label={`${z.name} DNS records`} columns={cols} rows={z.dns} rowKey={(r, i) => `${r.type}-${r.name}-${i}`} empty="No records." />
    </GlassCard>
  ))}</>;
}

function AnalyticsTab({ v, ask }: { v: View; ask: (x: Pending) => void }) {
  const off = (s: AnalyticsSite) => ask({
    title: 'Turn Web Analytics auto-install off', summary: 'Cloudflare stops injecting its analytics beacon into pages on this site. Data already collected stays. You can turn it back on in the dashboard.',
    changes: [{ label: `Auto-install on ${s.host ?? s.zone ?? s.siteTag.slice(0, 8)}`, from: 'on', to: 'off' }],
    confirmLabel: 'Turn auto-install off', busyLabel: 'Turning off…',
    run: () => change('analytics-off', { siteTag: s.siteTag }),
  });
  const cols: TableColumn<AnalyticsSite>[] = [
    { key: 'host', label: 'Site', render: (s) => <span className="mono">{s.host ?? s.zone ?? s.siteTag.slice(0, 8)}</span> },
    { key: 'zone', label: 'Zone', render: (s) => <span className="mono">{s.zone ?? '—'}</span> },
    { key: 'auto', label: 'Auto-install', render: (s) => <Badge tone={s.autoInstall ? 'warn' : 'neutral'} dot>{s.autoInstall ? 'on (beacon injected)' : 'off'}</Badge> },
    { key: 'created', label: 'Since', render: (s) => when(s.created) },
    { key: 'a', label: <span className="visually-hidden">Actions</span>, align: 'end', render: (s) => (s.autoInstall ? <PillButton size="sm" onClick={() => off(s)}>Turn off…</PillButton> : null) },
  ];
  return (
    <GlassCard variant="panel" className="si-site">
      <div className="si-site-head"><h2>Web Analytics</h2>{v.analyticsError && <Badge tone="error" dot>{v.analyticsError}</Badge>}</div>
      <Table label="Web Analytics sites" columns={cols} rows={v.analytics} rowKey={(s) => s.siteTag} empty="No Web Analytics sites." />
    </GlassCard>
  );
}

function R2Tab({ v }: { v: View }) {
  if (v.bucketsError) return <EmptyState compact>{v.bucketsError.startsWith('R2 ') ? v.bucketsError : `R2: ${v.bucketsError}`}</EmptyState>;
  if (!v.buckets.length) return <EmptyState compact>No R2 buckets.</EmptyState>;
  return <>{v.buckets.map((b) => (
    <GlassCard key={b.name} variant="panel" className="si-site">
      <div className="si-site-head"><h2 className="mono">{b.name}</h2><span className="si-row"><Badge tone="neutral">{b.location ?? '—'}</Badge><Badge tone="neutral">{b.storageClass ?? '—'}</Badge><span className="faint si-small">since {when(b.created)}</span></span></div>
      {b.error ? <p className="cf-err si-small">{b.error}</p> : !b.rules.length ? <p className="faint si-small">No lifecycle rules: objects stay until deleted.</p> : (
        <ul className="cf-list">{b.rules.map((r) => (
          <li key={r.id}><Badge tone={r.enabled ? 'live' : 'neutral'} dot>{r.enabled ? 'on' : 'off'}</Badge> <b>{r.id}</b> <span className="faint">on {r.prefix || 'every object'}:</span> {[r.deleteAfter && `delete after ${r.deleteAfter}`, r.abortUploadsAfter && `abort unfinished uploads after ${r.abortUploadsAfter}`, ...r.storageClass].filter(Boolean).join('; ') || 'no transitions'}</li>
        ))}</ul>
      )}
      <p className="faint si-small">Read only.</p>
    </GlassCard>
  ))}</>;
}

export default function Cloudflare() {
  const [v, setV] = useState<View | null>(null), [err, setErr] = useState('');
  const [demo, setDemo] = useState(false), [tab, setTabState] = useState<Tab>(tabFromHash);
  const setTab = (t: Tab) => { setTabState(t); replaceRoute(`/command/cloudflare${PATHS[t]}`); };
  const [pending, setPending] = useState<Pending | null>(null), [busy, setBusy] = useState(false), [cErr, setCErr] = useState(''), [field, setField] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const reload = (o: { fresh?: boolean; demo?: boolean } = {}) => load({ ...o, demo: o.demo ?? demo }).then((x) => { setV(x); setErr(''); }).catch((e) => setErr(String(e.message ?? e)));
  useEffect(() => { void reload(); }, []);
  // The top rail changes the address without remounting this page: follow it.
  useEffect(() => { const f = () => setTabState(tabFromHash()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const ask = (x: Pending) => { setPending(x); setCErr(''); setField(''); };
  const confirm = async () => {
    if (!pending) return;
    if (pending.field === 'domain' && !field.trim()) { setCErr('Type the domain first.'); return; }
    if (v?.demo) { setCErr('Demo data: nothing was sent to Cloudflare.'); return; }
    setBusy(true); setCErr('');
    const r = await pending.run(field.trim()).catch((e) => ({ done: false, message: String(e) }));
    setBusy(false);
    if (!r.done) { setCErr(r.message); return; }
    setPending(null); setNote({ ok: true, text: r.message });
    void reload({ fresh: true });
  };
  const ready = v?.setup.ready || v?.demo;
  const counts = v ? { pages: v.projects.length, dns: v.zones.reduce((n, z) => n + z.dns.length, 0), analytics: v.analytics.length, r2: v.buckets.length } : null;
  return (
    <div className="cc-page">
      <Page title="Cloudflare" line={<>Health, analytics, Pages, domains, DNS, Web Analytics and R2 for the owner's account. Reading is free; every change asks first and names what changes. DNS and tokens are read only here. <a href="#/command">Back to the Command center</a>.</>}
        actions={<>{v && !v.demo && v.setup.ready && <Badge tone={DATA_TONE[v.data]} dot title={v.why ?? undefined}>{v.data}</Badge>}{v?.demo && <PillButton size="sm" onClick={() => { setDemo(false); void reload({ demo: false }); }}>Leave demo</PillButton>}<PillButton size="sm" onClick={() => void reload({ fresh: true })}>Refresh</PillButton></>}>
        <div className="si-stack">
          {err && <EmptyState compact>{err}</EmptyState>}
          {!v && !err && <p className="faint">Asking Cloudflare…</p>}
          {v?.demo && <p className="cf-demo si-small">Demo data: recorded Cloudflare answers with made-up ids. The confirms open so you can see them; nothing is sent.</p>}
          {note && <p className={note.ok ? 'cf-done si-small' : 'cf-err si-small'} role="status">{note.text} <button type="button" className="text-button" onClick={() => setNote(null)}>Dismiss</button></p>}
          {v && !ready && <NotSetUp v={v} onDemo={() => { setDemo(true); void reload({ demo: true }); }} />}
          {v && ready && (
            <>
              {v.errors.length > 0 && <p className="cf-err si-small">Some reads failed (the token may lack a scope): {v.errors.join(' · ')}</p>}
              <Tabs label="Cloudflare" value={tab} onChange={(t) => setTab(TABS.includes(t as Tab) ? t as Tab : 'health')} tabs={[
                { value: 'health', label: 'Health' }, { value: 'stats', label: 'Analytics' },
                { value: 'pages', label: 'Pages', meta: counts!.pages }, { value: 'dns', label: 'DNS', meta: counts!.dns },
                { value: 'analytics', label: 'Web Analytics setup', meta: counts!.analytics }, { value: 'r2', label: 'R2', meta: counts!.r2 },
              ]} />
              {tab === 'health' && <HealthTab demo={!!v.demo} />}
              {tab === 'stats' && <StatsTab demo={!!v.demo} />}
              {tab === 'pages' && (v.projects.length ? <div className="cf-projects">{v.projects.map((p) => <ProjectCard key={p.name} p={p} ask={ask} />)}</div> : <EmptyState compact>No Pages projects.</EmptyState>)}
              {tab === 'dns' && <DnsTab v={v} />}
              {tab === 'analytics' && <AnalyticsTab v={v} ask={ask} />}
              {tab === 'r2' && <R2Tab v={v} />}
              {tab !== 'stats' && tab !== 'health' && <p className="faint si-small">Read {when(v.at)}; kept for 30 s. Changes are recorded in the deploy records.</p>}
            </>
          )}
        </div>
      </Page>
      <ChangeConfirm open={!!pending} title={pending?.title ?? ''} summary={pending?.summary} changes={pending?.field === 'domain' ? (pending.changes.map((c) => ({ ...c, to: field.trim() ? `${c.from === 'none' ? '' : `${c.from}, `}${field.trim().toLowerCase()}` : 'type the domain below' }))) : pending?.changes ?? []} permanent={pending?.permanent}
        permanentText={pending?.permanentText}
        confirmLabel={pending?.confirmLabel ?? 'Confirm'} busy={busy} busyLabel={pending?.busyLabel} error={cErr || undefined}
        onConfirm={() => void confirm()} onCancel={() => { if (!busy) setPending(null); }}>
        {pending?.field === 'domain' && <TextField label="Domain" value={field} onChange={setField} placeholder="radio.viviv.io" />}
      </ChangeConfirm>
    </div>
  );
}
