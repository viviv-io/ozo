// Setup's capture card: the one global permission, what it keeps, the hidden-tab choice, the windows, and which
// tools listen now with the memory they hold. maia-ui only.
import { useSyncExternalStore } from 'react';
import { GlassCard, Note, PillButton, Segmented, SectionHeading, Toggle } from 'maia-ui';
import { AllowToggle, HiddenChoice } from './Allow';
import { WINDOWS, type Window, listening, subscribeListening } from './prefs';
import { useCapturePrefs } from './useCapture';
import { ozoDock } from '../dock/ozo';
import './capture.css';

export function CaptureSetupCard() {
  const [prefs, setPrefs] = useCapturePrefs();
  const now = useSyncExternalStore(subscribeListening, listening, listening);
  const on = Object.keys(prefs.tools).filter((k) => prefs.tools[k]);
  return (
    <GlassCard variant="panel">
      <SectionHeading title="Capture" meta="look-back buffers" />
      <AllowToggle prefs={prefs} setPrefs={setPrefs} />
      {prefs.allowed && (
        <>
          <HiddenChoice prefs={prefs} setPrefs={setPrefs} />
          <Segmented label="Sound look-back" showLabel value={String(prefs.seconds)} onChange={(v) => setPrefs((p) => ({ ...p, seconds: Number(v) as Window }))} options={WINDOWS.map((w) => ({ value: String(w), label: `${w} s` }))} />
          <Segmented label="Video look-back" showLabel value={String(prefs.videoSeconds)} onChange={(v) => setPrefs((p) => ({ ...p, videoSeconds: Number(v) as Window }))} options={WINDOWS.map((w) => ({ value: String(w), label: `${w} s` }))} />
          <Toggle label="Keep MIDI" description="The last few minutes of notes on every tool, in memory" checked={prefs.midi} onChange={(v) => setPrefs((p) => ({ ...p, midi: v }))} />
          <Note>{on.length ? `Switched on in: ${on.join(', ')}.` : 'No tool has its buffer on yet: switch it on in the tool.'} {now.tools.length ? `Listening now: ${now.tools.join(', ')} (${(now.bytes / 1048576).toFixed(1)} MB).` : ''}</Note>
          <div className="cap-actions">
            <PillButton size="sm" onClick={() => ozoDock().open('capture')} title="The capture pop: the buffer's waveform, meter and Capture button on any page">Open the capture pop</PillButton>
            {on.length > 0 && <PillButton size="sm" onClick={() => setPrefs((p) => ({ ...p, tools: {} }))}>Turn every tool's buffer off</PillButton>}
          </div>
        </>
      )}
    </GlassCard>
  );
}
