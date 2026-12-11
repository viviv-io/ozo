// The station dashboard (#/command/broadcast; dev server and the station build only). Everything that controls the
// station lives here, never on the output: Go live and Stop, the destination, the clean-feed preview (exactly what goes
// out), health (bitrate, fps, dropped frames, ffmpeg speed, reconnects), audio (peak, RMS, clipping, silence, mono
// compatibility, Space), memory, the queue, the feed of the owner's own music, the looks and their licences, the overlay
// layout, chat, the running credits, setup and the event log. It can also watch a station on another machine.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Checkbox, CodeBlock, Collapsible, ColorPicker, ConfirmDialog, CopyButton, EmptyState, GlassCard, IconButton, LinkButton, Meter, PillButton, PrimaryButton, ScopeFrame, Segmented, Select, Slider, StarIcon, Stepper, Table, TabPanel, Tabs, TextField, Toggle, type TableColumn } from 'maia-ui';
import { get, post } from '../../api';
import { Page } from '../../ui/bits';
import type { ChatStatus } from '../../../modules/broadcast/chat/controller';
import type { LookRow } from '../../../modules/broadcast/looks';
import { CARDS, LOCKS, THEMES, type Corner, type LockId, type OverlayLayout, type OverlaySlot, type ScreenCard, type ScreenState, type ThemeId } from '../../../modules/broadcast/layout';
import { COMMANDS, OWNER_CHECK, usage, type CommandDef } from '../../../modules/broadcast/chat/registry';
import { CARD_PRESETS, parseCard } from '../../../modules/broadcast/chat/owner';
import { termCard } from '../../pages/broadcast/overlay';
import { SPECS } from '../../pages/broadcast/themes';
import type { FeedView, HistoryPoint, SinkKind, StationStatus } from '../../../modules/broadcast/types';
import './broadcast-dash.css';
import AutopilotCard from './autopilot/AutopilotCard';
import BlendPanel from './blend/BlendPanel';
import { BackupListenControls } from './streams/BackupListenControls';

type Track = FeedView['tracks'][number];
const ago = (t: number | null, now = Date.now()) => (t ? `${Math.max(0, Math.round((now - t) / 1000))} s ago` : '—');
const dur = (s: number | null | undefined) => { if (s === null || s === undefined || !isFinite(s)) return '—'; const m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : m ? `${m} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`; };
const n1 = (x: number | null | undefined, unit = '') => (x === null || x === undefined || !isFinite(x) ? '—' : `${Math.round(x * 10) / 10}${unit}`);
const STATE_TONE = { off: 'neutral', starting: 'info', live: 'live', reconnecting: 'warn', 'waiting-page': 'error' } as const;
const DEST: { value: SinkKind; label: string }[] = [
  { value: 'test', label: 'Test sink (nothing leaves the Mac)' }, { value: 'file', label: 'Local file (FLV)' },
  { value: 'youtube', label: 'YouTube' }, { value: 'twitch', label: 'Twitch' }, { value: 'both', label: 'YouTube and Twitch' },
];
const CORNERS: { value: Corner; label: string }[] = [{ value: 'tl', label: 'Top left' }, { value: 'tr', label: 'Top right' }, { value: 'bl', label: 'Bottom left' }, { value: 'br', label: 'Bottom right' }];

/** The clean feed: the latest captured frame, fetched only while an output page is open (no frame otherwise). */
function Preview({ frameT, on }: { frameT: number; on: boolean }) {
  if (!on) return <div className="bd-preview bd-preview-empty"><span>Open #/broadcast to see the output here.</span></div>;
  return <img className="bd-preview" alt="The output, as captured" src={`/api/broadcast/frame?t=${frameT}`} />;
}

function Stat({ label, value }: { label: string; value: string }) { return <div className="bd-stat"><span>{label}</span><b>{value}</b></div>; }

/** A small line chart over the last hour, drawn into maia-ui's ScopeFrame (no sparkline in maia-ui yet). */
function Spark({ label, points, pick, unit, min }: { label: string; points: HistoryPoint[]; pick: (p: HistoryPoint) => number; unit: string; min?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio), g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    if (points.length < 2) return;
    const v = points.map(pick), lo = min ?? Math.min(...v), hi = Math.max(...v, lo + 1e-6), t0 = points[0].t, t1 = points[points.length - 1].t || t0 + 1;
    g.strokeStyle = getComputedStyle(c).getPropertyValue('--viviv-ecto') || '#7cf3ff'; g.lineWidth = 1.5 * devicePixelRatio; g.beginPath();
    points.forEach((p, i) => { const x = ((p.t - t0) / Math.max(1, t1 - t0)) * w, y = h - ((v[i] - lo) / (hi - lo)) * (h - 6) - 3; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  }, [points, pick, min]);
  const last = points.length ? pick(points[points.length - 1]) : null;
  return <ScopeFrame canvasRef={ref} height={64} label={`${label} ${n1(last, unit)}`} />;
}

function useStatus(station: number | null) {
  const [s, setS] = useState<StationStatus | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    const load = () => get<StationStatus>(station === null ? '/api/broadcast/status' : `/api/broadcast/remote?i=${station}`).then((x) => { if (alive) { setS(x); setErr(''); } }).catch((e) => alive && setErr((e as Error).message));
    void load(); const t = setInterval(load, 2000); return () => { alive = false; clearInterval(t); };
  }, [station]);
  return { s, err };
}

