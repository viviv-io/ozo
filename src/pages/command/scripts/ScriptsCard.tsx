// The Command center's scripts card (dev build only): how many scripts, how many can run from the page, how many need
// you. Links to #/command/scripts.
import { Badge, SummaryCard, plural, useLoad } from 'maia-ui';
import { get } from '../../../api';
import type { Scripts } from '../../../../modules/scripts/types';
import { DEV_HINT } from '../devHint';
import './scripts.css';

export default function ScriptsCard() {
  const { data: d, error } = useLoad(() => get<Scripts>('/api/scripts'));
  const n = d?.scripts.length ?? 0;
  const runs = d?.scripts.filter((s) => s.run.length).length ?? 0;
  const needs = d?.scripts.filter((s) => s.needs_you.length).length ?? 0;
  const problems = d?.problems.length ?? 0;
  return (
    <SummaryCard title="Scripts and tools" status={error ? 'error' : !d ? 'loading' : 'ready'} loadingText="Reading…" errorText="Could not read the scripts list" errorHint={DEV_HINT}
      line={<>{plural(n, 'script')} with how to run each. {runs} can run read-only checks from here; the rest are copy only.</>}
      badges={<>
        {needs > 0 && <Badge tone="warn" dot>{needs} need you</Badge>}
        {problems > 0 && <Badge tone="error" dot>{plural(problems, 'problem')}</Badge>}
      </>}
      href="#/command/scripts" openLabel="Open scripts" />
  );
}
