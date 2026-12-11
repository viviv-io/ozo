// The stream cockpit's controls (8 Dec 2026), shared by the Streams page and its Pop out window
// (#/command/streams/cockpit). Live controls beside the stream (Pops, Autopilot, the Genre blend's quick controls) and
// the "tune the sound" band (Sound, Mixer with Sounds good and the liked mixes, Automation), then murum. One
// useStreamSound for all of them, so a move in one shows in the others at once.
import { useState } from 'react';
import { ContextMenu, PillButton, Tooltip, type ContextMenuSection } from 'maia-ui';
import { Glyph } from '../../../ui/glyphs';
import AutopilotCard from '../autopilot/AutopilotCard';
import BlendPanel from '../blend/BlendPanel';
import { CockpitSection } from './Section';
import { cockpitUrl, monitorUrl, type MonitorKind } from './cockpit';
import { DeviceView } from './DeviceView';
import { PopsBoard } from './PopsLauncher';
import { JamSection } from './JamPanel';
import { SessionStrip } from './SessionStrip';
import { VisualsPanel } from './VisualsPanel';
import type { JamSender } from '../../../../modules/kekek/airTx';
import { platformControl } from './model';
import { useEngineMeters, useLeadVoices, useSoundLikes, useStreamSound } from './useSound';

export type SoundState = ReturnType<typeof useStreamSound>;

/** The Pop out window: just the cockpit, in its own window (a PageWindow in the native app). */
export function openCockpitWindow() {
  window.open(cockpitUrl(location), 'ozo-stream-cockpit', 'popup=yes,width=1180,height=900');
}

/** Open an owner monitor window (live performance, platforms, or the chooser). */
export function openMonitorWindow(kind?: MonitorKind) {
  const size = kind === 'live' ? 'popup=yes,width=1280,height=860' : kind === 'platforms' ? 'popup=yes,width=480,height=640' : 'popup=yes,width=440,height=720';
  const name = kind === 'live' ? 'ozo-stream-monitor-live' : kind === 'platforms' ? 'ozo-stream-monitor-platforms' : 'ozo-stream-monitor';
  window.open(monitorUrl(location, kind), name, size);
}

export function MonitorButton() {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const yt = platformControl('youtube');
  const sections: ContextMenuSection[] = [{
    items: [
      { id: 'live', label: 'Live performance', sub: 'Preview, Hear it here, mixer strips, visuals', run: () => openMonitorWindow('live') },
      { id: 'platforms', label: 'Platforms', sub: 'Outputs, viewer counts, glyphs', run: () => openMonitorWindow('platforms') },
      ...(yt ? [{ id: 'yt-control', label: yt.label, sub: 'Public watch page (no Studio / stream-key UI)', run: () => { window.open(yt.url, 'ozo-yt-control', 'noopener,noreferrer'); } }] : []),
    ],
  }];
  return (
    <>
      <PillButton
        title="Owner monitors: live performance or platforms"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu({ x: r.left, y: r.bottom + 4 });
        }}
      >
        Monitor
      </PillButton>
      {menu && <ContextMenu at={menu} title="Owner monitors" sections={sections} onClose={() => setMenu(null)} />}
    </>
  );
}

export function PopOutButton() {
  return <PillButton onClick={openCockpitWindow} title="Open the cockpit's controls in a window of their own">Pop out</PillButton>;
}

/** Pinned YouTube Live Control Room — quick open from the Autopilot rail / platform glyphs (no encoder touch). */
export function YouTubeControlButton() {
  const yt = platformControl('youtube');
  if (!yt) return null;
  return (
    <Tooltip content={`${yt.label} — open in a new tab`}>
      <PillButton
        size="sm"
        title={yt.label}
        aria-label={yt.label}
        onClick={() => { window.open(yt.url, 'ozo-yt-control', 'noopener,noreferrer'); }}
      >
        <span className="st-plat-pin"><Glyph name="play" size={14} title="" /> YT</span>
      </PillButton>
    </Tooltip>
  );
}

/** Beside the stream: Pops, Visuals, Autopilot and the Genre blend (its genre grid folded). */
export function LiveControls({
  pops = true, jam, running = 0, streamId = null, currentLook = null,
}: {
  pops?: boolean; jam?: JamSender; running?: number; streamId?: string | null; currentLook?: string | null;
}) {
  const snd = useStreamSound();
  return (
    <>
      {pops && (
        <CockpitSection id="pops" title="Pops" meta="effects onto strips · punup, capture…" defaultOpen>
          <PopsBoard s={snd.sound} change={snd.change} />
        </CockpitSection>
      )}
      {jam && <JamSection sender={jam} running={running} />}
      <VisualsPanel streamId={streamId} currentLook={currentLook} />
      <AutopilotCard section />
      <BlendPanel section />
    </>
  );
}

/** Every audio control: Session strip (primary MixGraph + generative engines), then DeviceView for stream-sound EQ/FX. */
export function TuneSound({ snd }: { snd: SoundState }) {
  const voices = useLeadVoices();
  const meters = useEngineMeters();
  const likes = useSoundLikes();
  const { sound: s, change, connected } = snd;
  return (
    <>
      <CockpitSection id="session" title="Session" meta="MixGraph · generative engines · primary instrument surface" defaultOpen>
        <SessionStrip />
      </CockpitSection>
      <DeviceView s={s} change={change} meters={meters} extras={{ voices, connected, likes, load: (l) => void snd.replace(l.sound) }} />
    </>
  );
}
