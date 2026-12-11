// #/command/streams/monitor[/(live|platforms)]: owner monitors from the Streams cockpit (8 Dec 2026).
//   - /live — performance cockpit: stream preview, Hear it here, mixer strips, visuals
//   - /platforms — outputs / viewer counts / platform glyphs
//   - bare /monitor — chooser. Platforms is read-only; live can flip Hear it here (same API as Broadcast).
import { useCallback, useEffect, useState } from 'react';
import { Badge, PillButton, Toggle } from 'maia-ui';
import { get, post, toast } from '../../../api';
import { useRoute } from '../../../router';
import { Glyph } from '../../../ui/glyphs';
import type { StationStatus } from '../../../../modules/broadcast/types';
import { StreamHealth } from './StreamHealth';
import { VisualsPanel } from './VisualsPanel';
import { MixerStrips } from './SoundPanel';
import { HScroll } from './HScroll';
import { useEngineMeters, useStreamSound } from './useSound';
import { destInfo, platformControl, stateTone, type Dest, type Streams as Data } from './model';
import { monitorKind } from './cockpit';
import { BackupListenControls } from './BackupListenControls';
import './streams.css';

const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };
const DEST_GLYPH: Record<string, string> = { twitch: 'radio', youtube: 'play', kick: 'bolt', file: 'tape' };

function CloseBtn() {
  return <PillButton onClick={() => { try { window.close(); } catch { /* a tab, not a window */ } }}>Close</PillButton>;
}

