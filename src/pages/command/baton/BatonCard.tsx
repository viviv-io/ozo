// The Command center's baton card (dev build only): how many jobs in each state and how many wait on the owner, with a
// way into #/command/baton. Reads only.
import { Badge, SummaryCard, plural, useLoad } from 'maia-ui';
import { load, STATE_TITLE, STATE_TONE, type State } from './api';
import { DEV_HINT } from '../devHint';
import '../sites/sites.css';

const ORDER: readonly State[] = ['open', 'claimed', 'blocked', 'done'];

export default function BatonCard() {
  const { data: v, error } = useLoad(load);
  const w = v?.counts.waiting ?? 0;
  return (
    <SummaryCard title="Baton" status={error ? 'error' : !v ? 'loading' : 'ready'} loadingText="Checking…" errorText="Could not ask" errorHint={DEV_HINT}
      line={v && (v.data === 'missing' ? (v.why ?? 'Could not read baton.')
        : w ? <><b>{w} waiting on you</b>, {plural(v.issues.length, 'job')} in all.</> : <>Nothing waiting on you; {plural(v.issues.length, 'job')} in all.</>)}
      badges={w > 0 && <Badge tone="warn" dot>{w} waiting</Badge>}
      href="#/command/baton" openLabel="Open baton">
      {v && v.data !== 'missing' && <div className="si-row si-card-dots">{ORDER.map((s) => <Badge key={s} tone={STATE_TONE[s]} dot>{STATE_TITLE[s].toLowerCase()} {v.counts[s]}</Badge>)}</div>}
    </SummaryCard>
  );
}
