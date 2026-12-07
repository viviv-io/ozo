// The Command center's records card (dev build only): how many records, which wait on something, and how many
// Keychain items are missing. Links to #/command/records.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../../api';
import type { Records } from '../../../../modules/records/types';
import './records.css';

export default function RecordsCard() {
  const [d, setD] = useState<Records | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Records>('/api/records').then(setD).catch(() => setErr(true)); }, []);
  const n = d?.records.length ?? 0;
  const missing = d?.records.reduce((k, r) => k + r.secrets.filter((s) => s.present === false).length, 0) ?? 0;
  const withheld = d?.records.reduce((k, r) => k + r.facts.filter((f) => f.withheld).length, 0) ?? 0;
  return (
    <GlassCard variant="panel" className="rc-card">
      <div className="rc-card-row">
        <div>
          <b>Records</b>
          <p className="dim rc-card-line">
            {err ? 'Could not read the records (is the dev server running with --dev?).'
              : !d ? 'Reading…'
              : !n ? 'No records yet.'
              : <>{n} record{n === 1 ? '' : 's'}: domains, DNS and services. Secrets stay in the Keychain.</>}
          </p>
        </div>
        <div className="rc-card-row">
{missing > 0 && <Badge tone="warn" dot>{missing} missing from the Keychain</Badge>}
          {withheld > 0 && <Badge tone="error" dot>{withheld} withheld</Badge>}
          <LinkButton href="#/command/records" variant="pill" size="sm">Open records</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
