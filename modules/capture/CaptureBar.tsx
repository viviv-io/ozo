// The capture strip every sound tool mounts: until capture is allowed on this device, just the Allow switch; then
// this tool's look-back switch and length, the MIDI switch, the Capture button (Shift+R) with its ring meter, the
// memory held, a second save target, Float (the same buffer in the floating Capture tool), and the result. maia-ui only.
import { CaptureButton, PillButton, Segmented, Toggle, useDockDeck } from 'maia-ui';
import { AllowToggle } from './Allow';
import { ListeningChip } from './Listening';
import { WINDOWS, type Window } from './prefs';
import { keepLabel } from './sinks';
import type { CaptureHandle } from './useCapture';
import { ozoDock } from '../dock/ozo';
import './capture.css';

/** The Capture button's caption when the buffer is not listening. */
export function offText(cap: CaptureHandle, midi: boolean): string {
  const mine = cap.prefs.tools[cap.tool] === true;
  return mine && !cap.on ? 'paused while hidden' : midi && cap.prefs.midi ? 'sound off, MIDI only' : 'look-back off';
}

/** The look-back switch, the length and the MIDI switch, as even form rows (shared by the strip and the floating tool). */
export function CaptureControls({ cap, midi = true }: { cap: CaptureHandle; midi?: boolean }) {
  const { prefs, setPrefs, tool } = cap;
  const mine = prefs.tools[tool] === true;
  return (
    <div className="cap-grid">
      <Toggle label={`Keep the last ${prefs.seconds} seconds`} description="In memory on this device only, until you press Capture"
        checked={mine} onChange={(v) => setPrefs((p) => ({ ...p, tools: { ...p.tools, [tool]: v } }))} />
      <Segmented label="Look-back length" showLabel value={String(prefs.seconds)} onChange={(v) => setPrefs((p) => ({ ...p, seconds: Number(v) as Window }))}
        options={WINDOWS.map((w) => ({ value: String(w), label: `${w} s` }))} />
      {midi && <Toggle label="Keep MIDI" description="The last few minutes of notes, pedal, bend and CCs (every tool)" checked={prefs.midi} onChange={(v) => setPrefs((p) => ({ ...p, midi: v }))} />}
    </div>
  );
}

export function CaptureBar({ cap, midi = true }: { cap: CaptureHandle; midi?: boolean }) {
  const { prefs, setPrefs, held, busy, message, sinks, on, megabytes } = cap;
  const deck = useDockDeck(); // no deck (ozo fm, static pages): no Pop out
  return (
    <section className="cap-bar" aria-label="Capture">
      <ListeningChip />
      {!prefs.allowed ? <AllowToggle prefs={prefs} setPrefs={setPrefs} /> : (
        <>
          <CaptureControls cap={cap} midi={midi} />
          <div className="cap-actions">
            <CaptureButton onCapture={() => void cap.capture()} held={held} window={on ? prefs.seconds : 0} busy={busy} shortcut="Shift+R"
              label={keepLabel(sinks[0])} offText={offText(cap, midi)} />
            {on && <span className="cap-msg">{megabytes.toFixed(1)} MB in memory</span>}
            {sinks.slice(1).map((s) => <PillButton key={s.id} size="sm" disabled={busy} onClick={() => void cap.capture(s)}>{s.label}</PillButton>)}
            {deck && <PillButton size="sm" className="cap-float" onClick={() => ozoDock().open('capture')} title="Open the capture pop: this buffer with its waveform, on any page">Pop out</PillButton>}
          </div>
        </>
      )}
      <p className="cap-msg" role="status" aria-live="polite" data-error={message.error ? '' : undefined}>{message.text}</p>
    </section>
  );
}
