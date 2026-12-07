// The Command center's Cloudflare card (dev build only): set up or not, how many Pages projects and what's live, and
// a way into #/command/cloudflare; then the Site visits card (AnalyticsCard). Reads only.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import AnalyticsCard from './AnalyticsCard';
import { load, type View } from './api';
import '../sites/sites.css';

export default function CloudflareCard() {
  const [v, setV] = useState<View | null>(null), [err, setErr] = useState(false);
  useEffect(() => { load().then(setV).catch(() => setErr(true)); }, []);
  const pending = v ? v.projects.flatMap((p) => p.domains).filter((d) => d.status !== 'active').length : 0;
  return (
    <>
    <GlassCard variant="panel" className="si-card">
      <div className="si-card-row">
        <div>
          <b>Cloudflare</b>
          <p className="dim si-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).' : !v ? 'Checking…'
              : !v.setup.ready ? 'Not set up: make a narrow API token and put it in the Keychain.'
              : <>{v.projects.length} Pages project{v.projects.length === 1 ? '' : 's'}{pending ? <>, {pending} domain{pending === 1 ? '' : 's'} not active</> : null}.</>}
          </p>
          {v?.setup.ready && <div className="si-row si-card-dots">{v.projects.filter((p) => p.pipeline).map((p) => <Badge key={p.name} tone={p.live ? 'live' : 'neutral'} dot title={p.live ? `live ${p.live.commit ?? p.live.shortId}` : 'nothing live'}>{p.name}</Badge>)}</div>}
        </div>
        <div className="si-card-row">
          {v && v.setup.ready && v.data !== 'live' && <Badge tone="warn" dot>{v.data}</Badge>}
          <LinkButton href="#/command/cloudflare" variant="pill" size="sm">Open Cloudflare</LinkButton>
        </div>
      </div>
    </GlassCard>
    <AnalyticsCard />
    </>
  );
}
