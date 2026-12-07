// The Health tab of #/command/cloudflare: what the owner would open Cloudflare's dashboard to check, on one page and
// read only. Per site: how old the live deploy is, whether its build passed, failed builds newer than it, commits the
// repo has that are not deployed, the preview next to production, the smoke test, domains and SSL, Web Analytics
// (an explicit off row, never invented numbers), the deployment timeline. Then the zone's traffic over 7 days and an
// attention list. A missing permission names the scope to add. Controls and charts are maia-ui's.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, BottomTabBar, Collapsible, GlyphMark, EmptyState, GlassCard, PillButton, RankedBars, ShareBar, StatTile, Table, TimeSeries, compactNumber, formatBytes, type GlyphPart, type TableColumn } from 'maia-ui';
import { bucketLabel, countryName, domainTone, loadHealth, stageTone, when, type Attention as Attn, type DeployBrief, type HealthView, type SiteHealth, type ZoneBrief } from './api';

const LEVEL_TONE = { bad: 'error', warn: 'warn', info: 'info' } as const;
const STATUS_TONE = { '2xx': 'good', '3xx': 'neutral', '4xx': 'warning', '5xx': 'critical' } as const;
const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
export const ageText = (h: number | null) => (h === null ? '—' : h < 1 ? 'under an hour' : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`);
const sha = (c: string | null, id: string) => (c ? c.slice(0, 7) : id);

function Attention({ h, fold }: { h: HealthView; fold?: number }) {
  const row = (a: Attn, i: number) => <li key={`${a.title}-${i}`}><Badge tone={LEVEL_TONE[a.level]} dot>{a.level === 'bad' ? 'failed' : a.level === 'warn' ? 'check' : 'note'}</Badge> <b>{a.title}</b> <span className="faint">{a.detail}</span></li>;
  const shown = fold ? h.attention.slice(0, fold) : h.attention, rest = fold ? h.attention.slice(fold) : [];
  return (
    <GlassCard variant="panel" className="cf-hl-attn">
      <header className="si-site-head"><h2>Needs a Look</h2><Badge tone={h.attention.some((a) => a.level === 'bad') ? 'error' : h.attention.length ? 'warn' : 'live'} dot>{h.attention.length ? `${h.attention.length} item${h.attention.length === 1 ? '' : 's'}` : 'all clear'}</Badge></header>
      {h.attention.length === 0 ? <p className="faint si-small">Nothing failed, nothing off, nothing waiting.</p> : (
        <>
          <ul className="cf-hl-list">{shown.map(row)}</ul>
          {rest.length > 0 && <Collapsible title="Show the Rest" meta={<span className="faint">{rest.length} more</span>}><ul className="cf-hl-list">{rest.map((a, i) => row(a, i + shown.length))}</ul></Collapsible>}
        </>
      )}
      <p className="faint si-small">Read only. Changes (roll back, delete, domains) stay on the Pages tab behind a confirm.</p>
    </GlassCard>
  );
}

/** A site's worst open item, for the rail's dot: failed → red, check → amber, else green. */
export const siteState = (attention: Attn[], site: string): 'bad' | 'warn' | 'ok' => {
  const mine = attention.filter((a) => a.site === site);
  return mine.some((a) => a.level === 'bad') ? 'bad' : mine.some((a) => a.level === 'warn') ? 'warn' : 'ok';
};
const note = (s: SiteHealth, attention: Attn[]) => attention.find((a) => a.site === s.site && a.level === 'bad')?.detail ?? null;

function SiteTiles({ s }: { s: SiteHealth }) {
  const nd = s.notDeployed;
  return (
    <div className="cf-an-tiles">
      <StatTile label="Live Deploy Age" value={ageText(s.live?.ageHours ?? null)} note={s.live ? `since ${when(s.live.at)}` : 'nothing is live'} />
      <StatTile label="Newest Build" value={s.latest?.status ?? '—'} status={s.latest?.status === 'success' ? 'good' : s.latest?.status ? 'critical' : undefined} note={s.latest ? `${s.latest.environment} · ${sha(s.latest.commit, s.latest.shortId)} · ${when(s.latest.at)}` : 'none listed'} />
      <StatTile label="Not Deployed" value={nd.value === null ? '—' : nd.value} status={nd.value && nd.value > 0 ? 'warning' : nd.value === 0 ? 'good' : undefined} note={nd.value === null ? `unknown: ${nd.why}` : `commit${nd.value === 1 ? '' : 's'} past what is live`} />
      <StatTile label="Smoke Test" value={s.smoke?.result ?? '—'} status={s.smoke ? (s.smoke.result === 'pass' ? 'good' : 'critical') : undefined} note={s.smoke ? `on the live deploy · ${when(s.smoke.at)}` : 'no result recorded'} />
      <StatTile label="Edge Visits" value={s.edge ? s.edge.visits : '—'} status={s.edge && s.edge.visits === 0 ? 'warning' : undefined} note={s.edge ? `${compactNumber(s.edge.requests)} requests, 7 days` : 'not read'} />
    </div>
  );
}
function PreviewFact({ s }: { s: SiteHealth }) {
  return s.preview ? (
    <span className="si-row"><Badge tone={s.preview.sameCommit ? 'live' : s.preview.newerThanLive ? 'warn' : 'neutral'} dot>{s.preview.sameCommit ? 'same commit as live' : s.preview.newerThanLive ? 'preview is newer than live' : 'preview is older than live'}</Badge>
      <span className="mono si-small">preview {sha(s.preview.brief.commit, s.preview.brief.shortId)} · {when(s.preview.brief.at)}</span><span className="faint si-small">live {sha(s.live?.commit ?? null, s.live?.shortId ?? '—')} · {when(s.live?.at ?? null)}</span>{s.waiting ? <Badge tone="info">{s.waiting} waiting for your yes</Badge> : null}</span>
  ) : <span className="faint">No successful preview listed.</span>;
}
function WebFact({ s }: { s: SiteHealth }) {
  return <span className="si-row"><Badge tone={s.webAnalytics.state === 'on' ? 'live' : s.webAnalytics.state === 'off' ? 'warn' : 'neutral'} dot>{s.webAnalytics.state === 'on' ? 'on' : s.webAnalytics.state === 'off' ? 'off, owner turns it on' : 'unknown'}</Badge><span className="faint si-small">{s.webAnalytics.note}</span></span>;
}
function DomainFact({ s }: { s: SiteHealth }) {
  return <span className="si-row">{s.domains.length ? s.domains.map((d) => <Badge key={d.name} tone={domainTone(d.status)} dot title={d.error ?? undefined}>{d.name} · {d.status}{d.ssl ? ` · SSL ${d.ssl}` : ''}</Badge>) : <span className="faint">no custom domain</span>}</span>;
}
function Timeline({ s }: { s: SiteHealth }) {
  const cols: TableColumn<DeployBrief>[] = [
    { key: 'at', label: 'When', render: (d) => when(d.at), width: 120 },
    { key: 'env', label: 'Where', render: (d) => <Badge tone={d.environment === 'production' ? 'info' : 'neutral'}>{d.environment}</Badge> },
    { key: 'commit', label: 'Commit', render: (d) => <span className="mono">{sha(d.commit, d.shortId)}</span> },
    { key: 'msg', label: 'Message', truncate: true, render: (d) => <span title={d.message ?? ''}>{d.branch ? <span className="faint">{d.branch} · </span> : null}{d.message ?? ''}</span> },
    { key: 'status', label: 'Build', render: (d) => <Badge tone={stageTone(d.status)} dot>{d.status ?? '—'}</Badge> },
  ];
  return <Table label={`${s.site} deployment timeline`} columns={cols} rows={s.timeline} rowKey={(d, i) => `${d.shortId}-${i}`} empty="No deployments listed." />;
}
const Failed = ({ s }: { s: SiteHealth }) => (s.failed.length ? <p className="cf-err si-small">{s.failed.length} build{s.failed.length === 1 ? '' : 's'} failed after what is live: {s.failed.map((f) => `${f.shortId} (${f.environment}${f.commit ? `, ${f.commit.slice(0, 7)}` : ''}, ${when(f.at)})`).join('; ')}.</p> : null);

/** One site, wide: its tiles, preview against production, Web Analytics, domains, and the timeline. */
function SiteDetail({ s, attention }: { s: SiteHealth; attention: Attn[] }) {
  const state = siteState(attention, s.site);
  return (
    <GlassCard variant="panel" className="si-site cf-hl-site">
      <header className="si-site-head">
        <div className="si-min"><h2><span className="cf-dot" data-s={state} aria-hidden="true" /> {s.site}</h2></div>
        {s.live ? <Badge tone={s.live.build === 'success' ? 'live' : 'warn'} dot>live {sha(s.live.commit, s.live.shortId)} · {ageText(s.live.ageHours)} old</Badge> : <Badge tone="neutral">nothing live</Badge>}
      </header>
      {note(s, attention) && <p className="cf-calm si-small">{note(s, attention)}</p>}
      <SiteTiles s={s} /><Failed s={s} />
      <dl className="si-facts">
        <div className="si-fact"><dt>Preview vs Production</dt><dd><PreviewFact s={s} /></dd></div>
        <div className="si-fact"><dt>Web Analytics</dt><dd><WebFact s={s} /></dd></div>
        <div className="si-fact"><dt>Domains and SSL</dt><dd><DomainFact s={s} /></dd></div>
      </dl>
      <h3 className="cf-h3">Deployment Timeline</h3>
      <Timeline s={s} />
    </GlassCard>
  );
}
/** One site, narrow: the tiles, then everything else behind expanders. One thing per screen. */
function SiteNarrow({ s, attention, bare }: { s: SiteHealth; attention: Attn[]; bare?: boolean }) {
  const Wrap = ({ children }: { children: ReactNode }) => (bare ? <div className="cf-hl-bare">{children}</div> : <GlassCard variant="panel" className="si-site cf-hl-site"><header className="si-site-head"><h2><span className="cf-dot" data-s={siteState(attention, s.site)} aria-hidden="true" /> {s.site}</h2></header>{children}</GlassCard>);
  return (
    <Wrap>
      <SiteTiles s={s} /><Failed s={s} />
      <Collapsible title="Preview vs Production"><PreviewFact s={s} /></Collapsible>
      <Collapsible title="Domains and SSL"><DomainFact s={s} /></Collapsible>
      <Collapsible title="Web Analytics"><WebFact s={s} /></Collapsible>
      <Collapsible title="Deployment Timeline" meta={<span className="faint">{s.timeline.length}</span>}>
        <ol className="cf-tl">{s.timeline.map((d, i) => <li key={`${d.shortId}-${i}`} data-s={d.status && d.status !== 'success' ? 'bad' : d.environment === 'production' ? 'live' : 'pre'}><span><b>{d.message ?? d.shortId}</b> <span className="mono faint">{sha(d.commit, d.shortId)}</span></span><span className="faint si-small">{when(d.at)} · {d.environment} · {d.status ?? '—'}</span></li>)}</ol>
      </Collapsible>
    </Wrap>
  );
}

function ZoneCard({ z }: { z: ZoneBrief }) {
  const series = z.series.map((p) => ({ label: bucketLabel(p.t, '7d'), value: p.requests }));
  return (
    <GlassCard variant="panel" className="si-site cf-hl-site">
      <header className="si-site-head"><h2>{z.name} <span className="faint cf-an-sub">the zone, 7 days</span></h2>{z.note && <Badge tone="neutral">{z.note.replace(/\.$/, '')}</Badge>}</header>
      {z.error ? <p className="cf-calm si-small">{z.error.startsWith('needs ') ? `Zone traffic ${z.error}.` : z.error}</p> : (
        <>
          <div className="cf-an-tiles">
            <StatTile label="Requests" value={z.requests} trend={series.length > 1 ? series.map((p) => p.value) : undefined} note="last 7 days" />
            <StatTile label="Served from cache" value={pct(z.cachedShare)} status={z.cachedShare === null ? undefined : z.cachedShare >= 0.5 ? 'good' : 'warning'} note={z.cachedShare === null ? 'no requests to compare' : `${Math.round((1 - z.cachedShare) * 100)}% went to the origin`} />
            <StatTile label="Threats" value={z.threats} status={z.threats > 0 ? 'warning' : 'good'} note="judged by Cloudflare" />
            <StatTile label="Bandwidth" value={formatBytes(z.bytes)} note="edge to visitors" />
          </div>
          <TimeSeries label={`Requests to ${z.name} per day`} points={series} unit="requests" height={110} />
          <div className="cf-an-grid">
            <RankedBars label="Top paths" mono items={z.paths} empty="No requests in the window." />
            <RankedBars label="Countries" items={z.countries.map((c) => ({ ...c, name: countryName(c.name) }))} share empty="No requests." />
            <ShareBar label="Status codes" parts={z.status.map((s) => ({ ...s, status: STATUS_TONE[s.name as keyof typeof STATUS_TONE] ?? 'neutral' }))} />
          </div>
        </>
      )}
    </GlassCard>
  );
}

const P = (el: GlyphPart['el'], a: GlyphPart['a']): GlyphPart => ({ el, a });
const G_NEEDS = [P('path', { d: 'M24 8 L42 38 H6 Z' }), P('path', { d: 'M24 19 V28' }), P('path', { d: 'M24 33 V34' })];
const G_SITES = [P('circle', { cx: 24, cy: 24, r: 16 }), P('ellipse', { cx: 24, cy: 24, rx: 7, ry: 16 }), P('path', { d: 'M8 24 H40' })];
const G_TRAFFIC = [P('path', { d: 'M7 36 L17 24 L25 30 L41 12' }), P('path', { d: 'M33 12 H41 V20' })];
const icon = (parts: GlyphPart[]) => <GlyphMark parts={parts} size={22} look="line" />;
type Screen = 'needs' | 'sites' | 'traffic';

/** The zone on a phone: four tiles, then each list behind an expander. */
function ZoneNarrow({ z }: { z: ZoneBrief }) {
  const series = z.series.map((p) => ({ label: bucketLabel(p.t, '7d'), value: p.requests }));
  if (z.error) return <p className="cf-calm si-small">{z.error.startsWith('needs ') ? `Zone traffic ${z.error}.` : z.error}</p>;
  return (
    <>
      <div className="cf-an-tiles">
        <StatTile label="Requests" value={z.requests} trend={series.length > 1 ? series.map((p) => p.value) : undefined} note="7 days" />
        <StatTile label="From Cache" value={pct(z.cachedShare)} status={z.cachedShare === null ? undefined : z.cachedShare >= 0.5 ? 'good' : 'warning'} note="served by the edge" />
        <StatTile label="Threats" value={z.threats} status={z.threats > 0 ? 'warning' : 'good'} note="by Cloudflare" />
        <StatTile label="Bandwidth" value={formatBytes(z.bytes)} note="to visitors" />
      </div>
      <Collapsible title="Top Paths"><RankedBars label="Top paths" mono items={z.paths} empty="No requests in the window." /></Collapsible>
      <Collapsible title="Countries"><RankedBars label="Countries" items={z.countries.map((c) => ({ ...c, name: countryName(c.name) }))} share empty="No requests." /></Collapsible>
      <Collapsible title="Status Codes"><ShareBar label="Status codes" parts={z.status.map((x) => ({ ...x, status: STATUS_TONE[x.name as keyof typeof STATUS_TONE] ?? 'neutral' }))} /></Collapsible>
    </>
  );
}

/** True while the container is narrower than `px` (a phone, or a narrow pane). */
function useNarrow(px: number): [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const fit = () => setNarrow(el.clientWidth < px);
    fit(); const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, [px]);
  return [ref, narrow];
}

export function HealthTab({ demo: pageDemo }: { demo: boolean }) {
  const [h, setH] = useState<HealthView | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(pageDemo), [sel, setSel] = useState<string | null>(null), [screen, setScreen] = useState<Screen>('needs');
  const [wrap, narrow] = useNarrow(680);
  const load = (o: { fresh?: boolean } = {}, dm = demo) => { setBusy(true); return loadHealth({ demo: dm, fresh: o.fresh }).then((x) => { setH(x); setErr(''); }).catch((e) => setErr(String(e.message ?? e))).finally(() => setBusy(false)); };
  useEffect(() => { setDemo(pageDemo); void load({}, pageDemo); }, [pageDemo]);
  // Sites with something to look at first; the open site is the worst one until the owner picks another.
  const ordered = useMemo(() => {
    if (!h) return [];
    const rank = { bad: 0, warn: 1, ok: 2 };
    return [...h.sites].sort((a, b) => rank[siteState(h.attention, a.site)] - rank[siteState(h.attention, b.site)]);
  }, [h]);
  const open = ordered.find((x) => x.site === sel) ?? ordered[0] ?? null;
  const side: ReactNode = h && h.ready && (
    <>
      <Attention h={h} />
      {h.needs.length > 0 && !h.demo && (
        <GlassCard variant="panel" className="cf-needs">
          <header className="si-site-head"><h2>Cloudflare Said Not Authorised</h2><Badge tone="warn" dot>token permission</Badge></header>
          <p className="si-small">Add {h.needs.length === 1 ? 'this' : 'these'} to the token starfield already uses, then Refresh:</p>
          <ul className="cf-list">{h.needs.map((n) => <li key={n.scope}><b>{n.scope}</b> <span className="faint">for {n.unlocks}</span></li>)}</ul>
        </GlassCard>
      )}
    </>
  );
  return (
    <div className="cf-an" aria-busy={busy} ref={wrap}>
      <div className="cf-an-filters">
        <PillButton size="sm" onClick={() => void load({ fresh: true })}>Refresh</PillButton>
        {h?.demo && !pageDemo && <PillButton size="sm" onClick={() => { setDemo(false); void load({}, false); }}>Leave demo</PillButton>}
        {h && <span className="faint si-small">Read {when(h.at)}</span>}
      </div>
      {h?.demo && <p className="cf-demo si-small">Demo data: recorded Cloudflare answers with made-up ids and numbers. Nothing here is real.</p>}
      {err && <EmptyState compact>{err}</EmptyState>}
      {!h && !err && <p className="faint">Asking Cloudflare…</p>}
      {h && !h.ready && <EmptyState compact>Cloudflare is not set up yet ({h.why}).</EmptyState>}
      {h && h.ready && (
        <div className={`${busy ? 'cf-an-body cf-an-busy' : 'cf-an-body'} cf-hl-split`} data-narrow={narrow ? '' : undefined}>
          {narrow ? (
            <>
              {screen === 'needs' && side}
              {screen === 'sites' && (ordered.length ? <div className="cf-hl-acc">{ordered.map((x) => (
                <Collapsible key={x.site} title={x.site} defaultOpen={x.site === open?.site} meta={<span className="si-row"><span className={`cf-dot`} data-s={siteState(h.attention, x.site)} aria-hidden="true" /><span className="faint si-small">{ageText(x.live?.ageHours ?? null)}</span></span>}><SiteNarrow s={x} attention={h.attention} bare /></Collapsible>
              ))}</div> : <EmptyState compact>No Pages projects.</EmptyState>)}
              {screen === 'traffic' && (h.zones.length ? h.zones.map((z) => <div key={z.name} className="cf-hl-zone"><h3 className="cf-h3">{z.name}, 7 Days</h3><ZoneNarrow z={z} /></div>) : <EmptyState compact>No zone traffic could be read.</EmptyState>)}
              <div className="cf-hl-bar"><BottomTabBar label="Cloudflare screens" value={screen} onChange={(x) => setScreen(x as Screen)} tabs={[
                { id: 'needs', label: 'Needs', icon: icon(G_NEEDS), badge: h.attention.length },
                { id: 'sites', label: 'Sites', icon: icon(G_SITES) },
                { id: 'traffic', label: 'Traffic', icon: icon(G_TRAFFIC) },
              ]} /></div>
            </>
          ) : (
            <>
              <nav className="cf-hl-rail" aria-label="Sites">
                {ordered.map((x) => {
                  const st = siteState(h.attention, x.site);
                  return <button key={x.site} type="button" className="cf-hl-rail-i" aria-current={x.site === open?.site ? 'true' : undefined} onClick={() => setSel(x.site)}><span className="cf-dot" data-s={st} aria-hidden="true" /><span className="cf-hl-rail-n">{x.site}</span><span className="faint si-small">{ageText(x.live?.ageHours ?? null)}</span></button>;
                })}
              </nav>
              <div className="cf-hl-main">{open ? <SiteDetail s={open} attention={h.attention} /> : <EmptyState compact>No Pages projects.</EmptyState>}</div>
              <div className="cf-hl-side">
                {side}
                {h.zones.length ? h.zones.map((z) => <ZoneCard key={z.name} z={z} />) : <EmptyState compact>No zone traffic could be read.</EmptyState>}
              </div>
            </>
          )}
          {h.gaps.length > 0 && <p className="faint si-small cf-hl-gaps">Not read: {h.gaps.join(' · ')}</p>}
        </div>
      )}
    </div>
  );
}
