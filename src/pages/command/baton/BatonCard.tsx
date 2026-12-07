// The Command center's baton card (dev build only): how many jobs in each state and how many wait on the owner, with a
// way into #/command/baton. Reads only.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { load, STATE_TITLE, STATE_TONE, type Overview, type State } from './api';
import '../sites/sites.css';

const ORDER: readonly State[] = ['open', 'claimed', 'blocked', 'done'];

export default function BatonCard() {
  const [v, setV] = useState<Overview | null>(null), [err, setErr] = useState(false);
  useEffect(() => { load().then(setV).catch(() => setErr(true)); }, []);
  const w = v?.counts.waiting ?? 0;
  return (
    <GlassCard variant="panel" className="si-card">
      <div className="si-card-row">
        <div>
          <b>Baton</b>
          <p className="dim si-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).' : !v ? 'Checking…'
              : v.data === 'missing' ? (v.why ?? 'Could not read baton.')
              : w ? <><b>{w} waiting on you</b>, {v.issues.length} job{v.issues.length === 1 ? '' : 's'} in all.</> : <>Nothing waiting on you; {v.issues.length} job{v.issues.length === 1 ? '' : 's'} in all.</>}
          </p>
          {v && v.data !== 'missing' && <div className="si-row si-card-dots">{ORDER.map((s) => <Badge key={s} tone={STATE_TONE[s]} dot>{STATE_TITLE[s].toLowerCase()} {v.counts[s]}</Badge>)}</div>}
        </div>
        <div className="si-card-row">
          {w > 0 && <Badge tone="warn" dot>{w} waiting</Badge>}
          <LinkButton href="#/command/baton" variant="pill" size="sm">Open baton</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
