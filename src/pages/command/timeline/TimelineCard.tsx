// The Command center's timeline card (dev build only): how many features, the newest, what waits on the owner, and a
// spectrum strip of the last day's features by area. Links to #/command/timeline.
import { Badge, SummaryCard, plural, useLoad } from 'maia-ui';
import { get } from '../../../api';
import type { Timeline } from '../../../../modules/timeline/types';
import { AREA_COLOR } from './geometry';
import { fmtWhen } from './format';
import { DEV_HINT } from '../devHint';
import './timeline.css';
import { useAreaTheme } from './areaTheme';

export default function TimelineCard() {
  useAreaTheme(); // area colours come from the theme's clip palette
  const { data: t, error } = useLoad(() => get<Timeline>('/api/timeline'));
  const f = t?.features ?? [];
  const newest = f[f.length - 1];
  const waiting = f.filter((x) => x.status === 'waiting on you').length;
  const recent = f.slice(-48);
  return (
    <SummaryCard title="Feature timeline" status={error ? 'error' : !t ? 'loading' : 'ready'} loadingText="Gathering…" errorText="Could not read the timeline" errorHint={DEV_HINT}
      line={!newest ? 'Nothing landed yet.' : <>{plural(f.length, 'feature')}. Newest: {newest.title} ({fmtWhen(newest)}).</>}
      badges={waiting > 0 && <Badge tone="warn" dot>{waiting} waiting on you</Badge>}
      href="#/command/timeline" openLabel="Open timeline">
      {recent.length > 0 && <div className="tl-card-strip" aria-hidden="true">
        {recent.map((x) => <i key={x.id} style={{ background: AREA_COLOR[x.area] }} data-waiting={x.status === 'waiting on you' || undefined} />)}
      </div>}
    </SummaryCard>
  );
}
