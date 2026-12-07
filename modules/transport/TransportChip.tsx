// The global transport control: maia-ui's TransportButton on the one Transport. Always visible in the shell corner (and
// in the Command center), so one press stops everything that plays in this tab and one press brings it back.
import { useEffect, useSyncExternalStore } from 'react';
import { TransportButton } from 'maia-ui';
import { transport, watchTransport } from './browser';
import { registerTransportSources } from './sources';

export const TRANSPORT_TITLE = 'Stop all: fades every sound in this tab out and remembers what was playing; press again to start it. Hold (or press Panic) to hard-stop and reset every voice. Shortcut ⌘. (double-tap for Panic). Local only: the Nova stream output is a separate path.';

export function TransportChip({ compact = false }: { compact?: boolean }) {
  const tr = transport();
  const s = useSyncExternalStore(tr.subscribe.bind(tr), tr.get.bind(tr));
  useEffect(() => { registerTransportSources(); return watchTransport(); }, []);
  return (
    <TransportButton className="shell-transport" state={s.mode} count={s.count} compact={compact} title={TRANSPORT_TITLE}
      getLevel={() => tr.get().level} onToggle={() => { void tr.toggle(); }} onPanic={() => { void tr.panic(); }} />
  );
}
