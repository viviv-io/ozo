// The stream cockpit's controls (8 Dec 2026), shared by the Streams page and its Pop out window
// (#/command/streams/cockpit). Live controls beside the stream (Pops, Autopilot, the Genre blend's quick controls) and
// the "tune the sound" band (Sound, Mixer with Sounds good and the liked mixes, Automation), then murum. One
// useStreamSound for all of them, so a move in one shows in the others at once.
import { PillButton } from 'maia-ui';
import AutopilotCard from '../autopilot/AutopilotCard';
import BlendPanel from '../blend/BlendPanel';
import { CockpitSection } from './Section';
import { cockpitUrl, monitorUrl } from './cockpit';
import { DeviceView } from './DeviceView';
import { PopsLauncher } from './PopsLauncher';
import { JamSection } from './JamPanel';
import { VisualsPanel } from './VisualsPanel';
import type { JamSender } from '../../../../modules/kekek/airTx';
import { useEngineMeters, useLeadVoices, useSoundLikes, useStreamSound } from './useSound';

export type SoundState = ReturnType<typeof useStreamSound>;

/** The Pop out window: just the cockpit, in its own window (a PageWindow in the native app). */
export function openCockpitWindow() {
  window.open(cockpitUrl(location), 'ozo-stream-cockpit', 'popup=yes,width=1180,height=900');
}

/** The stream monitor in a small window of its own, kept open beside everything else. */
export function openMonitorWindow() {
  window.open(monitorUrl(location), 'ozo-stream-monitor', 'popup=yes,width=440,height=720');
}
export function MonitorButton() {
  return <PillButton onClick={openMonitorWindow} title="Watch the running streams in a small window of their own">Monitor</PillButton>;
}

export function PopOutButton() {
  return <PillButton onClick={openCockpitWindow} title="Open the cockpit's controls in a window of their own">Pop out</PillButton>;
}

/** Beside the stream: Pops, Visuals, Autopilot and the Genre blend (its genre grid folded). */
export function LiveControls({
  pops = true, jam, running = 0, streamId = null, currentLook = null,
}: {
  pops?: boolean; jam?: JamSender; running?: number; streamId?: string | null; currentLook?: string | null;
}) {
  return (
    <>
      {pops && <CockpitSection id="pops" title="Pops" meta="punup, capture, folof look…" defaultOpen><PopsLauncher /></CockpitSection>}
      {jam && <JamSection sender={jam} running={running} />}
      <VisualsPanel streamId={streamId} currentLook={currentLook} />
      <AutopilotCard section />
      <BlendPanel section />
    </>
  );
}

/** Every audio control, in the mixer console at the foot of the page (DeviceView.tsx): the strips, each one's EQ and
 *  effects, the master EQ, and panes for Sound (layers, the lead), Automation, Murum and the liked mixes (8 Dec 2026,
 *  the owner: "all audio stuff will move into the bottom mixer pane"). */
export function TuneSound({ snd }: { snd: SoundState }) {
  const voices = useLeadVoices();
  const meters = useEngineMeters();
  const likes = useSoundLikes();
  const { sound: s, change, connected } = snd;
  return <DeviceView s={s} change={change} meters={meters} extras={{ voices, connected, likes, load: (l) => void snd.replace(l.sound) }} />;
}


