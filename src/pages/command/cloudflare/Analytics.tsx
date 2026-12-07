// The Analytics tab of #/command/cloudflare (#/command/cloudflare/analytics): the viviv sites' visits, pages,
// referrers, countries, devices, browsers and Core Web Vitals (Web Analytics), and the viviv.io zone's traffic, over
// 24 hours, 7 or 30 days. Aggregates only. When the token lacks a permission, says exactly which one to add and offers
// demo data. Charts and controls are maia-ui's (StatTile, TimeSeries, RankedBars, ShareBar, Segmented).
import { useEffect, useState } from 'react';
import { Badge, EmptyState, GlassCard, PillButton, RankedBars, Segmented, ShareBar, StatTile, TimeSeries, compactNumber, formatBytes } from 'maia-ui';
import { bucketLabel, countryName, loadAnalytics, when, type AnalyticsView, type Range, type SiteStats, type ZoneStats } from './api';

const RANGE_OPTIONS = [{ value: '24h', label: '24 hours' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }] as const;
const RANGE_WORDS: Record<Range, string> = { '24h': 'the last 24 hours', '7d': 'the last 7 days', '30d': 'the last 30 days' };
const DATA_TONE = { live: 'live', partial: 'warn', missing: 'error' } as const;
const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const VITAL_STATUS = { good: 'good', 'needs improvement': 'warning', poor: 'critical' } as const;

function Needs({ a, onDemo }: { a: AnalyticsView; onDemo: () => void }) {
  return (
    <GlassCard variant="panel" className="cf-needs">
      <div className="si-site-head"><h2>Analytics needs {a.needs.length === 1 ? 'one more permission' : `${a.needs.length} more permissions`}</h2><Badge tone="warn" dot>Cloudflare said not authorised</Badge></div>
      <p className="si-small">Add {a.needs.length === 1 ? 'it' : 'them'} to the same token starfield already uses:</p>
      <ul className="cf-list">{a.needs.map((n) => <li key={n.key}><b>{n.scope}</b> <span className="faint">for {n.unlocks}</span></li>)}</ul>
      <ol className="cf-list">
        <li>Cloudflare dashboard → My Profile → API Tokens → the starfield token → Edit.</li>
        <li>Permissions → Add more → {a.needs.map((n) => n.scope.replace(/ \(viviv\.io\)$/, '')).join(', then ')}.</li>
        <li>Continue to summary → Update token. The value stays the same, so nothing changes in the Keychain. Then Refresh here.</li>
      </ol>
      <div className="si-row"><PillButton size="sm" onClick={onDemo}>See it with demo data</PillButton><span className="faint si-small">Everything else on this page works without them.</span></div>
    </GlassCard>
  );
}

