// Push 2 in senes: the status chip for senes's top bar and its panel. The chip says connected, User mode, display on
// or off; the panel connects MIDI and (behind its own button, as WebUSB needs a click and the browser's picker) the
// display, and says plainly when the browser can't or Live has the device. Every control is maia-ui's.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Badge, Dialog, PillButton, useReducedMotion, type Tone } from 'maia-ui';
import { parseCssColor, type Rgb } from './colors';
import type { SenesEngine, SenesExtras, SenesModel } from './controller';
import { push2Session, type Push2Status } from './session';
import './push2.css';

/** What the chip needs from senes's rig (modules/daw/audio.ts): its engines, loading them, and track levels. */
export interface Push2Rig {
  readonly engines: readonly (SenesEngine | null)[];
  start(): Promise<void>;
  level(t: number): number;
}

export interface Push2ChipProps {
  /** The model this window shows (senes's transport on the host). */
  model: SenesModel;
  rig: Push2Rig;
  /** Play or stop, as senes's Space does. */
  toggle: () => void | Promise<void>;
  /** This window holds the song (senes's link role is host). A guest window shows the chip but doesn't drive Push. */
  active?: boolean;
}

const rgbCache = new Map<string, Rgb>();
/** A CSS colour (often var(--track-N)) as RGB, resolved once through a probe element. */
export function cssRgb(color: string): Rgb {
  const hit = rgbCache.get(color);
  if (hit) return hit;
  let rgb: Rgb = [255, 255, 255];
  if (typeof document !== 'undefined') {
    const probe = document.createElement('span');
    probe.style.color = color;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    rgb = parseCssColor(getComputedStyle(probe).color) ?? rgb;
    probe.remove();
  }
  rgbCache.set(color, rgb);
  return rgb;
}

function chipText(s: Push2Status): { text: string; tone: Tone } {
  if (s.midi === 'off') return { text: 'Push 2', tone: 'neutral' };
  if (s.midi === 'asking') return { text: 'Push 2 …', tone: 'info' };
  if (s.midi !== 'on') return { text: 'Push 2 off', tone: 'warn' };
  if (!s.attached) return { text: 'Push 2 · other window', tone: 'neutral' };
  const v = s.verdict?.state;
  if (v === 'live-owns') return { text: 'Push 2 · Live has it', tone: 'warn' };
  if (v !== 'ready') return { text: 'Push 2 · press User', tone: 'info' };
  return { text: `Push 2 · User · display ${s.display.state === 'connected' ? 'on' : 'off'}`, tone: 'live' };
}

export function Push2Chip({ model, rig, toggle, active = true }: Push2ChipProps) {
  const session = push2Session();
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  const modelRef = useRef(model);
  modelRef.current = model;
  const extras = useMemo<SenesExtras>(() => ({
    toggle: () => void toggleRef.current(),
    ready: () => rig.start(),
    engine: (t) => rig.engines[t] ?? null,
    trackRgb: (t) => cssRgb(modelRef.current.song.tracks[t]?.color ?? '#fff'),
  }), [rig]);
  const level = useMemo(() => (t: number) => (modelRef.current.running ? rig.level(t) : 0), [rig]);
  const status = useSyncExternalStore((f) => session.subscribe(f), () => session.status, () => session.status);
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Drive Push from this window while it's the host and MIDI is on; let go when senes leaves or becomes a guest.
  useEffect(() => {
    if (!active || status.midi !== 'on') return;
    session.attach(model, extras, { reduceMotion: () => reduce, level });
  }, [session, active, status.midi, model, extras, level, reduce]);
  useEffect(() => () => session.detach(), [session]);
  useEffect(() => { if (!active) session.detach(); }, [session, active]);

  const chip = chipText(status);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  const webusb = status.display.state !== 'unsupported';

  return (
    <>
      <PillButton size="sm" onClick={() => setOpen(true)} title="Ableton Push 2: status and connect" aria-label={`${chip.text}. Open Push 2 settings`}>
        <Badge tone={chip.tone} dot>{chip.text}</Badge>
      </PillButton>
      <Dialog open={open} title="Ableton Push 2" onClose={() => setOpen(false)} closeButton width={480}
        actions={<PillButton onClick={() => setOpen(false)}>Done</PillButton>}>
        <div className="push2-panel">
          <p className="push2-line"><Badge tone={chip.tone} dot>{chip.text}</Badge></p>
          <p className="push2-line">{status.message}</p>
          {status.midi === 'on' && !status.sysex ? <p className="push2-note">SysEx wasn't allowed, so pads use Push's fixed colours and Push can't be switched to User mode from here.</p> : null}
          {status.liveRunning ? <p className="push2-note">Ableton Live is running. senes won't take Push from it: quit Live, or press User on Push.</p> : null}
          <div className="push2-actions">
            {status.midi === 'on'
              ? <PillButton size="sm" disabled={busy} onClick={() => void run(() => session.disconnect())}>Disconnect Push 2</PillButton>
              : <PillButton size="sm" disabled={busy || !active} onClick={() => void run(() => session.connect())}>Connect Push 2</PillButton>}
            {status.midi === 'on' && status.verdict?.state === 'needs-user-mode' && status.sysex && status.liveRunning === false
              ? <PillButton size="sm" onClick={() => session.setUserMode(true)}>Switch Push to User mode</PillButton> : null}
            {webusb
              ? status.display.state === 'connected'
                ? <PillButton size="sm" disabled={busy} onClick={() => void run(() => session.disconnectDisplay())}>Turn display off</PillButton>
                : <PillButton size="sm" disabled={busy || status.midi !== 'on'} onClick={() => void run(() => session.connectDisplay())}>Connect Push 2 display</PillButton>
              : null}
          </div>
          <p className="push2-note">{status.display.message}</p>
          {!active ? <p className="push2-note">Another senes window holds the song, so Push follows that window.</p> : null}
          <div className="push2-help">
            <p className="push2-help-head">What the controls do</p>
            <ul>
              <li>Pads: the Session grid (8 tracks × 8 scenes). A clip lights in its track colour, pulses when queued, bright while playing.{reduce ? ' Reduce Motion is on, so queued clips show steady white instead of pulsing.' : ''}</li>
              <li>Right-hand column: launch scenes. Hold Session (or Shift) and press a pad to fire its row.</li>
              <li>Stop Clip + pad or track button stops that track; Shift + Stop Clip stops everything. Arrows move the grid (Shift: 8 at a time).</li>
              <li>Play, Record (launches go into the Arrangement), Tap Tempo and the tempo encoder.</li>
              <li>Encoders: Mix sets track levels; Device puts the selected track's sound's parameters on them, Page buttons for the next 8. Shift for fine steps.</li>
              <li>Note: the selected track's sound on the pads in key (Scale picks the scale, Shift + Scale the root, Octave up and down). Touch strip bends pitch.</li>
              <li>Row under the display selects a track; the row above mutes it (Shift solos).</li>
            </ul>
          </div>
        </div>
      </Dialog>
    </>
  );
}
