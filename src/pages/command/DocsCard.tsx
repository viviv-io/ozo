// The Command center's docs card (dev build only): "Docs: N private, N public, N waiting review", linking to the private docs app's
// Public view and to the public site's local preview. Counts from /api/docs-public (modules/docs-public).
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../api';
import type { DocsPublic } from '../../../modules/docs-public/index';
import './docs-card.css';

export default function DocsCard() {
  const [d, setD] = useState<DocsPublic | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<DocsPublic>('/api/docs-public').then(setD).catch(() => setErr(true)); }, []);
  return (
    <GlassCard variant="panel" className="dc-card">
      <div className="dc-card-row">
        <div>
          <b>Docs</b>
          <p className="dim dc-card-line">
            {err ? 'Could not ask (is the dev server running with --dev?).'
              : !d ? 'Counting…'
              : !d.ok ? `Docs app not reachable: ${d.error ?? 'unknown'}.`
              : <>{d.private} private, {d.public} public, {d.waiting} waiting review.</>}
          </p>
        </div>
        <div className="dc-card-row">
          {d?.ok && d.waiting > 0 && <Badge tone="warn" dot>{d.waiting} waiting review</Badge>}
          <LinkButton href={d?.privateUrl ?? 'http://127.0.0.1:1112/public'} external variant="pill" size="sm">Private docs</LinkButton>
          {d?.publicUrl && <LinkButton href={d.publicUrl} external variant="pill" size="sm">Public site</LinkButton>}
        </div>
      </div>
    </GlassCard>
  );
}