function SiteCard({ s, range }: { s: SiteStats; range: Range }) {
  const has = s.visits !== null;
  const series = s.series.map((p) => ({ label: bucketLabel(p.t, range), value: p.value }));
  const v = s.vitals;
  const vital = (label: string, x: NonNullable<SiteStats['vitals']>['lcp'], unit: 'ms' | '') => (
    <StatTile label={label} value={x.p75 === null ? '—' : unit === 'ms' ? (x.p75 >= 1000 ? `${(x.p75 / 1000).toFixed(1)} s` : `${x.p75} ms`) : x.p75.toFixed(2)}
      status={x.rating ? VITAL_STATUS[x.rating] : undefined} note={x.rating ? `p75 · ${x.rating} · ${pct(x.good)} good` : 'no samples'} />
  );
  return (
    <GlassCard variant="panel" className="si-site cf-an-site">
      <header className="si-site-head">
        <div className="si-min">
          <h2><a className="cf-an-host" href={`https://${s.host}`} target="_blank" rel="noreferrer">{s.host}</a></h2>
          <span className="si-row">{s.project && <Badge tone="neutral">{s.project}</Badge>}<Badge tone={s.webAnalytics ? 'live' : 'neutral'} dot>{s.webAnalytics ? 'Web Analytics on' : 'no Web Analytics'}</Badge></span>
        </div>
      </header>
      {s.error && <p className="cf-calm si-small">{s.error.startsWith('needs ') ? `Visits ${s.error.replace(/^needs/, 'need')}.` : s.error}</p>}
      {!s.webAnalytics && !s.edge && <p className="faint si-small">No visit numbers yet: Web Analytics is off here{s.hosts.some((h) => h.endsWith('.pages.dev')) && s.host.endsWith('.pages.dev') ? ', and a pages.dev host has no zone traffic to show' : ''}.</p>}
      {(has || s.edge) && (
        <div className="cf-an-tiles">
          {has && <StatTile label="Visits" value={s.visits!} trend={series.length > 1 ? series.map((p) => p.value) : undefined} note={RANGE_WORDS[range]} />}
          {has && <StatTile label="Page views" value={s.pageViews!} note={s.visits ? `${(s.pageViews! / s.visits).toFixed(1)} per visit` : undefined} />}
          {has && s.today !== null && <StatTile label="Visits today" value={s.today} note="since midnight UTC" />}
          {s.edge && <StatTile label="Edge requests" value={s.edge.requests} note={`${compactNumber(s.edge.visits)} edge visits`} />}
          {v && vital('LCP', v.lcp, 'ms')}
          {v && vital('INP', v.inp, 'ms')}
          {v && vital('CLS', v.cls, '')}
        </div>
      )}
      {has && <TimeSeries label={`Visits to ${s.host} per ${range === '24h' ? 'hour' : 'day'}`} points={series} unit="visits" height={120} />}
      {has && (
        <div className="cf-an-grid">
          <RankedBars label="Top pages" items={s.pages} mono share empty="No page views yet." />
          <RankedBars label="Referrers" items={s.referrers} share empty="No visits yet." />
          <RankedBars label="Countries" items={s.countries.map((c) => ({ ...c, name: countryName(c.name) }))} share empty="No visits yet." />
          <ShareBar label="Devices" parts={s.devices} />
          <RankedBars label="Browsers" items={s.browsers} share max={6} empty="No visits yet." />
        </div>
      )}
    </GlassCard>
  );
}

const STATUS_TONE = { '2xx': 'good', '3xx': 'neutral', '4xx': 'warning', '5xx': 'critical' } as const;

function ZoneCard({ z, range }: { z: ZoneStats; range: Range }) {
  const series = z.series.map((p) => ({ label: bucketLabel(p.t, range), value: p.requests }));
  return (
    <GlassCard variant="panel" className="si-site cf-an-site">
      <header className="si-site-head"><h2>{z.name} <span className="faint cf-an-sub">the zone</span></h2>{z.topWindow && <Badge tone="neutral" title="Cloudflare's plan limits how far back the top lists reach">top lists: {z.topWindow}</Badge>}</header>
      {z.error ? <p className="cf-calm si-small">{z.error.startsWith('needs ') ? `Zone traffic ${z.error}.` : z.error}</p> : (
        <>
          <div className="cf-an-tiles">
            <StatTile label="Requests" value={z.requests} trend={series.length > 1 ? series.map((p) => p.value) : undefined} note={RANGE_WORDS[range]} />
            <StatTile label="Bandwidth" value={formatBytes(z.bytes)} note={`${formatBytes(z.cachedBytes)} from cache`} />
            <StatTile label="Served from cache" value={pct(z.cachedShare)} note={`${compactNumber(z.cachedRequests)} requests`} />
            <StatTile label="Page views" value={z.pageViews} note="as the edge counts them" />
            <StatTile label="Threats" value={z.threats} note="requests Cloudflare judged as threats" />
          </div>
          <TimeSeries label={`Requests to ${z.name} per ${range === '24h' ? 'hour' : 'day'}`} points={series} unit="requests" height={120} />
          <div className="cf-an-grid">
            <ShareBar label="Status codes" parts={z.status.map((s) => ({ ...s, status: STATUS_TONE[s.name as keyof typeof STATUS_TONE] ?? 'neutral' }))} />
            {z.topError ? <p className="cf-calm si-small">Top hosts and paths: {z.topError}.</p> : (
              <>
                <RankedBars label={`Hosts${z.topWindow ? ` (${z.topWindow})` : ''}`} mono share items={z.hosts.map((h) => ({ name: h.name, value: h.requests, note: `${compactNumber(h.visits)} visits` }))} empty="No requests." />
                <RankedBars label={`Top paths${z.topWindow ? ` (${z.topWindow})` : ''}`} mono items={z.paths} empty="No requests." />
              </>
            )}
            <RankedBars label="Countries (requests)" items={z.countries.map((c) => ({ ...c, name: countryName(c.name) }))} share empty="No requests." />
            {z.blockedError ? <p className="faint si-small">Blocked or challenged: {z.blockedError}.</p>
              : <RankedBars label={`Blocked or challenged${z.topWindow ? ` (${z.topWindow})` : ''}`} items={z.blocked} empty="Nothing blocked." />}
          </div>
        </>
      )}
    </GlassCard>
  );
}

