// The Command center's health card (dev build only): "N of M services up", what to look at, and a link to #/command/health.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../../api';
import type { Health } from '../../../../modules/health/types';
import './health.css';

export default function HealthCard() {
  const [d, setD] = useState<Health | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Health>('/api/health/all').then(setD).catch(() => setErr(true)); }, []);
  const up = d?.services.filter((s) => s.up).length ?? 0;
  return (
    <GlassCard variant="panel" className="hl-card">
      <div className="hl-card-row">
        <div>
          <b>Health</b>
          <p className="dim hl-card-line">
            {err ? 'Could not check (is the dev server running with --dev?).'
              : !d ? 'Checking…'
              : <>{up} of {d.services.length} services up, {d.repos.length} repos, {d.loginItems.length} login items. {d.ok ? 'All good.' : d.problems.slice(0, 2).join('; ') + '.'}</>}
          </p>
        </div>
        <div className="hl-card-row">
          {d && (d.ok ? <Badge tone="live" dot>all good</Badge> : <Badge tone="warn" dot>{d.problems.length} to look at</Badge>)}
          <LinkButton href="#/command/health" variant="pill" size="sm">Open health</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
