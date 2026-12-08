// The Command center's marketing card (dev build only): how many promo pieces are draft, picked and posted, what is
// planned next, and a way into #/command/promo.
import { Badge, SummaryCard, dayKey, plural, useLoad } from 'maia-ui';
import { load } from './api';
import { DEV_HINT } from '../devHint';
import './promo.css';

export default function PromoCard() {
  const { data: d, error } = useLoad(load);
  const n = (s: string) => d?.pieces.filter((p) => p.status === s).length ?? 0;
  const next = d?.calendar.filter((r) => !r.done && !r.dropped && r.date >= dayKey()).sort((a, b) => a.date.localeCompare(b.date))[0];
  return (
    <SummaryCard title="Marketing" status={error ? 'error' : !d ? 'loading' : 'ready'} loadingText="Counting…" errorText="Could not ask" errorHint={DEV_HINT}
      line={d && <>{plural(d.pieces.length, 'promo piece')}: {n('draft')} draft, {n('picked')} picked, {n('posted')} posted.{next ? <> Next post: {next.date} on {d.platforms.find((p) => p.id === next.where)?.name ?? next.where}.</> : null}</>}
      badges={n('picked') > 0 && <Badge tone="live" dot>{n('picked')} ready to post</Badge>}
      href="#/command/promo" openLabel="Open marketing" />
  );
}