export function StatsTab({ demo: pageDemo, initialRange = '7d' }: { demo: boolean; initialRange?: Range }) {
  const [range, setRange] = useState<Range>(initialRange);
  const [demo, setDemo] = useState(pageDemo);
  const [a, setA] = useState<AnalyticsView | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const load = (o: { fresh?: boolean } = {}, r = range, dm = demo) => { setBusy(true); return loadAnalytics({ range: r, demo: dm, fresh: o.fresh }).then((x) => { setA(x); setErr(''); }).catch((e) => setErr(String(e.message ?? e))).finally(() => setBusy(false)); };
  useEffect(() => { setDemo(pageDemo); void load({}, range, pageDemo); }, [pageDemo]);
  const pick = (r: Range) => { setRange(r); void load({}, r); };
  const toDemo = (on: boolean) => { setDemo(on); void load({}, range, on); };
  return (
    <div className="cf-an" aria-busy={busy}>
      <div className="cf-an-filters">
        <Segmented label="Range" value={range} options={RANGE_OPTIONS} onChange={pick} />
        {a && !a.demo && a.ready && <Badge tone={DATA_TONE[a.data]} dot title={a.why ?? undefined}>{a.data}</Badge>}
        {a?.demo && !pageDemo && <PillButton size="sm" onClick={() => toDemo(false)}>Leave demo</PillButton>}
        <PillButton size="sm" onClick={() => void load({ fresh: true })}>Refresh</PillButton>
      </div>
      {a?.demo && <p className="cf-demo si-small">Demo data: made-up numbers in Cloudflare's shapes. Nothing here is real traffic.</p>}
      {err && <EmptyState compact>{err}</EmptyState>}
      {!a && !err && <p className="faint">Asking Cloudflare…</p>}
      {a && !a.ready && <EmptyState compact>Cloudflare is not set up yet ({a.why}).</EmptyState>}
      {a && a.ready && (
        <div className={busy ? 'cf-an-body cf-an-busy' : 'cf-an-body'}>
          {a.needs.length > 0 && !a.demo && <Needs a={a} onDemo={() => toDemo(true)} />}
          {a.errors.length > 0 && <p className="cf-err si-small">Some reads failed: {a.errors.join(' · ')}</p>}
          <h3 className="cf-h3">Sites</h3>
          {a.sites.some((s) => !s.webAnalytics) && (() => {
            const off = a.sites.filter((s) => !s.webAnalytics), all = off.length === a.sites.length;
            return <p className="faint si-small">{all ? 'None of the viviv sites has Web Analytics on' : `No Web Analytics on ${off.map((s) => s.host).join(', ')}`}, so visits, pages and vitals can't be shown for {all || off.length > 1 ? 'them' : 'it'} yet; zone numbers per host still show once the zone is readable. To turn it on: Cloudflare → Workers &amp; Pages → the project → Metrics → Web Analytics → Enable. starfield doesn't change it.</p>;
          })()}
          {a.sites.length ? a.sites.map((s) => <SiteCard key={s.host} s={s} range={range} />) : <EmptyState compact>No Pages projects.</EmptyState>}
          {a.otherSites > 0 && <p className="faint si-small">{a.otherSites} Web Analytics site{a.otherSites === 1 ? '' : 's'} on {a.otherSites === 1 ? 'a host' : 'hosts'} outside viviv left out.</p>}
          <h3 className="cf-h3">Zone</h3>
          {a.zones.map((z) => <ZoneCard key={z.name} z={z} range={range} />)}
          <p className="faint si-small">Read {when(a.at)}; kept for 60 s. Aggregate numbers only: no visitor, address or browser string is ever read.</p>
        </div>
      )}
    </div>
  );
}
