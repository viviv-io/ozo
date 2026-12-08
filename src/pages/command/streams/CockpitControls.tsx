// The stream cockpit's controls (8 Dec 2026), shared by the Streams page and its Pop out window
// (#/command/streams/cockpit). Live controls beside the stream (Pops, Autopilot, the Genre blend's quick controls) and
// the "tune the sound" band (Sound, Mixer with Sounds good and the liked mixes, Automation), then murum. One
// useStreamSound for all of them, so a move in one shows in the others at once.
import { Suspense, lazy } from 'react';
import { PillButton } from 'maia-ui';
import AutopilotCard from '../autopilot/AutopilotCard';
import BlendPanel from '../blend/BlendPanel';
import { CockpitSection } from './Section';
import { murumSummary, soundSummary, cockpitUrl } from './cockpit';
import { AutomationPanel, LikedMixes, MixerPanel, NotConnected, SoundPanel } from './SoundPanel';
import { MurumPanel } from './MurumPanel';
import { PopsLauncher } from './PopsLauncher';
import { JamSection } from './JamPanel';
import { VisualsPanel } from './VisualsPanel';
import type { JamSender } from '../../../../modules/kekek/airTx';
import { useEngineMeters, useLeadVoices, useSoundLikes, useStreamSound } from './useSound';
import { ENGINES } from '../../../../modules/broadcast/sound';

export type SoundState = ReturnType<typeof useStreamSound>;
const EqEditor = lazy(() => import('./EqEditor'));

/** The Pop out window: just the cockpit, in its own window (a PageWindow in the native app). */
export function openCockpitWindow() {
  window.open(cockpitUrl(location), 'ozo-stream-cockpit', 'popup=yes,width=1180,height=900');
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

/** The "tune the sound" band: layers and the lead, every engine's strip, and the automation, together. */
export function TuneSound({ snd }: { snd: SoundState }) {
  const voices = useLeadVoices();
  const meters = useEngineMeters();
  const likes = useSoundLikes();
  const { sound: s, change, connected } = snd;
  const name = (id: string) => voices.find((v) => v.id === id)?.name ?? id;
  const off = ENGINES.filter((e) => !s.engines[e.id].on).length;
  return (
    <>
    <div className="ck-tune">
      <CockpitSection id="sound" title="Sound" meta={soundSummary(s, name)} defaultOpen className="ck-tune-sound">
        <SoundPanel s={s} change={change} voices={voices} connected={connected} />
      </CockpitSection>
      <CockpitSection id="mixer" title="Mixer" meta={`${ENGINES.length - off} of ${ENGINES.length} engines on${meters ? '' : ' · no meters'}`} defaultOpen className="ck-tune-mixer">
        <MixerPanel s={s} change={change} meters={meters} connected={connected} onLike={likes.like} />
        <LikedMixes likes={likes.likes} onLoad={(l) => void snd.replace(l.sound)} onDelete={(id) => void likes.remove(id)} />
      </CockpitSection>
      <CockpitSection id="automation" title="Automation" meta={s.automation.on ? `on · ${Object.values(s.automation.moves).filter(Boolean).length} moves` : 'off'} defaultOpen className="ck-tune-auto">
        <AutomationPanel s={s} change={change} connected={connected} />
      </CockpitSection>
    </div>
    <EqSection snd={snd} />
    </>
  );
}

/** beleb, the dynamic EQ, on the stream's master (before the limiter). Each engine's own EQ opens from its mixer strip. */
export function EqSection({ snd }: { snd: SoundState }) {
  const { sound: s, change, connected } = snd;
  const strips = Object.keys(s.eq.strips).length;
  const meta = `master ${s.eq.master.bands.length ? `${s.eq.master.bands.length} band${s.eq.master.bands.length === 1 ? '' : 's'}` : 'flat'} · ${strips ? `${strips} strip${strips === 1 ? '' : 's'} with EQ` : 'no strip EQs'}`;
  return (
    <CockpitSection id="eq" title="EQ" meta={meta}>
      <NotConnected connected={connected} />
      <p className="dim ck-note">beleb on the stream's master, before the limiter. Double-click the graph to add a band. An engine's own EQ opens from EQ on its mixer strip. No analyser here: the stream's sound isn't in this window.</p>
      <Suspense fallback={<p className="dim">Loading beleb…</p>}>
        <EqEditor title="Master EQ" state={s.eq.master} onChange={(master) => change({ eq: { master } })} />
      </Suspense>
    </CockpitSection>
  );
}

export function MurumSection({ snd }: { snd: SoundState }) {
  return (
    <CockpitSection id="murum" title="Murum" meta={murumSummary(snd.sound.murum)} defaultOpen={snd.sound.murum.on}>
      <MurumPanel s={snd.sound} change={snd.change} connected={snd.connected} />
    </CockpitSection>
  );
}