/** Station Go live / Stop / dest / Hear / health tabs. `flat`: Streams cockpit tile (no Page chrome; Autopilot / Blend stay on Streams). */
export function BroadcastStationPanel({ flat = false }: { flat?: boolean }) {
  const [stations, setStations] = useState<{ i: number; name: string; url: string }[]>([]);
  const [where, setWhere] = useState<string>('here');
  const station = where === 'here' ? null : Number(where);
  const { s, err } = useStatus(station);
  const [sink, setSink] = useState<SinkKind>('test');
  const [radio, setRadio] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<'health' | 'feed' | 'looks' | 'overlay' | 'chat' | 'credits' | 'setup' | 'log'>('health');
  const [frameT, setFrameT] = useState(0);
  const tabsId = flat ? 'bd-tile' : 'bd';
  useEffect(() => { get<typeof stations>('/api/broadcast/stations').then(setStations).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => setFrameT(Date.now()), 3000); return () => clearInterval(t); }, []);

  const go = async () => {
    setConfirm(false); setBusy('Starting…');
    try { await post('/api/broadcast/start', { sink, radio }); setBusy(''); } catch (e) { setBusy((e as Error).message); }
  };
  const stop = async () => {
    try { await post(station === null ? '/api/broadcast/stop' : `/api/broadcast/remote/stop?i=${station}`, {}); } catch (e) { setBusy((e as Error).message); }
  };
  const live = Boolean(s?.want);
  const uptime = s?.liveSince ? dur((s.now - s.liveSince) / 1000) : '—';
  const pub = sink === 'youtube' || sink === 'twitch' || sink === 'both';

  const controls = (
    <>
      <GlassCard variant="panel" className={flat ? 'bd-section bd-flat-card' : 'bd-section'}>
        <div className="bd-spread">
          <div className="bd-row">
            <Badge tone={s ? STATE_TONE[s.state] : 'neutral'} dot>{s ? s.state.replace('-', ' ') : '…'}</Badge>
            {live && <span className="dim">up {uptime} · {s?.target}</span>}
            {err && <Badge tone="error">{err}</Badge>}
            {flat && <LinkButton href="#/broadcast" variant="pill" size="sm">Open the output</LinkButton>}
          </div>
          <div className="bd-row">
            {stations.length > 0 && <Select label="Station" value={where} onChange={setWhere} options={[{ value: 'here', label: 'This Mac' }, ...stations.map((x) => ({ value: String(x.i), label: x.name }))]} />}
            {station === null && <>
              <Select label="Destination" value={sink} onChange={(v: SinkKind) => setSink(v)} options={DEST} disabled={live} />
              <Toggle label="Radio (HLS)" checked={radio} onChange={setRadio} />
              <Toggle label="Hear it here" description={s?.monitor === null ? 'Open #/broadcast first' : 'The output window\'s speakers'} checked={Boolean(s?.monitor)} onChange={(on) => void post('/api/broadcast/monitor', { on }).catch(() => {})} />
              <BackupListenControls onLocalHear={(on) => post('/api/broadcast/monitor', { on }).catch(() => {})} />
              {!live ? <PrimaryButton onClick={() => (pub ? setConfirm(true) : void go())} disabled={!s || (pub && !s.ffmpeg.path)}>Go live</PrimaryButton> : <PillButton danger onClick={() => void stop()}>Stop</PillButton>}
            </>}
            {station !== null && live && <PillButton danger onClick={() => void stop()}>Stop (needs the station token)</PillButton>}
          </div>
        </div>
        {station === null && <StreamOutRow s={s} />}
        {busy && <p className="bd-note">{busy}</p>}
        {s && pub && !live && <p className="bd-note">Needs {sink === 'both' ? 'both stream keys' : `the ${sink === 'twitch' ? 'Twitch' : 'YouTube'} stream key`} in the Keychain (Setup tab){sink === 'both' ? ` and about ${n1(2 * s.targetKbps / 1000, ' Mb/s')} of upload` : ''}.</p>}
        {s?.alerts.length ? <div className="bd-alerts">{s.alerts.map((a) => <Badge key={a.id} tone={a.level === 'info' ? 'info' : a.level}>{a.text}</Badge>)}</div> : s ? <Badge tone="live">No alerts</Badge> : null}
      </GlassCard>
      <ConfirmDialog open={confirm} title={`Go live on ${sink === 'both' ? 'YouTube and Twitch' : sink === 'twitch' ? 'Twitch' : 'YouTube'}?`} confirmLabel="Go live" danger onCancel={() => setConfirm(false)} onConfirm={() => void go()}
        body="This sends the output to the public stream with the key from the Keychain. Stop ends it." />
      {station === null && !flat && <YourCommands />}
      <Tabs id={tabsId} label="Station sections" value={tab} onChange={setTab} tabs={[
        { value: 'health', label: 'Health' }, { value: 'feed', label: 'Feed' }, { value: 'looks', label: 'Looks' }, { value: 'overlay', label: 'Overlay' },
        { value: 'chat', label: 'Chat' }, { value: 'credits', label: 'Credits' }, { value: 'setup', label: 'Setup' }, { value: 'log', label: 'Event log' },
      ]} />
      <TabPanel id={tabsId} value={tab}>
        {tab === 'health' && <Health s={s} frameT={frameT} remote={station !== null} />}
        {tab === 'feed' && station === null && <Feed />}
        {tab === 'looks' && station === null && <Looks />}
        {tab === 'overlay' && station === null && <Overlay frameT={frameT} on={Boolean(s?.page)} s={s} />}
        {tab === 'chat' && station === null && <Chat />}
        {tab === 'credits' && station === null && <Credits />}
        {tab === 'setup' && <Setup s={s} />}
        {tab === 'log' && <Log s={s} />}
        {station !== null && !['health', 'setup', 'log'].includes(tab) && <EmptyState compact>Open this on the station itself to change it; from here it is read-only.</EmptyState>}
      </TabPanel>
    </>
  );

  if (flat) return <div className="bd-flat" aria-label="Broadcast station">{controls}</div>;

  return (
    <Page title="Broadcast" line={<>The station: Holo and your own music, captured in <a href="#/broadcast">#/broadcast</a> and sent through ffmpeg. Control it here; the output shows nothing to click.</>}
      actions={<><LinkButton href="#/command" variant="pill" size="sm">Command Center</LinkButton><LinkButton href="#/broadcast" variant="pill" size="sm">Open the output</LinkButton><LinkButton href="#/command/streams" variant="pill" size="sm">Streams cockpit</LinkButton></>}>
      {controls}
      <AutopilotCard />
      <BlendPanel />
    </Page>
  );
}

export default function BroadcastDash() {
  return <BroadcastStationPanel />;
}

