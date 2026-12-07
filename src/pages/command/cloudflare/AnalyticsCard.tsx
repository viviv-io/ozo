// The Command center's Site visits card (dev build only): one line per viviv site with visits today and a 7-day
// trend, from /api/cloudflare/analytics (aggregates only), and a way into #/command/cloudflare/analytics. Reads only.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton, Sparkline, compactNumber } from 'maia-ui';
import { loadAnalytics, type AnalyticsView } from './api';
import '../sites/sites.css';
import './cloudflare.css';

export default function AnalyticsCard() {
  const [a, setA] = useState<AnalyticsView | null>(null), [err, setErr] = useState(false);
  useEffect(() => { loadAnalytics({ range: '7d' }).then(setA).catch(() => setErr(true)); }, []);
  const needs = a?.needs ?? [];
  return (
    <GlassCard variant="panel" className="si-card">
      <div className="si-card-row">
        <div className="cf-visits">
          <b>Site visits</b>
          <p className="dim si-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).' : !a ? 'Checking…'
              : !a.ready ? 'Cloudflare is not set up yet.'
              : needs.length ? <>The token needs {needs.map((n) => n.scope).join(' and ')} to show visits.</>
              : 'Today and the last 7 days (Cloudflare Web Analytics).'}
          </p>
          {a?.ready && (
            <ul className="cf-visits-list">
              {a.sites.map((s) => (
                <li key={s.host} className="cf-visits-row">
                  <span className="mono cf-visits-host">{s.host}</span>
                  {s.visits !== null ? <>
                    <span className="cf-visits-num"><b>{compactNumber(s.today ?? 0)}</b> <span className="faint">today</span></span>
                    <span className="cf-visits-num"><b>{compactNumber(s.visits)}</b> <span className="faint">7 d</span></span>
                    <Sparkline label={`${s.host} visits, last 7 days`} values={s.series.map((p) => p.value)} width={80} height={20} />
                  </> : <span className="faint cf-visits-none">{s.webAnalytics ? (s.error?.startsWith('needs ') ? 'waiting on the permission' : s.error ?? '—') : s.edge ? `no Web Analytics · ${compactNumber(s.edge.visits)} edge visits` : 'no Web Analytics'}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="si-card-row">
          {a && a.ready && a.data !== 'live' && <Badge tone={a.data === 'missing' ? 'error' : 'warn'} dot title={a.why ?? undefined}>{a.data}</Badge>}
          <LinkButton href="#/command/cloudflare/analytics" variant="pill" size="sm">Open analytics</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
