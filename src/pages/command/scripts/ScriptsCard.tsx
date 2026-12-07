// The Command center's scripts card (dev build only): how many scripts, how many can run from the page, how many need
// you. Links to #/command/scripts.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../../api';
import type { Scripts } from '../../../../modules/scripts/types';
import './scripts.css';

export default function ScriptsCard() {
  const [d, setD] = useState<Scripts | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Scripts>('/api/scripts').then(setD).catch(() => setErr(true)); }, []);
  const n = d?.scripts.length ?? 0;
  const runs = d?.scripts.filter((s) => s.run.length).length ?? 0;
  const needs = d?.scripts.filter((s) => s.needs_you.length).length ?? 0;
  return (
    <GlassCard variant="panel" className="sc-card">
      <div className="sc-card-row">
        <div>
          <b>Scripts and tools</b>
          <p className="dim sc-card-line">
            {err ? 'Could not read the scripts list (is the dev server running with --dev?).'
              : !d ? 'Reading…'
              : <>{n} scripts with how to run each. {runs} can run read-only checks from here; the rest are copy only.</>}
          </p>
        </div>
        <div className="sc-card-row">
          {needs > 0 && <Badge tone="warn" dot>{needs} need you</Badge>}
          {(d?.problems.length ?? 0) > 0 && <Badge tone="error" dot>{d!.problems.length} problems</Badge>}
          <LinkButton href="#/command/scripts" variant="pill" size="sm">Open scripts</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