function Health({ s, frameT, remote }: { s: StationStatus | null; frameT: number; remote: boolean }) {
  const [space, setSpace] = useState<{ on: boolean; amount: number } | null>(null);
  const pageSpace = s?.page?.space;
  useEffect(() => { if (pageSpace && !space) setSpace(pageSpace); }, [pageSpace, space]);
  if (!s) return <EmptyState compact>Looking…</EmptyState>;
  const p = s.page, pr = s.progress, h = s.history;
  const setSp = (v: { on: boolean; amount: number }) => { setSpace(v); void post('/api/broadcast/feed/settings', { space: v }); };
  const level = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));
  return <>
    <div className="bd-health-tiles">
      <GlassCard variant="panel" className="bd-card">
        <h2>What goes out</h2>
        {remote ? <p className="bd-note">The preview shows on the station itself.</p> : <Preview frameT={frameT} on={Boolean(p)} />}
        <p className="bd-note">The clean feed: the composited 1920×1080 frame (Holo and overlays), refreshed every 3 s.</p>
      </GlassCard>
      <GlassCard variant="panel" className="bd-card">
        <h2>Output</h2>
        <div className="bd-stats">
          <Stat label="Bitrate" value={n1(s.kbps, ' kb/s')} />
          <Stat label="Frames/s" value={n1(pr?.fps ?? p?.fps)} />
          <Stat label="Dropped" value={pr ? String(pr.drop) : '—'} />
          <Stat label="ffmpeg speed" value={pr ? `${n1(pr.speed)}×` : '—'} />
          <Stat label="Encoder" value={s.ffmpeg.path ? s.ffmpeg.encoder : 'no ffmpeg'} />
          <Stat label="Reconnects" value={String(s.reconnects)} />
          <Stat label="Chunks" value={`${s.chunks} · ${ago(s.lastChunkAt, s.now)}`} />
          <Stat label="Recorder" value={p?.recorder ? p.recorder.mime.split(';')[0] : '—'} />
        </div>
        {s.destinations.length > 0 && <div className="bd-row">{s.destinations.map((d) => <Badge key={d.id} tone={d.state === 'ok' ? 'live' : d.state === 'failing' ? 'error' : 'neutral'} title={d.lastError ?? undefined} dot>{d.id}: {d.state}</Badge>)}</div>}
        {s.upload.needMbps > 0 && <p className="bd-note">Upload needed: {n1(s.upload.needMbps, ' Mb/s')}{s.upload.haveMbps ? `, this Mac has ${n1(s.upload.haveMbps, ' Mb/s')} (headroom ${n1(s.upload.haveMbps - s.upload.needMbps, ' Mb/s')})` : ' (set "uploadMbps" in station.json to see the headroom)'}. ffmpeg speed under 1.0× means the upload can't keep up.</p>}
        {s.lastError && <p className="bd-note">Last error: <span className="bd-mono">{s.lastError}</span></p>}
      </GlassCard>
      <GlassCard variant="panel" className="bd-card">
        <h2>Audio</h2>
        <div className="bd-meter"><span>Peak</span><Meter value={level(p?.audio.peakDb ?? -90)} label="Peak level" /><span>{n1(p?.audio.peakDb, ' dB')}</span></div>
        <div className="bd-meter"><span>RMS</span><Meter value={level(p?.audio.rmsDb ?? -90)} label="RMS level" /><span>{n1(p?.audio.rmsDb, ' dB')}</span></div>
        <div className="bd-meter"><span>Mono</span><Meter value={((p?.correlation ?? 0) + 1) / 2} label="Correlation, left to right" /><span>{p?.correlation === null || p?.correlation === undefined ? '—' : p.correlation.toFixed(2)}</span></div>
        <div className="bd-row">{p?.audio.clip ? <Badge tone="error">Clipping</Badge> : <Badge tone="live">No clipping</Badge>}{p && p.audio.silentFor > 0 ? <Badge tone={p.audio.silentFor > 10 ? 'error' : 'warn'}>Silent {Math.round(p.audio.silentFor)} s</Badge> : <Badge tone="live">Sound</Badge>}</div>
        {!remote && space && <>
          <Toggle label="Space (headphone 3D)" description="HRTF panning on Generate's textures, gentle widening on songs; the low end stays mono. The stream stays stereo." checked={space.on} onChange={(on) => setSp({ ...space, on })} />
          <Slider label="Space amount" value={space.amount} min={0} max={1} step={0.05} display={`${Math.round(space.amount * 100)}%`} disabled={!space.on} onChange={(amount) => setSp({ ...space, amount })} />
        </>}
        <p className="bd-note">Mono: 1 is mono, 0 wide, below 0 out of phase (thin on speakers).</p>
      </GlassCard>
      <GlassCard variant="panel" className="bd-card">
        <h2>Now</h2>
        <div className="bd-stats">
          <Stat label="Now playing" value={p?.now ? (p.now.kind === 'generate' ? 'Generate' : p.now.title) : '—'} />
          <Stat label="Ends in" value={dur(p?.now?.endsIn)} />
          <Stat label="Up next" value={s.queue.upNext ?? '—'} />
          <Stat label="Songs on air" value={String(s.queue.onAir)} />
          <Stat label="Fresh songs" value={`${s.queue.fresh} · ${dur(s.queue.freshMinutes * 60)}`} />
          <Stat label="Look" value={p?.look ? `${p.look.name} · ${p.look.licence}` : '—'} />
          <Stat label="Page memory" value={p?.heap ? `${Math.round(p.heap.usedMB)} MB` : '—'} />
          <Stat label="Server memory" value={`${Math.round(s.server.rssMB)} MB${s.server.ffmpegMB ? ` + ffmpeg ${Math.round(s.server.ffmpegMB)}` : ''}`} />
          <Stat label="Next reload" value={p ? dur((p.reloadAt - Date.now()) / 1000) : '—'} />
        </div>
        <p className="bd-note">Fresh songs haven't played inside the no-repeat window; once they run out, Generate fills.</p>
      </GlassCard>
    </div>
    <div className="bd-health-sparks">
      <Spark label="Bitrate" points={h} pick={(x) => x.kbps} unit=" kb/s" min={0} />
      <Spark label="Frames/s" points={h} pick={(x) => x.fps} unit="" min={0} />
      <Spark label="RMS" points={h} pick={(x) => x.rms} unit=" dB" />
      <Spark label="Page memory" points={h} pick={(x) => x.heap} unit=" MB" min={0} />
      <Spark label="Server memory" points={h} pick={(x) => x.rss} unit=" MB" min={0} />
    </div>
  </>;
}

