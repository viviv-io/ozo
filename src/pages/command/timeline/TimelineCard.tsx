// The Command center's timeline card (dev build only): how many features, the newest, what waits on the owner, and a
// spectrum strip of the last day's features by area. Links to #/command/timeline.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../../api';
import type { Timeline } from '../../../../modules/timeline/types';
import { AREA_COLOR } from './geometry';
import { fmtWhen } from './format';
import './timeline.css';
import { useAreaTheme } from './areaTheme';

export default function TimelineCard() {
  useAreaTheme(); // area colours come from the theme's clip palette
  const [t, setT] = useState<Timeline | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Timeline>('/api/timeline').then(setT).catch(() => setErr(true)); }, []);
  const f = t?.features ?? [];
  const newest = f[f.length - 1];
  const waiting = f.filter((x) => x.status === 'waiting on you').length;
  const recent = f.slice(-48);
  return (
    <GlassCard variant="panel" className="tl-card">
      <div className="tl-card-row">
        <div className="tl-card-text">
          <b>Feature timeline</b>
          <p className="dim tl-card-line">
            {err ? 'Could not read the timeline (is the dev server running with --dev?).'
              : !t ? 'Gathering…'
              : !newest ? 'Nothing landed yet.'
              : <>{f.length} features. Newest: {newest.title} ({fmtWhen(newest)}).</>}
          </p>
          {recent.length > 0 && <div className="tl-card-strip" aria-hidden="true">
            {recent.map((x) => <i key={x.id} style={{ background: AREA_COLOR[x.area] }} data-waiting={x.status === 'waiting on you' || undefined} />)}
          </div>}
        </div>
        <div className="tl-card-row">
          {waiting > 0 && <Badge tone="warn" dot>{waiting} waiting on you</Badge>}
          <LinkButton href="#/command/timeline" variant="pill" size="sm">Open timeline</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
