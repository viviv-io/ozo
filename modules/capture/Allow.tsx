// The global "Allow capture" switch and the hidden-tab choice: in Setup (CaptureSetupCard) and on any capture strip
// until capture is allowed. maia-ui only.
import { Segmented, Toggle } from 'maia-ui';
import type { CapturePrefs } from './prefs';

export const ALLOW_NOTE = 'Off until you turn it on. Sound (and video) stay in memory on this device and are cleared when you close the page; nothing is saved or sent until you press Capture or Keep.';

export function AllowToggle({ prefs, setPrefs }: { prefs: CapturePrefs; setPrefs: (f: (p: CapturePrefs) => CapturePrefs) => void }) {
  return <Toggle label="Allow capture on this device" description={ALLOW_NOTE} checked={prefs.allowed} onChange={(on) => setPrefs((p) => ({ ...p, allowed: on, tools: on ? p.tools : {} }))} />;
}

export function HiddenChoice({ prefs, setPrefs }: { prefs: CapturePrefs; setPrefs: (f: (p: CapturePrefs) => CapturePrefs) => void }) {
  return (
    <Segmented label="When the tab is hidden" showLabel value={prefs.whenHidden} onChange={(v) => setPrefs((p) => ({ ...p, whenHidden: v }))}
      options={[{ value: 'stop', label: 'Stop and clear' }, { value: 'keep', label: 'Keep listening' }]} />
  );
}
