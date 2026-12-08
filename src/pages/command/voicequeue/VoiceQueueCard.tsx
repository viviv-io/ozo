// The Command center's first card (dev build only): Start voice queue. One press opens a Claude Code session in the
// project with /voice-queue (the Claude app's session draft, or Terminal when that app isn't there); the owner then starts
// the voice call from it. Shows how many ideas from earlier calls still wait for triage, and links to the queue's Parcel.
import { useState } from 'react';
import { Badge, PrimaryButton, SummaryCard, useLoad } from 'maia-ui';
import { leftLine, load, PARCEL_URL, start, type Launched } from './api';
import { DEV_HINT } from '../devHint';
import './voicequeue.css';

export default function VoiceQueueCard() {
  const { data: v, error } = useLoad(load, [], { every: 30_000, onFocus: true });
  const [busy, setBusy] = useState(false), [done, setDone] = useState<Launched | null>(null);
  const go = async () => {
    setBusy(true); setDone(null);
    try { setDone(await start()); } finally { setBusy(false); }
  };
  const left = v?.data === 'ok' ? v.left : null;
  return (
    <SummaryCard className="vq-card" title="Voice Queue" status={error && !v ? 'error' : !v ? 'loading' : 'ready'} loadingText="Checking…" errorText="Could not read the queue" errorHint={DEV_HINT}
      line={v && (v.data === 'missing' ? 'No queue yet: the first voice session starts it.'
        : <>{leftLine(v.left)}{v.left ? <> ({v.heard} heard, {v.triage} triage)</> : null}. Talk ideas in; nothing running stops.</>)}
      badges={left !== null && left > 0 && <Badge tone="warn" dot>{left} for triage</Badge>}
      href={PARCEL_URL} openLabel="Open the queue" external
      actions={<PrimaryButton size="md" onClick={go} disabled={busy} aria-busy={busy}>{busy ? 'Opening…' : 'Start Voice Queue'}</PrimaryButton>}>
      {done && <p className={`summary-card-line vq-done ${done.started ? '' : 'vq-fail'}`} role="status">{done.message}</p>}
    </SummaryCard>
  );
}
