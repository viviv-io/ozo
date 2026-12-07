// The always-visible sign that a look-back buffer is listening: a lit status pill fixed in the corner of the page,
// naming how many tools listen and the memory they hold. One per page, whichever capture strip mounts first.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { StatusPill } from 'maia-ui';
import { listening, subscribeListening } from './prefs';

let owner: symbol | null = null;

export function ListeningChip() {
  const [me] = useState(() => Symbol('chip'));
  const [mine, setMine] = useState(false);
  useEffect(() => {
    if (!owner) { owner = me; setMine(true); }
    return () => { if (owner === me) owner = null; };
  }, [me]);
  const now = useSyncExternalStore(subscribeListening, listening, listening);
  if (!mine || !now.tools.length || typeof document === 'undefined') return null;
  const mb = now.bytes / 1048576;
  return createPortal(
    <div className="cap-chip" role="status" aria-live="polite">
      <StatusPill on>Capture listening: {now.tools.length === 1 ? '1 tool' : `${now.tools.length} tools`}, {mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB in memory</StatusPill>
    </div>,
    document.body,
  );
}