function Feed() {
  const [f, setF] = useState<FeedView | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const load = () => get<FeedView>('/api/broadcast/feed').then(setF).catch(() => {});
  useEffect(() => { void load(); const t = setInterval(load, 10_000); return () => { clearInterval(t); audio.current?.pause(); }; }, []);
  const set = (id: string, patch: object) => post<FeedView>('/api/broadcast/feed/track', { id, ...patch }).then(setF);
  const settings = (patch: object) => post<FeedView>('/api/broadcast/feed/settings', patch).then(setF);
  const preview = (t: Track) => {
    audio.current?.pause();
    if (playing === t.id) { setPlaying(null); return; }
    const a = new Audio(`/api/audio?p=${encodeURIComponent(t.rel)}`); a.volume = Math.min(1, Math.pow(10, t.gainDb / 20)); void a.play(); audio.current = a; setPlaying(t.id);
  };
  const cols = useMemo<TableColumn<Track>[]>(() => [
    { key: 'title', label: 'Track', truncate: true, render: (t) => <span title={t.source}>{t.title}</span> },
    { key: 'source', label: 'From', width: 80 },
    { key: 'rights', label: 'Rights', truncate: true, render: (t) => <span className="bd-row"><Badge tone={t.rights.status === 'ok' ? 'live' : t.rights.status === 'check' ? 'warn' : 'error'} title={t.rights.why}>{t.rights.status === 'check' ? 'check rights' : t.rights.status}</Badge><span className="dim" title={t.rights.why}>{t.rights.why}</span></span> },
    { key: 'len', label: 'Length', width: 90, numeric: true, render: (t) => dur(t.seconds) },
    { key: 'loud', label: 'LUFS → gain', width: 120, numeric: true, render: (t) => (t.lufs === null ? <span className="dim">not measured</span> : `${n1(t.lufs)} → ${t.gainDb > 0 ? '+' : ''}${t.gainDb} dB`) },
    { key: 'bpm', label: 'BPM · key', width: 130, render: (t) => [t.bpm ? Math.round(t.bpm) : null, t.key].filter(Boolean).join(' · ') || '—' },
    { key: 'last', label: 'Played', width: 100, render: (t) => (t.lastPlayed ? new Date(t.lastPlayed).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—') },
    { key: 'actions', label: 'On air', width: 330, render: (t) => <span className="bd-row">
      <Checkbox label="On air" checked={t.onAir} disabled={t.rights.status === 'refused' || t.removed || (t.rights.status === 'check' && !t.ticked)} onChange={(v) => void set(t.id, { onAir: v })} />
      {t.rights.status === 'check' && <Checkbox label="Rights OK" title="Tick when every sound in it is yours or cleared" checked={t.ticked} onChange={(v) => void set(t.id, { ticked: v })} />}
      <IconButton aria-label="Favourite (plays more)" pressed={t.favourite} onClick={() => void set(t.id, { favourite: !t.favourite })}><StarIcon filled={t.favourite} /></IconButton>
      <PillButton size="sm" onClick={() => preview(t)} disabled={t.rights.status === 'refused'}>{playing === t.id ? 'Stop' : 'Preview'}</PillButton>
      <PillButton size="sm" onClick={() => void set(t.id, { removed: !t.removed })} title="Takes it out of the feed; the file is never touched">{t.removed ? 'Put back' : 'Remove'}</PillButton>
    </span> },
  ], [playing]);
  if (!f) return <EmptyState compact>Looking…</EmptyState>;
  const st = f.settings;
  return <div className="bd-section">
    <GlassCard variant="panel" className="bd-card">
      <div className="bd-spread"><h2>Rotation</h2><PillButton size="sm" onClick={() => void post<FeedView>('/api/broadcast/feed/scan', {}).then(setF)}>{f.scanning ? 'Scanning…' : 'Scan now'}</PillButton></div>
      <div className="bd-row">
        <Stepper label="A song at least every" unit="min" value={st.songEveryMin} min={1} max={120} onChange={(v) => void settings({ songEveryMin: v })} />
        <Stepper label="Generate between songs" unit="min" value={st.fillMin} min={0} max={60} onChange={(v) => void settings({ fillMin: v })} />
        <Stepper label="No repeat within" unit="h" value={st.noRepeatHours} min={0} max={48} onChange={(v) => void settings({ noRepeatHours: v })} />
        <Stepper label="Favourites weigh" unit="×" value={st.favouriteWeight} min={1} max={10} onChange={(v) => void settings({ favouriteWeight: v })} />
      </div>
      <div className="bd-row">
        <Toggle label="Watch song exports (Songs/*/Export)" checked={st.watchExports} onChange={(v) => void settings({ watchExports: v })} />
        <Toggle label="Watch demos (Songs/*/Demo, off air until ticked)" checked={st.watchDemos} onChange={(v) => void settings({ watchDemos: v })} />
        <Toggle label="Song renders" checked={st.includeRenders} onChange={(v) => void settings({ includeRenders: v })} />
      </div>
      <p className="bd-note">Drop finished music (WAV, AIFF, FLAC, MP3) in <span className="bd-mono">{f.inbox}</span>. Playback is brought to {st.targetLufs} LUFS with a {st.ceilingDbtp} dBTP ceiling; files are never changed.{f.ffmpeg ? '' : ' Loudness needs ffmpeg: without it tracks play at their own level.'}</p>
    </GlassCard>
    <Table label="The feed" columns={cols} rows={f.tracks} rowKey={(t) => t.id} empty="Nothing yet: drop music in the inbox." stickyHeader={false} />
  </div>;
}

function Looks() {
  const [l, setL] = useState<{ monetised: boolean; looks: LookRow[] } | null>(null);
  const load = () => get<{ monetised: boolean; looks: LookRow[] }>('/api/broadcast/looks').then(setL).catch(() => {});
  useEffect(() => { void load(); }, []);
  const cols = useMemo<TableColumn<LookRow>[]>(() => [
    { key: 'name', label: 'Look', truncate: true },
    { key: 'family', label: 'Family', width: 100 },
    { key: 'licence', label: 'Licence', width: 150, render: (r) => <Badge tone={r.cls === 'original' ? 'ours' : r.cls === 'open' ? 'info' : r.cls === 'needs-ok' ? 'warn' : 'error'}>{r.licence || 'none'}</Badge> },
    { key: 'why', label: 'On screen and rights', truncate: true, render: (r) => <span title={r.credit ?? r.why}>{r.credit ? `credit: ${r.credit}` : r.why}</span> },
    { key: 'on', label: 'On air', width: 110, render: (r) => r.cls === 'none' ? <Badge tone="error">no licence</Badge> : <Checkbox label="On air" checked={r.onAir} disabled={r.nc && Boolean(l?.monetised)} title={r.nc && l?.monetised ? 'Non-commercial: never while monetised' : undefined}
      onChange={(v) => void post<{ monetised: boolean; looks: LookRow[] }>('/api/broadcast/looks', { id: r.id, onAir: v }).then(setL)} /> },
  ], [l?.monetised]);
  if (!l) return <EmptyState compact>Looking…</EmptyState>;
  const counts = l.looks.reduce<Record<string, number>>((m, r) => { m[r.cls] = (m[r.cls] ?? 0) + 1; return m; }, {});
  return <div className="bd-section">
    <GlassCard variant="panel" className="bd-card">
      <div className="bd-spread">
        <h2>{l.looks.filter((r) => r.onAir).length} of {l.looks.length} looks on air</h2>
        <Toggle label="Monetised stream" description="Non-commercial looks never play while this is on" checked={l.monetised} onChange={(v) => void post('/api/broadcast/feed/settings', { monetised: v }).then(load)} />
      </div>
      <div className="bd-row">{Object.entries(counts).map(([k, v]) => <Badge key={k}>{v} {k === 'needs-ok' ? 'need your OK before monetising' : k === 'none' ? 'without a licence' : k}</Badge>)}</div>
      <p className="bd-note">Every look with a licence we hold is in the pool. Originals carry the viviv mark; every third-party look carries its credit (title, author, licence, source) on screen while it plays, and that can't be turned off.</p>
    </GlassCard>
    <Table label="Looks" columns={cols} rows={l.looks} rowKey={(r) => r.id} stickyHeader={false} />
  </div>;
}

const SLOTS: { slot: OverlaySlot; label: string }[] = [{ slot: 'ident', label: 'Ident (lockup, live, viewers)' }, { slot: 'nowPlaying', label: 'Now playing' }, { slot: 'poll', label: 'Poll' }, { slot: 'credit', label: 'Licence credit' }];
function Overlay({ frameT, on, s }: { frameT: number; on: boolean; s: StationStatus | null }) {
  const [o, setO] = useState<OverlayLayout | null>(null);
  const [card, setCard] = useState<ScreenCard | null>(null);
  const [edit, setEdit] = useState<ThemeId>('D');
  useEffect(() => { get<FeedView>('/api/broadcast/feed').then((f) => { setO(f.settings.overlay); setEdit(f.settings.overlay.theme); }).catch(() => {}); get<ScreenState>('/api/broadcast/screen').then((x) => setCard(x.card)).catch(() => {}); }, []);
  const save = (patch: object) => post<FeedView>('/api/broadcast/feed/settings', { overlay: patch }).then((f) => setO(f.settings.overlay));
  const show = (c: ScreenCard | null) => post<ScreenState>('/api/broadcast/card', { card: c }).then((x) => setCard(x.card));
  if (!o) return <EmptyState compact>Looking…</EmptyState>;
  const base = SPECS[edit], cu = o.custom[edit] ?? {}, corners = { ...base.corners, ...cu.corners };
  const custom = (c: object | null) => void save({ custom: { [edit]: c } });
  const v = s?.viewers;
  return <div className="bd-grid">
    <GlassCard variant="panel" className="bd-card">
      <h2>Theme</h2>
      <Segmented label="On stream" value={o.theme} onChange={(t: string) => { void save({ theme: t }); setEdit(t as ThemeId); }} options={THEMES.map((t) => ({ value: t.id, label: `${t.id} · ${t.name}` }))} />
      <p className="bd-note">{THEMES.find((t) => t.id === o.theme)?.note}. Chat can vote for another with !theme (one poll every {15} min); you can switch any time with !theme in chat.</p>
      <Segmented label="Maker lockup" value={o.lockup} onChange={(l: string) => void save({ lockup: l as LockId })} options={LOCKS.map((l) => ({ value: l.id, label: l.id }))} />
      <p className="bd-note">{LOCKS.find((l) => l.id === o.lockup)?.name}. L3 is the default; L4 (marks only) suits small or busy spots. The spectrum underline is always there.</p>
      <h2>Customise {edit} · {THEMES.find((t) => t.id === edit)?.name}</h2>
      <Segmented label="Theme to edit" value={edit} onChange={(t: string) => setEdit(t as ThemeId)} options={THEMES.map((t) => ({ value: t.id, label: t.id }))} />
      <ColorPicker label="Accent" value={cu.accent ?? base.accent} onChange={(accent) => custom({ accent })} />
      {base.panel && <Slider label="Panel opacity" value={cu.opacity ?? 1} min={0.3} max={1} step={0.05} display={`${Math.round((cu.opacity ?? 1) * 100)}%`} onChange={(opacity) => custom({ opacity })} />}
      <div className="bd-row">{SLOTS.map((x) => <Select key={x.slot} label={x.label} value={corners[x.slot]} options={CORNERS} onChange={(c: Corner) => custom({ corners: { [x.slot]: c } })} />)}</div>
      <PillButton size="sm" onClick={() => custom(null)} disabled={!o.custom[edit]}>Reset {edit} to the design</PillButton>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Cards</h2>
      <Segmented label="On screen" value={card ?? 'stream'} onChange={(v: string) => void show(v === 'stream' ? null : (v as ScreenCard))}
        options={[{ value: 'stream', label: 'Stream' }, ...(Object.keys(CARDS) as ScreenCard[]).map((c) => ({ value: c, label: CARDS[c].title }))]} />
      <p className="bd-note">A card fills the frame over the visuals, with the maker lockup, ozo.viviv.io and the Twitch channel; the music keeps playing.</p>
      <h2>Overlays</h2>
      <Toggle label="Now playing (with the maker lockup)" checked={o.nowPlaying.on} onChange={(v) => void save({ nowPlaying: { on: v } })} />
      <Toggle label="Viewer count" description="Twitch, Kick and YouTube added up (real counts only; blank when a platform has no source)" checked={o.viewers.on} onChange={(v) => void save({ viewers: { on: v } })} />
      <Toggle label="viviv badge (original looks)" checked={o.badge.on} onChange={(v) => void save({ badge: { on: v } })} />
      <Toggle label="Poll box" checked={o.poll.on} onChange={(v) => void save({ poll: { on: v } })} />
      <Toggle label="Chat is steering" checked={o.steering.on} onChange={(v) => void save({ steering: { on: v } })} />
      <Toggle label="Reaction bursts" checked={o.bursts.on} onChange={(v) => void save({ bursts: { on: v } })} />
      <Badge tone="info">Licence credit: always on</Badge>
      <p className="bd-note">Everything is drawn into the video inside 96 × 54 title-safe margins. No names, paths or file names: catalog titles and viviv only.</p>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Viewers</h2>
      <div className="bd-row">
        <Stat label="On screen" value={!v || v.sim || v.total == null ? '—' : String(v.total)} />
        <Stat label="Twitch" value={!v || v.sim || v.twitch.n == null ? '—' : String(v.twitch.n)} />
        <Stat label="Kick" value={!v || v.sim || v.kick?.n == null ? '—' : String(v.kick.n)} />
        <Stat label="YouTube" value={!v || v.sim || v.youtube.n == null ? '—' : String(v.youtube.n)} />
      </div>
      {v && !v.sim && v.twitch.why && <p className="bd-note">Twitch: {v.twitch.why}</p>}
      {v && !v.sim && v.kick?.why && <p className="bd-note">Kick: {v.kick.why}</p>}
      {v && !v.sim && v.youtube.why && <p className="bd-note">YouTube: {v.youtube.why}</p>}
      {v && !v.sim && <div className="bd-meter"><span>YouTube quota today</span><Meter value={v.youtube.quota.used / v.youtube.quota.budget} label="YouTube quota" /><span>{v.youtube.quota.used} / {v.youtube.quota.budget}</span></div>}
      <p className="bd-note">Read every 60 s. Twitch works with public counts or Keychain ozo-twitch-api; Kick needs kick.channel; YouTube needs ozo-youtube-api-key + video id. Missing source → —.</p>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card"><h2>Clean feed</h2><Preview frameT={frameT} on={on} /></GlassCard>
  </div>;
}

/** Where the stream mix plays out (BlackHole 2ch for the capture), as the output page reports it; pick another here. */
function StreamOutRow({ s }: { s: StationStatus | null }) {
  const o = s?.page?.streamOut;
  if (!s?.page) return null;
  if (!o) return <p className="bd-note">Reload the output page to see where the stream's audio goes.</p>;
  return <div className="bd-row">
    {o.device ? <Badge tone={/blackhole/i.test(o.device.label) ? 'live' : 'warn'} dot>Stream audio → {o.device.label || 'an unnamed output'}</Badge> : <Badge tone="error" dot>Stream audio: no output device</Badge>}
    {o.needsPermission && <Badge tone="warn">On the output page, click Allow audio devices (once)</Badge>}
    {!o.needsPermission && !o.blackhole && <Badge tone="error">BlackHole 2ch not found: the capture gets no sound</Badge>}
    {(o.needsPermission || !o.device || !o.blackhole) && <LinkButton href="#/broadcast?devices=1" variant="pill" size="sm">Allow audio devices</LinkButton>}
    {o.devices.length > 0 && !o.needsPermission && <Select label="Stream audio to" value={o.device?.id ?? ''} onChange={(id: string) => { const d = o.devices.find((x) => x.id === id); if (d) void post('/api/broadcast/sink', d).catch(() => {}); }}
      options={[...(o.device ? [] : [{ value: '', label: 'Pick an output' }]), ...o.devices.map((d) => ({ value: d.id, label: d.label || 'Unnamed output' }))]} />}
    <span className="dim">Hear it here stays on the default output.</span>
  </div>;
}

/** The owner's terminal card from the dashboard: the same cleaning as !card in chat, a preview, and Show. */
function CardSender() {
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const parsed = useMemo(() => (text.trim() ? parseCard(text) : null), [text]);
  useEffect(() => {
    const cv = ref.current, g = cv?.getContext('2d'); if (!cv || !g) return;
    g.fillStyle = '#05060a'; g.fillRect(0, 0, cv.width, cv.height);
    const show = parsed?.ok ? parsed : { lines: CARD_PRESETS.connect.lines, big: CARD_PRESETS.connect.big };
    termCard(g, 'L3', show.lines, show.big.replace('{name}', 'NAME'), 3);
  }, [parsed]);
  const send = () => { if (!parsed?.ok) return; void post<{ last: { what: string; ok: boolean } | null }>('/api/broadcast/chat/card', { text }).then((r) => { setSaid(r.last ? r.last.what : null); if (r.last?.ok) setText(''); }).catch(() => setSaid('could not reach the station')); };
  return <section className="bd-card-send">
    <h2>Card</h2>
    <div className="bd-card-send-row">
      <div className="bd-card-send-form">
        <div className="bd-row"><TextField label="Card" value={text} onChange={setText} placeholder="connect · granted · online · welcome <name> · or line | line | BIG LINE" /><PillButton size="sm" onClick={send} disabled={!parsed?.ok}>Show</PillButton></div>
        <p className="bd-note">{parsed && !parsed.ok ? parsed.error : parsed?.name ? `Shows only if ${parsed.name} is chatting now.` : 'Up to 5 lines split by |, 40 characters each; the last line is the big one. Same as !card in chat.'}{said ? ` Last: ${said}.` : ''}</p>
      </div>
      <canvas ref={ref} className="bd-card-preview" width={1920} height={1080} aria-label="Card preview" />
    </div>
  </section>;
}

/** "Your commands": the owner cheat sheet, pinned above the tabs. !help in chat opens or closes it. Never on stream. */
function YourCommands() {
  const [c, setC] = useState<{ help: boolean; helpSeq: number; locked: boolean } | null>(null);
  useEffect(() => { const load = () => get<ChatStatus>('/api/broadcast/chat').then((x) => setC({ help: x.help, helpSeq: x.helpSeq, locked: x.locked })).catch(() => {}); void load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, []);
  const groups = ['Music', 'Visuals', 'Station'] as const;
  const row = (d: CommandDef) => <div key={d.name} className="bd-cmd"><div className="bd-cmd-key"><CopyButton text={d.example} label={usage(d)} /></div><div className="bd-cmd-text">{d.does}{d.limits ? <div className="bd-cmd-limits dim">{d.limits}</div> : null}</div></div>;
  return <GlassCard variant="panel" className="bd-section bd-commands">
    <Collapsible key={c?.helpSeq ?? 0} title="Your commands" meta={`owner only, never on stream${c?.locked ? ' · chat is locked' : ''} · !help in chat opens this`} defaultOpen={c?.help ?? false}>
      <div className="bd-cmd-groups">{groups.map((g) => <section key={g} className="bd-cmd-group"><h2>{g}</h2><div className="bd-cmd-list">{COMMANDS.filter((d) => d.who === 'owner' && d.group === g).map(row)}</div></section>)}</div>
      <p className="bd-note">Click a command to copy it. {OWNER_CHECK[0]} {OWNER_CHECK[2]}</p>
      <CardSender />
    </Collapsible>
  </GlassCard>;
}

function Chat() {
  const [c, setC] = useState<ChatStatus | null>(null);
  const [text, setText] = useState('');
  const [rate, setRate] = useState(0);
  const [chatters, setChatters] = useState(10);
  const [asOwner, setAsOwner] = useState(false);
  const [simName, setSimName] = useState('');
  useEffect(() => { const load = () => get<ChatStatus>('/api/broadcast/chat').then(setC).catch(() => {}); void load(); const t = setInterval(load, 1500); return () => clearInterval(t); }, []);
  if (!c) return <EmptyState compact>Looking…</EmptyState>;
  const st = c.settings;
  const set = (patch: object) => post<ChatStatus>('/api/broadcast/chat/settings', patch).then(setC);
  const sim = (b: object) => post<ChatStatus>('/api/broadcast/chat/sim', b).then(setC);
  const poll = c.poll;
  return <div className="bd-grid">
    <GlassCard variant="panel" className="bd-card">
      <h2>Chat control</h2>
      <Toggle label="Chat control" description="Off: chat changes nothing at all" checked={st.enabled} onChange={(v) => void set({ enabled: v })} />
      <Toggle label="Commands (!look, !vibe, !next, !vote)" checked={st.commands} onChange={(v) => void set({ commands: v })} />
      <Toggle label="Reactions (activity, emoji, mood)" checked={st.reactions} onChange={(v) => void set({ reactions: v })} />
      <Select label="Mode" value={st.mode} onChange={(v: 'auto' | 'direct' | 'poll') => void set({ mode: v })} options={[{ value: 'auto', label: 'By crowd size' }, { value: 'direct', label: 'Direct' }, { value: 'poll', label: 'Polls' }]} />
      <div className="bd-row">
        <Stepper label="Polls from (chatters)" value={st.pollUp.chatters} min={2} max={1000} onChange={(v) => void set({ pollUp: { ...st.pollUp, chatters: v } })} />
        <Stepper label="or (messages/min)" value={st.pollUp.rate} min={2} max={2000} onChange={(v) => void set({ pollUp: { ...st.pollUp, rate: v } })} />
        <Stepper label="Back below (chatters)" value={st.pollDown.chatters} min={1} max={1000} onChange={(v) => void set({ pollDown: { ...st.pollDown, chatters: v } })} />
      </div>
      <div className="bd-row"><Badge tone={c.mode === 'poll' ? 'info' : 'neutral'} dot>{c.mode}</Badge><Badge>{Math.round(c.rate)} msg/min</Badge><Badge>{c.chatters} chatters</Badge><Badge>mood: {c.mood}</Badge></div>
      <div className="bd-row">{c.sources.map((x) => <Badge key={x.name} tone={x.on ? 'live' : 'neutral'} title={x.why}>{x.name}: {x.on ? x.mode ?? 'on' : 'off'}{x.quota ? ` · quota ${x.quota.used}/${x.quota.budget}` : ''}{x.reconnects ? ` · ${x.reconnects} reconnects` : ''}</Badge>)}</div>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Polls</h2>
      {poll ? <>
        <div className="bd-row"><Badge tone="info">{poll.kind}</Badge><span className="dim">{poll.state === 'open' ? `${poll.endsIn} s left` : poll.winner ? `winner: ${poll.winner.label}` : poll.state}</span></div>
        {poll.options.map((o) => <div key={o.id} className="bd-meter"><span>{o.label}</span><Meter value={o.pct / 100} label={o.label} /><span>{Math.round(o.pct)}% · {o.votes}</span></div>)}
      </> : <p className="bd-note">No poll running.</p>}
      <div className="bd-row">{(['song', 'look', 'vibe', 'theme'] as const).map((k) => <PillButton key={k} size="sm" disabled={(k === 'theme' && c.themePollIn > 0) || (c.locked && k !== 'song')} onClick={() => void post('/api/broadcast/chat/poll', { kind: k }).catch(() => {})}>Start a {k} poll</PillButton>)}</div>
      {c.themePollIn > 0 && <p className="bd-note">The next theme poll can start in {Math.ceil(c.themePollIn / 60)} min.</p>}
      <Stepper label="Minutes between theme polls" value={st.themeCooldownMin} min={1} max={120} onChange={(v) => void set({ themeCooldownMin: v })} />
      <Table label="Poll history" columns={[{ key: 'kind', label: 'Poll', width: 70 }, { key: 'total', label: 'Votes', width: 70, numeric: true }, { key: 'winner', label: 'Winner', truncate: true, render: (r) => r.winner ?? '—' }, { key: 'applied', label: 'Applied', width: 80, render: (r) => (r.applied ? 'yes' : 'no') }]} rows={c.history.slice(-8).reverse()} rowKey={(r) => String(r.id)} empty="None yet." stickyHeader={false} />
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Test chat</h2>
      <Slider label="Crowd: messages a minute" value={rate} min={0} max={300} step={5} display={`${rate}/min`} onChange={(v) => { setRate(v); void sim({ crowd: { rate: v, chatters } }); }} />
      <Slider label="Crowd: chatters" value={chatters} min={1} max={200} step={1} display={String(chatters)} onChange={(v) => { setChatters(v); void sim({ crowd: { rate, chatters: v } }); }} />
      <div className="bd-row">{['🔥', '🌙', '💜', '✨', '🎉', '🌊'].map((e) => <PillButton key={e} size="sm" onClick={() => void sim({ emoji: e })}>{e}</PillButton>)}</div>
      <div className="bd-row"><TextField label="Type a command" value={text} onChange={setText} placeholder={asOwner ? '!genre jungle, !confetti, !theme F' : '!look aurora, !vibe calm, !vote 2'} /><PillButton size="sm" onClick={() => { void sim({ text, ...(asOwner ? { role: 'owner' } : {}), ...(simName ? { name: simName, user: simName } : {}) }); setText(''); }}>Send</PillButton></div>
      <div className="bd-row"><Toggle label="Send as the owner" description="Local test only: real chat checks the platform's owner flag" checked={asOwner} onChange={setAsOwner} /><TextField label="Test chat name" value={simName} onChange={setSimName} placeholder="for !spotlight tests" /></div>
      <p className="bd-note">Only listed commands do anything. No chat text reaches the screen except a spotlighted name and the !sing word.</p>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Owner commands {c.locked && <Badge tone="warn">locked</Badge>}</h2>
      <Table label="Owner commands" columns={[{ key: 't', label: 'When', width: 90, render: (r) => new Date(r.t).toLocaleTimeString() }, { key: 'platform', label: 'From', width: 80 }, { key: 'what', label: 'What', truncate: true, render: (r) => (r.ok ? r.what : `⚠ ${r.what}`) }]} rows={c.owner} rowKey={(r, i) => `${r.t}:${i}`} empty="None yet." stickyHeader={false} />
      <h2>Markers</h2>
      <Table label="Stream markers" columns={[{ key: 't', label: 'When', width: 110, render: (r) => new Date(r.t).toLocaleTimeString() }, { key: 'note', label: 'Note', truncate: true, render: (r) => r.note || '—' }]} rows={c.markers} rowKey={(r, i) => `${r.t}:${i}`} empty="!marker in chat drops one here." stickyHeader={false} />
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>What chat did</h2>
      <Table label="Recent chat changes" columns={[{ key: 't', label: 'When', width: 90, render: (r) => new Date(r.t).toLocaleTimeString() }, { key: 'platform', label: 'From', width: 80, render: (r) => (r as { platform?: string | null }).platform ?? 'station' }, { key: 'what', label: 'What', truncate: true }]} rows={[...c.last].reverse()} rowKey={(r, i) => `${r.t}:${i}`} empty="Nothing yet." stickyHeader={false} />
    </GlassCard>
  </div>;
}

function Credits() {
  const [c, setC] = useState<{ text: string; since: number; file: string } | null>(null);
  useEffect(() => { const load = () => get<typeof c>('/api/broadcast/credits').then(setC).catch(() => {}); void load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, []);
  if (!c) return <EmptyState compact>Looking…</EmptyState>;
  return <GlassCard variant="panel" className="bd-card">
    <div className="bd-spread"><h2>Credits for the stream description</h2><CopyButton text={c.text} label="Copy" /></div>
    <p className="bd-note">Everything that played since Go live ({new Date(c.since).toLocaleString()}); also in <span className="bd-mono">{c.file}</span>.</p>
    <CodeBlock label="credits">{c.text}</CodeBlock>
  </GlassCard>;
}

function Setup({ s }: { s: StationStatus | null }) {
  return <div className="bd-grid">
    <GlassCard variant="panel" className="bd-card">
      <h2>Stream keys (Keychain only)</h2>
      <div className="bd-row"><Badge tone={s?.keys.youtube ? 'live' : 'warn'} dot>YouTube key {s?.keys.youtube ? 'present' : 'missing'}</Badge><Badge tone={s?.keys.twitch ? 'live' : 'warn'} dot>Twitch key {s?.keys.twitch ? 'present' : 'missing'}</Badge><Badge tone={s?.keys.token ? 'live' : 'neutral'} dot>Station token {s?.keys.token ? 'present' : 'not set'}</Badge></div>
      <p className="bd-note">Add each in Terminal yourself; it asks for the value, so it never appears on screen or in a file. The station reads it at Go live, keeps it in memory only, and shows it as ****.</p>
      {s?.keys.command && <CodeBlock label="YouTube">{s.keys.command}</CodeBlock>}
      {s?.keys.twitchCommand && <CodeBlock label="Twitch">{s.keys.twitchCommand}</CodeBlock>}
      {s?.keys.tokenCommand && <CodeBlock label="Remote Stop token (optional)">{s.keys.tokenCommand}</CodeBlock>}
      <h2>Viewer counts (optional)</h2>
      <p className="bd-note">Twitch: an app client id and app access token in one item, typed as client_id:token. YouTube: an API key (the chat reader uses it too).</p>
      {s?.keys.command && <CodeBlock label="Twitch viewers">{'security add-generic-password -a "$USER" -s ozo-twitch-api -w'}</CodeBlock>}
      {s?.keys.command && <CodeBlock label="YouTube viewers and chat">{'security add-generic-password -a "$USER" -s ozo-youtube-api-key -w'}</CodeBlock>}
      {s && <p className="bd-note">Twitch ingest: <span className="bd-mono">{s.twitch.url}</span>{s.twitch.ingests.length ? `, or one of ${s.twitch.ingests.map((i) => i.name).join(', ')}` : ''}: set "twitch.url" in ~/.config/ozo/station.json.</p>}
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Run it as a station</h2>
      <CodeBlock label="Start">bun run station</CodeBlock>
      <p className="bd-note">Starts ozo in station mode and opens #/broadcast in its own browser window with background throttling off, so the stream keeps its frame rate when the window is covered. In an ordinary browser tab, keep the window visible: browsers slow hidden tabs.</p>
      <CodeBlock label="Keep it running (login item, KeepAlive)">tools/station-login-item.sh print   # then install, when you want it</CodeBlock>
      <p className="bd-note">Machine settings (remote watching, other stations, the radio) live in ~/.config/ozo/station.json, outside every repo. Remote watching is off by default; Stop from another machine needs the station token.</p>
    </GlassCard>
    <GlassCard variant="panel" className="bd-card">
      <h2>Radio (step 2)</h2>
      <p className="bd-note">With Radio on, the same audio goes to ffmpeg as HLS (AAC, 6 s segments) in data/broadcast/radio. Uploading to Cloudflare R2 is a stub that stays off (station.json radio.r2.enabled); its credentials would come from the Keychain.</p>
      <Badge tone={s?.radio.on ? 'live' : 'neutral'} dot>Radio {s?.radio.on ? 'on' : 'off'}</Badge>
    </GlassCard>
  </div>;
}

function Log({ s }: { s: StationStatus | null }) {
  const rows = useMemo(() => [...(s?.events ?? [])].reverse(), [s?.events]);
  return <Table label="Event log" columns={[
    { key: 't', label: 'When', width: 170, render: (e) => new Date(e.t).toLocaleString() },
    { key: 'kind', label: 'What', width: 100, render: (e) => <Badge tone={e.kind === 'error' ? 'error' : e.kind === 'warn' || e.kind === 'reconnect' ? 'warn' : e.kind === 'live' || e.kind === 'start' ? 'live' : 'neutral'}>{e.kind}</Badge> },
    { key: 'msg', label: 'Detail', truncate: true },
  ]} rows={rows} rowKey={(e, i) => `${e.t}:${i}`} empty="Nothing yet." stickyHeader={false} />;
}
