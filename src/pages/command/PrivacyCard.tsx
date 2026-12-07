// The Command center's privacy card (dev build only): the latest Umbra audit's totals, linking to #/command/privacy.
import { useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton } from 'maia-ui';
import { get } from '../../api';
import type { Overview } from './types';

export default function PrivacyCard() {
  const [o, setO] = useState<Overview | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { get<Overview>('/api/privacy').then(setO).catch(() => setErr(true)); }, []);
  const a = o?.latest ?? o?.audits[0] ?? null;
  return (
    <GlassCard variant="panel" className="pv-card">
      <div className="pv-card-row">
        <div>
          <b>Privacy audit</b>
          <p className="dim pv-card-line">
            {err ? 'Could not read the audits (is the dev server running with --dev?).'
              : !o ? 'Looking…'
              : !a ? `No Umbra audit yet in ${o.dir}.`
              : <>Latest {a.started || 'audit'}, {a.targets.length} target{a.targets.length === 1 ? '' : 's'}{a.json ? '' : ' (markdown only)'}.</>}
          </p>
        </div>
        <div className="pv-card-row">
          {a && <><Badge tone={a.block ? 'error' : 'live'} dot>{a.block} block</Badge><Badge tone={a.warn ? 'warn' : 'neutral'}>{a.warn} warn</Badge></>}
          <LinkButton href="#/command/privacy" variant="pill" size="sm">Open audits</LinkButton>
        </div>
      </div>
    </GlassCard>
  );
}
