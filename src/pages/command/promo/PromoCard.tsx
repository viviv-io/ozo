// The Command center's marketing card (dev build only): how many promo pieces are draft, picked and posted, what is
// planned next, and a way into #/command/promo.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { load, today, type PromoData } from './api';
import './promo.css';

export default function PromoCard() {
  const [d, setD] = useState<PromoData | null>(null), [err, setErr] = useState(false);
  useEffect(() => { load().then(setD).catch(() => setErr(true)); }, []);
  const n = (s: string) => d?.pieces.filter((p) => p.status === s).length ?? 0;
  const next = d?.calendar.filter((r) => !r.done && !r.dropped && r.date >= today()).sort((a, b) => a.date.localeCompare(b.date))[0];
  return (
    <GlassCard variant="panel" className="promo-card">
      <div className="promo-card-row">
        <div>
          <b>Marketing</b>
          <p className="dim promo-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).' : !d ? 'Counting…'
              : <>{d.pieces.length} promo piece{d.pieces.length === 1 ? '' : 's'}: {n('draft')} draft, {n('picked')} picked, {n('posted')} posted.{next ? <> Next post: {next.date} on {d.platforms.find((p) => p.id === next.where)?.name ?? next.where}.</> : null}</>}
          </p>
        </div>
        <div className="promo-card-row">
          {n('picked') > 0 && <Badge tone="live" dot>{n('picked')} ready to post</Badge>}
          <LinkButton href="#/command/promo" variant="pill" size="sm">Open marketing</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
