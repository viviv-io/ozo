// The Command center's Sites card (dev build only): each live site's health dot, how many commits are not deployed,
// a deploy running or waiting for the owner's yes, and a way into #/command/sites.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { load, stateTone, TITLES, type Overview } from './api';
import './sites.css';

export default function SitesCard() {
  const [d, setD] = useState<Overview | null>(null), [err, setErr] = useState(false);
  useEffect(() => { load().then(setD).catch(() => setErr(true)); }, []);
  const live = d?.sites.filter((s) => s.live) ?? [];
  const behind = live.reduce((n, s) => n + (s.repo.behind ?? 0), 0);
  const run = d?.status.running;
  return (
    <GlassCard variant="panel" className="si-card">
      <div className="si-card-row">
        <div>
          <b>Sites</b>
          <p className="dim si-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).' : !d ? 'Checking…'
              : <>{live.length} live site{live.length === 1 ? '' : 's'}{behind ? <>, {behind} commit{behind === 1 ? '' : 's'} not deployed</> : null}.{run ? <> Deploying {TITLES[run.site] ?? run.site} now.</> : null}</>}
          </p>
          {d && <div className="si-row si-card-dots">{live.map((s) => <Badge key={s.id} tone={stateTone(s.health.state)} dot title={`${s.id}: ${s.health.state}${s.health.code ? ` (${s.health.code})` : ''}`}>{TITLES[s.id] ?? s.id}</Badge>)}</div>}
        </div>
        <div className="si-card-row">
          {run?.waiting && <Badge tone="warn" dot>Waiting for your yes</Badge>}
          <LinkButton href="#/command/sites" variant="pill" size="sm">Open sites</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
