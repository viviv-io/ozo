// The Command center's Build sizes card (dev build only): the newest size of every build target (web dists, the Mac
// app, the iPhone and iPad app, the island build), from tools/build-sizes.ts's CSV through /api/sizes
// (modules/sizes). Over 75 MB warns, near 100 MB alerts: the point to think about core mode
// (modules/sizes/CORE-MODE.md).
import { useEffect, useState } from 'react';
import { Badge, GlassCard, Sparkline, Table, type TableColumn } from 'maia-ui';
import { get } from '../../api';
import { fmt, type SizeLevel, type SizeRow } from '../../../modules/sizes/sizes';
import './docs-card.css';

type Target = SizeRow & { level: SizeLevel; delta: number | null; history: number[] };
interface Sizes { warn: number; alert: number; targets: Target[] }

const COLUMNS: TableColumn<Target>[] = [
  { key: 'target', label: 'Target' },
  { key: 'bytes', label: 'Size', align: 'end', numeric: true, render: (r) => fmt(r.bytes) },
  { key: 'delta', label: 'Since last', align: 'end', numeric: true, render: (r) => (r.delta == null ? '—' : r.delta === 0 ? 'same' : `${r.delta > 0 ? '+' : '−'}${fmt(Math.abs(r.delta))}`) },
  { key: 'trend', label: 'Trend', render: (r) => <Sparkline label={`${r.target} size`} values={r.history} format={fmt} width={80} height={20} /> },
  { key: 'level', label: '', render: (r) => (r.level === 'alert' ? <Badge tone="error" dot>near 100 MB</Badge> : r.level === 'warn' ? <Badge tone="warn" dot>over 75 MB</Badge> : null) },
  { key: 'top', label: 'Biggest', truncate: true, render: (r) => r.top.slice(0, 3).map((t) => `${t.name} ${fmt(t.bytes)}`).join(', ') },
  { key: 'at', label: 'Built', render: (r) => r.at.slice(0, 16).replace('T', ' ') },
];

export default function SizesCard() {
  const [d, setD] = useState<Sizes | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Sizes>('/api/sizes').then(setD).catch(() => setErr(true)); }, []);
  const worst = d?.targets.find((t) => t.level !== 'ok');
  return (
    <GlassCard variant="panel" className="dc-card">
      <div className="dc-card-row">
        <div>
          <b>Build sizes</b>
          <p className="dim dc-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).'
              : !d ? 'Reading…'
              : !d.targets.length ? 'Nothing measured yet: build something, or run bun tools/build-sizes.ts all.'
              : <>{d.targets.length} targets, the biggest {fmt(d.targets[0]!.bytes)} ({d.targets[0]!.target}). Warns at {fmt(d.warn)}, alerts at {fmt(d.alert)}.</>}
          </p>
        </div>
        {worst && <Badge tone={worst.level === 'alert' ? 'error' : 'warn'} dot>{worst.target} {fmt(worst.bytes)}</Badge>}
      </div>
      {d && d.targets.length > 0 && <Table label="Build sizes per target" columns={COLUMNS} rows={d.targets} rowKey={(r) => r.target} />}
    </GlassCard>
  );
}
