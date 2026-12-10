// #/command/streams/cockpit: the stream cockpit's controls alone, for the Pop out window (Streams page, "Pop out"; in the
// native app window.open becomes a PageWindow, as senes's second window does). Each stream's small picture and health,
// then the "tune the sound" band (Sound, Mixer with Sounds good, Automation), murum, and the Genre blend's quick
// controls. The same sections and ids as the Streams page (cockpit-<name>), with their own nav bar.
import { useCallback, useEffect, useState } from 'react';
import { Badge, GlassCard, PillButton } from 'maia-ui';
import { get } from '../../../api';
import { Page } from '../../../ui/bits';
import BlendPanel from '../blend/BlendPanel';
import { TuneSound } from './CockpitControls';
import { CockpitNav, CockpitSection } from './Section';
import { SoundsGood } from './SoundPanel';
import { StreamHealth } from './StreamHealth';
import { VisualsPanel } from './VisualsPanel';
import { stateTone, type Streams as Data } from './model';
import { useSoundLikes, useStreamSound } from './useSound';
import './streams.css';
import { StreamsLoupe } from './loupe/StreamsLoupe';
import { JamSection, useJam } from './JamPanel';
import AutopilotCard from '../autopilot/AutopilotCard';

const ONLY = ['stream', 'session', 'jam', 'visuals', 'autopilot', 'sound', 'mixer', 'eq', 'automation', 'murum', 'genre-blend'] as const;
const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };

export default function CockpitPage() {
  const [d, setD] = useState<Data | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => { try { setD(await get<Data>('/api/streams')); } catch { setD(null); } }, []);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); setTick((n) => n + 1); }, 3000); return () => clearInterval(t); }, [load]);
  const snd = useStreamSound();
  const likes = useSoundLikes();
  const rows = d?.rows.filter((r) => r.status) ?? [];
  const jam = useJam(d?.rows);
  return (
    <Page wide title="Stream cockpit" line={d ? `${rows.length} running` : 'Loading…'}
      actions={<PillButton onClick={() => { try { window.close(); } catch { /* a tab, not a window */ } }}>Close</PillButton>}>
      {/* The Streams loupe (⌘K on this page): it jumps to the sections by their ids, cockpit-<name> (cockpit.ts). */}
      <StreamsLoupe />
      <CockpitNav only={ONLY} actions={<SoundsGood onLike={likes.like} compact />} />
      <CockpitSection id="stream" title="Stream" meta={rows.length ? rows.map((r) => `${r.spec.id} ${r.status!.mode === 'live' ? 'LIVE' : 'test'}`).join(' · ') : 'nothing running'} defaultOpen>
        <div className="ck-mini-grid">
          {rows.length === 0 && <p className="dim">No stream is running. Start one on the Streams page.</p>}
          {rows.map((r) => (
            <GlassCard key={r.spec.id} variant="panel" className="ck-mini">
              <div className="st-title"><b>{r.spec.id}</b><Badge tone={BADGE[stateTone(r.status!)]} dot>{`${r.status!.mode === 'live' ? 'LIVE · ' : 'test · '}${r.status!.state}`}</Badge></div>
              {r.status!.thumbAt ? <img className="ck-mini-thumb" src={`/api/streams/${r.spec.id}/thumb?t=${tick}`} alt={`${r.spec.id}: the stream's picture a moment ago`} width={320} height={180} /> : null}
              <StreamHealth r={r} gpu={d?.gpu ?? null} />
            </GlassCard>
          ))}
        </div>
      </CockpitSection>
      {/* Session is the primary instrument surface — ahead of Jam / legacy mixer. */}
      <TuneSound snd={snd} />
      <JamSection sender={jam} running={rows.length} />
      <VisualsPanel
        streamId={rows[0]?.spec.id ?? null}
        currentLook={rows[0]?.spec.look ?? null}
      />
      <AutopilotCard section />
      <BlendPanel section />
    </Page>
  );
}
