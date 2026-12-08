// The Command center's Cloudflare card (dev build only): set up or not, how many Pages projects and what's live, and
// a way into #/command/cloudflare; then the Site visits card (AnalyticsCard). Reads only.
import { Badge, SummaryCard, plural, useLoad } from 'maia-ui';
import AnalyticsCard from './AnalyticsCard';
import { load } from './api';
import { DEV_HINT } from '../devHint';
import '../sites/sites.css';

export default function CloudflareCard() {
  const { data: v, error } = useLoad(load);
  const pending = v ? v.projects.flatMap((p) => p.domains).filter((d) => d.status !== 'active').length : 0;
  return (
    <>
      <SummaryCard title="Cloudflare" status={error ? 'error' : !v ? 'loading' : 'ready'} loadingText="Checking…" errorText="Could not ask" errorHint={DEV_HINT}
        line={v && (!v.setup.ready ? 'Not set up: make a narrow API token and put it in the Keychain.'
          : <>{plural(v.projects.length, 'Pages project')}{pending ? <>, {plural(pending, 'domain')} not active</> : null}.</>)}
        badges={v && v.setup.ready && v.data !== 'live' && <Badge tone="warn" dot>{v.data}</Badge>}
        href="#/command/cloudflare" openLabel="Open Cloudflare">
        {v?.setup.ready && <div className="si-row si-card-dots">{v.projects.filter((p) => p.pipeline).map((p) => <Badge key={p.name} tone={p.live ? 'live' : 'neutral'} dot title={p.live ? `live ${p.live.commit ?? p.live.shortId}` : 'nothing live'}>{p.name}</Badge>)}</div>}
      </SummaryCard>
      <AnalyticsCard />
    </>
  );
}
