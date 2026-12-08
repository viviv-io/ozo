// The Command center's Sites card (dev build only): each live site's health dot, how many commits are not deployed,
// a deploy running or waiting for the owner's yes, and a way into #/command/sites.
import { Badge, StatusDot, SummaryCard, plural, useLoad } from 'maia-ui';
import { load, TITLES } from './api';
import { DEV_HINT } from '../devHint';
import './sites.css';

export default function SitesCard() {
  const { data: d, error } = useLoad(load);
  const live = d?.sites.filter((s) => s.live) ?? [];
  const behind = live.reduce((n, s) => n + (s.repo.behind ?? 0), 0);
  const run = d?.status.running;
  return (
    <SummaryCard title="Sites" status={error ? 'error' : !d ? 'loading' : 'ready'} loadingText="Checking…" errorText="Could not ask" errorHint={DEV_HINT}
      line={<>{plural(live.length, 'live site')}{behind ? <>, {plural(behind, 'commit')} not deployed</> : null}.{run ? <> Deploying {TITLES[run.site] ?? run.site} now.</> : null}</>}
      badges={run?.waiting && <Badge tone="warn" dot>Waiting for your yes</Badge>}
      href="#/command/sites" openLabel="Open sites">
      {d && <div className="si-row si-card-dots">{live.map((s) => <StatusDot key={s.id} state={s.health.state} title={`${s.id}: ${s.health.state}${s.health.code ? ` (${s.health.code})` : ''}`}>{TITLES[s.id] ?? s.id}</StatusDot>)}</div>}
    </SummaryCard>
  );
}
