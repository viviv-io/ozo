// The global transport control: maia-ui's TransportButton (pause/play, Stop, Panic, count, meter), a volume button with
// Mute, and the Locate sound list, all on the one Transport. Always visible in the shell corner (and in the Command
// center), so one press pauses everything that plays in this tab, and one click answers "what is making that noise?".
import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { Segmented, SoundLocatePopover, TransportButton, VolumePopover } from 'maia-ui';
import { navigate } from '../../src/router';
import { openPop } from '../pops/registry';
import { radio } from '../radio/radio';
import { savePrefs, transport, watchTransport } from './browser';
import type { LocateRow } from './core';
import { registerTransportSources } from './sources';

export const TRANSPORT_TITLE = 'Pause all: fades every sound in this tab out and holds where each was; press again to play. Stop ends and resets. Hold (or press Panic) to hard-stop and reset every voice. Shortcut ⌘. (twice for Panic). Local only: the Nova stream output is a separate path.';

const BUFFERS = [
  { value: 'low', label: 'Low latency' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'safe', label: 'Safe' },
] as const;

function Buffer({ tick }: { tick: number }) {
  void tick;
  const mode = radio.headroomMode();
  const h = radio.headroom();
  return (
    <div className="transport-buffer">
      <Segmented label="Radio buffer" value={mode} options={BUFFERS} onChange={(m) => { radio.setHeadroom(m); savePrefs({ headroom: m }); }} />
      <small>{h ? `Buffer ${h.ahead.toFixed(1)} s · ${h.steps} step${h.steps === 1 ? '' : 's'} · ${h.behind} late` : 'Radio buffer: adapts to a busy page. Jam keys always stay low-latency.'}</small>
    </div>
  );
}

export function TransportChip({ compact = false }: { compact?: boolean }) {
  const tr = transport();
  const s = useSyncExternalStore(tr.subscribe.bind(tr), tr.get.bind(tr));
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { registerTransportSources(); return watchTransport(); }, []);
  useEffect(() => { const id = setInterval(bump, 700); return () => clearInterval(id); }, []);
  void s.count; void s.mode;
  const rows = tr.locate();
  const go = (id: string) => {
    const r: LocateRow | undefined = tr.locate().find((x) => x.id === id);
    if (!r) return;
    if (r.pop) { try { openPop(r.pop); return; } catch { /* not a pop: fall through to the page */ } }
    if (r.route) navigate(r.route);
  };
  return (
    <TransportButton className="shell-transport" state={s.mode} count={s.count} compact={compact} title={TRANSPORT_TITLE}
      getLevel={() => tr.get().level} onToggle={() => { void tr.toggle(); }} onStop={() => { void tr.endAll(); }} onPanic={() => { void tr.panic(); }}>
      <VolumePopover value={s.volume} onChange={(v) => tr.setVolume(v)} muted={s.muted} onMute={(m) => tr.setMuted(m)} label="Master volume" direction="down" portal />
      <SoundLocatePopover count={rows.length} rows={rows} getLevel={(id) => tr.levelOf(id)} direction="down" portal onOpen={bump}
        onJump={go} onSolo={(id) => { tr.soloRow(id); bump(); }} onMute={(id) => { tr.muteRow(id); bump(); }} onStop={(id) => { void tr.stopRow(id).then(bump); }}
        footer={<Buffer tick={tick} />} />
    </TransportButton>
  );
}
