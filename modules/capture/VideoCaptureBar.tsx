// The video capture strip for ozo's visual tools: the Allow switch until capture is allowed; then this tool's
// look-back switch and length, Capture (Shift+R) with its ring meter and the memory held, a second save target,
// and the result. maia-ui only.
import { CaptureButton, PillButton, Segmented, Toggle } from 'maia-ui';
import { AllowToggle } from './Allow';
import { ListeningChip } from './Listening';
import { WINDOWS, type Window } from './prefs';
import { keepLabel } from './sinks';
import type { VideoCaptureHandle } from './useVideoCapture';
import './capture.css';

export function VideoCaptureBar({ cap, what = 'video' }: { cap: VideoCaptureHandle; what?: string }) {
  const { prefs, setPrefs, held, megabytes, busy, message, sinks, on, tool } = cap;
  const mine = prefs.tools[tool] === true;
  return (
    <section className="cap-bar" aria-label="Video capture">
      <ListeningChip />
      {!prefs.allowed ? <AllowToggle prefs={prefs} setPrefs={setPrefs} /> : (
        <>
          <div className="cap-grid">
            <Toggle label={`Keep the last ${prefs.videoSeconds} seconds of ${what}`} description="In memory on this device only (at most 200 MB), until you press Capture"
              checked={mine} onChange={(v) => setPrefs((p) => ({ ...p, tools: { ...p.tools, [tool]: v } }))} />
            <Segmented label="Video look-back length" showLabel value={String(prefs.videoSeconds)} onChange={(v) => setPrefs((p) => ({ ...p, videoSeconds: Number(v) as Window }))}
              options={WINDOWS.map((w) => ({ value: String(w), label: `${w} s` }))} />
          </div>
          <div className="cap-actions">
            <CaptureButton onCapture={() => void cap.capture()} held={held} window={on ? prefs.videoSeconds : 0} busy={busy} shortcut="Shift+R" verb="watching back"
              label={keepLabel(sinks[0])} offText={mine && !on ? 'paused while hidden' : 'video look-back off'} />
            {on && <span className="cap-msg">{megabytes.toFixed(0)} MB in memory</span>}
            {sinks.slice(1).map((s) => <PillButton key={s.id} size="sm" disabled={busy} onClick={() => void cap.capture(s)}>{s.label}</PillButton>)}
          </div>
        </>
      )}
      <p className="cap-msg" role="status" aria-live="polite" data-error={message.error ? '' : undefined}>{message.text}</p>
    </section>
  );
}