function useStreams() {
  const [d, setD] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => { try { setD(await get<Data>('/api/streams')); setFailed(false); } catch { setFailed(true); } }, []);
  useEffect(() => {
    void load();
    const a = setInterval(() => { void load(); }, 2000);
    const b = setInterval(() => setTick((n) => n + 1), 1000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [load]);
  return { d, failed, tick, rows: d?.rows.filter((r) => r.status) ?? [] };
}

function Chooser() {
  useEffect(() => { document.title = 'Owner monitors'; }, []);
  return (
    <div className="mon mon-choose">
      <header className="mon-head">
        <b>Owner monitors</b>
        <span className="dim">Pick a window</span>
        <CloseBtn />
      </header>
      <div className="mon-choose-row">
        <PillButton onClick={() => { location.hash = '#/command/streams/monitor/live'; }}>Live performance</PillButton>
        <PillButton onClick={() => { location.hash = '#/command/streams/monitor/platforms'; }}>Platforms</PillButton>
      </div>
      <p className="dim mon-choose-note">Live: preview + Hear it here + mixer + visuals. Platforms: outputs and viewer counts.</p>
    </div>
  );
}

function LiveMonitor() {
  const { d, failed, tick, rows } = useStreams();
  const snd = useStreamSound(3000);
  const meters = useEngineMeters();
  const [sel, setSel] = useState('master');
  const [monitor, setMonitor] = useState<boolean | null>(null);
  const main = rows[0] ?? null;
  useEffect(() => { document.title = 'Live performance monitor'; }, []);
  useEffect(() => {
    const load = () => get<StationStatus>('/api/broadcast/status').then((s) => setMonitor(s.monitor)).catch(() => {});
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  const hear = async (on: boolean) => {
    setMonitor(on);
    try { await post('/api/broadcast/monitor', { on }); }
    catch (e) {
      toast(e instanceof Error ? e.message : 'Hear it here failed', 'error');
      void get<StationStatus>('/api/broadcast/status').then((s) => setMonitor(s.monitor)).catch(() => {});
    }
  };
  return (
    <div className="mon mon-live">
      <header className="mon-head">
        <b>Live performance</b>
        <span className="dim">{failed ? 'stream manager not answering' : main ? `${main.spec.id} · ${main.status!.mode === 'live' ? 'LIVE' : 'test'}` : 'No stream running'}</span>
        <Toggle
          label="Hear it here"
          description={monitor === null ? 'Needs the #/broadcast output page' : 'Speakers on this Mac (same path as Broadcast)'}
          checked={Boolean(monitor)}
          onChange={(on) => void hear(on)}
        />
        <BackupListenControls onLocalHear={(on) => void hear(on)} />
        <CloseBtn />
      </header>
      <div className="mon-live-grid">
        <section className="mon-live-preview" aria-label="Stream preview">
          {main ? (
            <>
              <div className="mon-pic mon-pic-lg">
                {main.status!.thumbAt
                  ? <img src={`/api/streams/${main.spec.id}/thumb?t=${tick}`} alt={`${main.spec.id}: the stream's picture a moment ago`} width={1280} height={720} />
                  : <span className="dim">No picture yet</span>}
              </div>
              <div className="mon-live-meta">
                <Badge tone={BADGE[stateTone(main.status!)]} dot>{`${main.status!.mode === 'live' ? 'LIVE · ' : 'test · '}${main.status!.state}`}</Badge>
                <StreamHealth r={main} gpu={d?.gpu ?? null} />
              </div>
            </>
          ) : <p className="dim">Start a stream to preview here.</p>}
        </section>
        <section className="mon-live-visuals" aria-label="Visuals">
          <VisualsPanel streamId={main?.spec.id ?? null} currentLook={main?.status?.look ?? main?.spec.look ?? null} />
        </section>
      </div>
      <section className="mon-live-mixer" aria-label="Mixer strips">
        <div className="mon-live-mixer-head">
          <b>Mixer</b>
          <span className="dim">{snd.connected === false ? 'sound API not connected' : 'strips · open the main cockpit for EQ/FX panes'}</span>
        </div>
        <HScroll label="Monitor mixer strips">
          <MixerStrips s={snd.sound} change={snd.change} meters={meters} selected={sel} onSelect={setSel} />
        </HScroll>
      </section>
    </div>
  );
}

function PlatformsMonitor() {
  const { failed, rows } = useStreams();
  const [st, setSt] = useState<StationStatus | null>(null);
  useEffect(() => { document.title = 'Platforms monitor'; }, []);
  useEffect(() => {
    const load = () => get<StationStatus>('/api/broadcast/status').then(setSt).catch(() => setSt(null));
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  const v = st?.viewers;
  const outs = rows.flatMap((r) => {
    const also = ((r.spec as { also?: { dest: string }[] }).also ?? []).map((a) => a.dest);
    return [r.spec.dest, ...also].filter(Boolean).map((dest) => ({ id: r.spec.id, dest, mode: r.status?.mode, state: r.status?.state }));
  });
  return (
    <div className="mon mon-plat">
      <header className="mon-head">
        <b>Platforms</b>
        <span className="dim">{failed ? 'stream manager not answering' : `${outs.length} output${outs.length === 1 ? '' : 's'}`}</span>
        <BackupListenControls />
        <CloseBtn />
      </header>
      <div className="mon-plat-viewers" aria-label="Viewer counts">
        <div className="mon-plat-total">
          <span className="dim">Viewers</span>
          {/* Real platform sum only — never a SIM stand-in. */}
          <b>{!v || v.sim || v.total == null ? '—' : v.total}</b>
        </div>
        <div className="mon-plat-svc">
          <Glyph name="radio" size={16} title="Twitch" />
          <span>Twitch</span>
          <b>{v?.sim ? '—' : (v?.twitch.n ?? '—')}</b>
          {!v?.sim && v?.twitch.why && <span className="dim mon-plat-why" title={v.twitch.why}>?</span>}
        </div>
        <div className="mon-plat-svc">
          <Glyph name="bolt" size={16} title="Kick" />
          <span>Kick</span>
          <b>{v?.sim ? '—' : (v?.kick?.n ?? '—')}</b>
          {!v?.sim && v?.kick?.why && <span className="dim mon-plat-why" title={v.kick.why}>?</span>}
        </div>
        {(() => {
          const yt = platformControl('youtube');
          const body = (
            <>
              <Glyph name="play" size={16} title="YouTube" />
              <span>YouTube</span>
              <b>{v?.sim ? '—' : (v?.youtube.n ?? '—')}</b>
              {!v?.sim && v?.youtube.why && <span className="dim mon-plat-why" title={v.youtube.why}>?</span>}
            </>
          );
          return yt ? (
            <a className="mon-plat-svc mon-plat-link" href={yt.url} target="ozo-yt-control" rel="noopener noreferrer" title={`${yt.label} — open`}>
              {body}
            </a>
          ) : (
            <div className="mon-plat-svc">{body}</div>
          );
        })()}
      </div>
      <ul className="mon-plat-outs">
        {outs.length === 0 && <li className="dim">No running stream outputs.</li>}
        {outs.map((o) => {
          const info = destInfo(o.dest as Dest);
          const dash = platformControl(o.dest);
          return (
            <li key={`${o.id}-${o.dest}`}>
              {dash ? (
                <a className="mon-plat-glyph" href={dash.url} target="ozo-yt-control" rel="noopener noreferrer" title={`${dash.label} — open`}>
                  <Glyph name={DEST_GLYPH[o.dest] ?? 'web'} size={16} title={info.label} />
                </a>
              ) : (
                <Glyph name={DEST_GLYPH[o.dest] ?? 'web'} size={16} title={info.label} />
              )}
              <span className="mon-plat-dest">{info.label}</span>
              <span className="dim">{o.id}</span>
              <Badge tone={o.mode === 'live' ? 'live' : 'neutral'} dot>{o.mode === 'live' ? 'LIVE' : o.state ?? '—'}</Badge>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function MonitorPage() {
  const { sub } = useRoute();
  // CommandRoot mounts us for any /streams/monitor…; sub is under /command (e.g. /streams/monitor/live).
  const kind = monitorKind(sub.includes('/streams/monitor') ? sub.slice(sub.indexOf('/streams/monitor')) : sub);
  if (kind === 'live') return <LiveMonitor />;
  if (kind === 'platforms') return <PlatformsMonitor />;
  return <Chooser />;
}
