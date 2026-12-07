// The Command center's first card (dev build only): Start voice queue. One press opens a Claude Code session in the
// project with /voice-queue (the Claude app's session draft, or Terminal when that app isn't there); the owner then starts
// the voice call from it. Shows how many ideas from earlier calls still wait for triage, and links to the queue's Parcel.
import { useCallback, useEffect, useState } from 'react';
import { Badge, GlassCard, LinkButton, PrimaryButton } from 'maia-ui';
import { leftLine, load, PARCEL_URL, start, type Counts, type Launched } from './api';
import '../sites/sites.css';
import './voicequeue.css';

export default function VoiceQueueCard() {
  const [v, setV] = useState<Counts | null>(null), [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Launched | null>(null);
  const refresh = useCallback(() => { load().then((c) => { setV(c); setErr(false); }).catch(() => setErr(true)); }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(t); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  const go = async () => {
    setBusy(true); setDone(null);
    try { setDone(await start()); } finally { setBusy(false); }
  };
  const left = v?.data === 'ok' ? v.left : null;
  return (
    <GlassCard variant="panel" className="si-card vq-card">
      <div className="si-card-row">
        <div>
          <b>Voice Queue</b>
          <p className="dim si-card-line">
            {err ? 'Could not read the queue (is the dev server running with --dev?).' : !v ? 'Checking…'
              : v.data === 'missing' ? 'No queue yet: the first voice session starts it.'
              : <>{leftLine(v.left)}{v.left ? <> ({v.heard} heard, {v.triage} triage)</> : null}. Talk ideas in; nothing running stops.</>}
          </p>
          {done && <p className={`si-card-line vq-done ${done.started ? 'dim' : 'vq-fail'}`} role="status">{done.message}</p>}
        </div>
        <div className="si-card-row">
          {left !== null && left > 0 && <Badge tone="warn" dot>{left} for triage</Badge>}
          <LinkButton href={PARCEL_URL} variant="pill" size="sm" external>Open the queue</LinkButton>
          <PrimaryButton size="md" onClick={go} disabled={busy} aria-busy={busy}>{busy ? 'Opening…' : 'Start Voice Queue'}</PrimaryButton>
        </div>
      </div>
    </GlassCard>
  );
}
