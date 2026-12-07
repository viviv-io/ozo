// The floating Capture tool: the look-back buffer as a small maia-ui DockWindow on any page (shell, modules/dock). It
// shows the same buffer Shift+R captures from (the page's newest tool with its buffer on), or, on a page with no sound
// tool, the master bus once the mixer has started. A live mini waveform of what Capture will grab, a meter, the length,
// the MIDI switch and a clear "sound off" state. Folded it is one line: Capture, the level, the time held. Everything
// stays in memory on this device; Capture saves the way the strip does (Staging on the dev server, the Library in a
// built ozo). Performance mode and Reduce Motion calm the waveform (maia-ui BufferWave).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { BufferWave, CaptureButton, DockWindow, Meter, PillButton } from 'maia-ui';
import { routing, routingStarted } from '../bus';
import { AllowToggle } from './Allow';
import { CaptureControls, offText } from './CaptureBar';
import { keepLabel } from './sinks';
import { ozoDock } from '../dock/ozo';
import { captureHandles, useCapture, useCapturePrefs, type CaptureHandle } from './useCapture';
import './capture.css';

export const CAPTURE_DOCK_ID = 'capture';
const MASTER_TOOL = 'dock:master';

/** Re-render a few times a second while open (held time, level, the page's handle). */
function useTick(ms = 250): void {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

function Body({ cap, midi, from }: { cap: CaptureHandle; midi: boolean; from: string }) {
  const { prefs, held, on, busy, sinks, megabytes, message } = cap;
  return (
    <>
      <p className="cap-dock-src">Listening to <b>{from}</b>{on ? ` · ${megabytes.toFixed(1)} MB in memory` : ''}</p>
      <BufferWave label={`Look-back buffer, ${Math.round(held)} of ${prefs.seconds} seconds`} on={on}
        offText={midi && prefs.midi ? 'sound off · MIDI only' : 'sound off'}
        peaks={() => cap.session.overview()} capacity={Math.max(1, cap.session.overviewCapacity())} level={() => cap.session.level()} />
      <CaptureControls cap={cap} midi={midi} />
      <div className="cap-actions">
        <CaptureButton onCapture={() => void cap.capture()} held={held} window={on ? prefs.seconds : 0} busy={busy} shortcut="Shift+R"
          label={keepLabel(sinks[0])} offText={offText(cap, midi)} />
        {sinks.slice(1).map((s) => <PillButton key={s.id} size="sm" disabled={busy} onClick={() => void cap.capture(s)}>{s.label}</PillButton>)}
      </div>
      {message.text && <p className="cap-msg" role="status" aria-live="polite" data-error={message.error ? '' : undefined}>{message.text}</p>}
    </>
  );
}

function Strip({ cap, midi }: { cap: CaptureHandle | null; midi: boolean }) {
  if (!cap) return <span className="cap-strip">capture off</span>;
  const on = cap.on;
  return (
    <span className="cap-strip">
      <CaptureButton size="sm" onCapture={() => void cap.capture()} held={cap.held} window={on ? cap.prefs.seconds : 0} busy={cap.busy} shortcut="Shift+R"
        label="Capture" offText={offText(cap, midi)} />
      {on && <Meter value={Math.max(0, Math.min(1, cap.session.level()))} label="Buffer level" />}
      <span className="cap-strip-held">{on ? `${Math.round(cap.held)} s of ${cap.prefs.seconds}` : offText(cap, midi)}</span>
    </span>
  );
}

/** The master bus as a source, for pages with no sound tool of their own (only once the mixer runs: never starts audio). */
function MasterCapture({ children }: { children: (cap: CaptureHandle) => React.ReactNode }) {
  const [node, setNode] = useState<AudioNode | null>(null);
  useEffect(() => {
    let t: { node: AudioNode; release(): void } | null = null;
    const poll = () => { if (t || !routingStarted()) return; try { t = routing().tap('master', 'post'); setNode(t?.node ?? null); } catch { /* not ready */ } };
    poll();
    const i = setInterval(poll, 1000);
    return () => { clearInterval(i); t?.release(); };
  }, []);
  const cap = useCapture({ tool: MASTER_TOOL, sources: [node ? { analyser: node, context: node.context } : null], describe: () => ({ source: { id: 'master', name: 'Master bus' } }) });
  return <>{children(cap)}</>;
}

function names(tool: string): string {
  if (tool === MASTER_TOOL) return 'the master bus';
  return tool.replace(/^(demo|inst):/, '');
}

export function CaptureDock() {
  const [prefs, setPrefs] = useCapturePrefs();
  useSyncExternalStore(captureHandles.subscribe, captureHandles.version);
  useTick();
  const deck = ozoDock();
  const d = useSyncExternalStore(deck.subscribe, deck.get);
  const open = deck.item(CAPTURE_DOCK_ID).open && !d.hidden && !d.clean;
  const page = captureHandles.page(MASTER_TOOL);
  const win = (cap: CaptureHandle | null, from: string) => (
    <DockWindow id={CAPTURE_DOCK_ID} title="Capture" className="cap-dock" defaultSide="panel" strip={<Strip cap={cap} midi />}>
      {!prefs.allowed ? <AllowToggle prefs={prefs} setPrefs={setPrefs} /> : cap ? <Body cap={cap} midi from={from} /> : <p className="cap-dock-src">Starting…</p>}
    </DockWindow>
  );
  if (page) return win(page, names(page.tool));
  if (!prefs.allowed || !open) return win(null, '');
  return <MasterCapture>{(cap) => win(cap, routingStarted() ? 'the master bus' : 'the master bus (once the mixer starts)')}</MasterCapture>;
}
