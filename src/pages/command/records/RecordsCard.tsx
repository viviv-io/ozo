// The Command center's records card (dev build only): how many records, which wait on something, and how many
// Keychain items are missing. Links to #/command/records.
import { Badge, SummaryCard, plural, useLoad } from 'maia-ui';
import { get } from '../../../api';
import type { Records } from '../../../../modules/records/types';
import { DEV_HINT } from '../devHint';
import './records.css';

export default function RecordsCard() {
  const { data: d, error } = useLoad(() => get<Records>('/api/records'));
  const n = d?.records.length ?? 0;
  const missing = d?.records.reduce((k, r) => k + r.secrets.filter((s) => s.present === false).length, 0) ?? 0;
  const withheld = d?.records.reduce((k, r) => k + r.facts.filter((f) => f.withheld).length, 0) ?? 0;
  return (
    <SummaryCard title="Records" status={error ? 'error' : !d ? 'loading' : 'ready'} loadingText="Reading…" errorText="Could not read the records" errorHint={DEV_HINT}
      line={!n ? 'No records yet.' : <>{plural(n, 'record')}: domains, DNS and services. Secrets stay in the Keychain.</>}
      badges={<>
        {missing > 0 && <Badge tone="warn" dot>{missing} missing from the Keychain</Badge>}
        {withheld > 0 && <Badge tone="error" dot>{withheld} withheld</Badge>}
      </>}
      href="#/command/records" openLabel="Open records" />
  );
}
