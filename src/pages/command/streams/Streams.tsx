// #/command/streams: every virtual stream on one page. A card per stream with its live thumbnail, pickers that apply
// at once (theme, lockup, look, genre, mood, a folof preset or drift as the picture, and which overlays show, saved per stream and passed to the page), start, stop and restart a test, health (fps, bitrate against the cap,
// audio, picture, CPU, memory, GPU), its last log lines and owner commands for that stream alone. Streams can be added,
// duplicated and removed (the list in ~/.config/ozo/virtual.json). Go live stays gated: it shows the exact frame and
// wants "live" plus the build hash typed by the owner. Dev server and station only; phone-friendly.
// Layout (design pass, 7 Dec 2026): each stream is a maia-ui Workbench, the preview as the hero with a ReadoutStrip of
// its health and the log (folded) under it, and an inspector column with tabs (Picture, Overlays, Commands) beside it.
// The page is wide (Page wide): one stream per row on a laptop, two side by side on a very wide window, and a card
// never so wide that its preview is taller than the window.
// The stream cockpit (8 Dec 2026, the owner: "so hard to use"): the live picture first, with the controls used while
// live beside it (Pops, Autopilot, the Genre blend); a sticky section bar (Alt+1..0) over it all; under them the "tune
// the sound" band (Sound, Mixer, Automation) and murum; then the long lists, folded with a one-line summary (Stations,
// Viewer commands) and Add stream. Every section is a maia-ui Collapsible that remembers open or closed, in an element
// with the id cockpit-<name>. Pop out opens the cockpit's controls alone (#/command/streams/cockpit, CockpitPage.tsx).
// The Picture tab previews picks locally and applies them only on Apply (PicturePicker.tsx).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Badge, CodeBlock, Collapsible, Combobox, ConfirmDialog, Dialog, EmptyState, GlassCard, OutputLog, PillButton, PrimaryButton, Select, ShareLink, Tabs, TextField, Toggle, Tooltip, Workbench, type Option, PanelGrid, PanelGridItem, TileLayout, type Tile } from 'maia-ui';
import { MonitorButton, PopOutButton, YouTubeControlButton } from './CockpitControls';
import { MonitorDock } from './MonitorDock';
import { useMixerPanes } from './DeviceView';
import { StreamHealth } from './StreamHealth';
import { StreamBackdrop } from './StreamBackdrop';
import { SteerSwitch } from './SteerSwitch';
import { VisualsPanel } from './VisualsPanel';
import { JamSection } from './JamPanel';
import AutopilotCard from '../autopilot/AutopilotCard';
import BlendPanel from '../blend/BlendPanel';
import { BroadcastStationPanel } from '../BroadcastDash';
import { SECTIONS } from './cockpit';
import { useJam } from './JamPanel';
import { PicturePicker } from './PicturePicker';
import { useEngineMeters, useLeadVoices, useSoundLikes, useStreamSound } from './useSound';
import { get, post, toast } from '../../../api';
import { Page } from '../../../ui/bits';
import { GENRES_ON_AIR } from '../../../../modules/broadcast/chat/owner';
import { THEMES } from '../../../../modules/broadcast/layout';
import { OVERLAY_PIECES, parseHide, toggleHide } from '../../../../modules/broadcast/overlayPick';
import type { LookRow } from '../../../../modules/broadcast/looks';
import { commandNeedsGenerate, DESTS, destInfo, fmtUptime, ingestUrlProblem, keychainCommand, lastOwnerLines, livePlatforms, logNeedsGenerate, moreOwnerPills, ownerCheatSheet, ownerTypeaheadOptions, phraseOk, QUICK, stateTone, type Dest, type Link, type Prepared, type Row, type Spec, type Streams as Data } from './model';
import './streams.css';
import StationsCard from '../stations/StationsCard';
import ViewerSheet from '../cheatsheet/ViewerSheet';
import { StreamsLoupe } from './loupe/StreamsLoupe';

const OWNER_OPTS = ownerTypeaheadOptions();
const MORE_PILLS = moreOwnerPills();
const OWNER_SHEET = ownerCheatSheet();
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fold Live out of the cockpit TileLayout so Mixer gets the room; Monitor / Pop out keep the picture (8 Dec 2026). */
const LIVE_FOLD_KEY = 'ozo.streams.cockpit:liveFolded';
type LiveFold = { folded: boolean; dismissN: number; kick: { id: 'live'; n: number } | null; subs: Set<() => void> };
const Glive = globalThis as unknown as { __ozoStreamsLive?: LiveFold };
const streamsLive = (Glive.__ozoStreamsLive ??= {
  folded: (() => { try { return localStorage.getItem(LIVE_FOLD_KEY) === '1'; } catch { return false; } })(),
  dismissN: 0,
  kick: null,
  subs: new Set(),
});
function bumpLive() { for (const f of streamsLive.subs) f(); }
function setLiveFolded(folded: boolean) {
  streamsLive.folded = folded;
  if (folded) { streamsLive.dismissN += 1; streamsLive.kick = null; }
  else streamsLive.kick = { id: 'live', n: (streamsLive.kick?.n ?? 0) + 1 };
  try { localStorage.setItem(LIVE_FOLD_KEY, folded ? '1' : '0'); } catch { /* private mode */ }
  bumpLive();
}
function clearLiveKick() {
  if (!streamsLive.kick) return;
  streamsLive.kick = null;
  bumpLive();
}
function useLiveFold() {
  return useSyncExternalStore((cb) => { streamsLive.subs.add(cb); return () => streamsLive.subs.delete(cb); }, () => streamsLive, () => streamsLive);
}
function FoldLiveToggle() {
  const live = useLiveFold();
  return (
    <Tooltip content={live.folded ? 'Bring Live back into the cockpit' : 'Fold Live away so Mixer has the room — use Monitor or Pop out for the stream picture'}>
      <PillButton pressed={!live.folded} onClick={() => setLiveFolded(!live.folded)}>{live.folded ? 'Show Live' : 'Fold Live'}</PillButton>
    </Tooltip>
  );
}
function StreamsMonitor({ rows }: { rows: Row[] }) {
  const live = useLiveFold();
  return <MonitorDock rows={rows} force={live.folded} />;
}

const AUTO = '';
const THEME_OPTS: Option<string>[] = THEMES.map((t) => ({ value: t.id, label: `${t.id} · ${t.name}` }));
const GENRE_OPTS: Option<string>[] = [{ value: AUTO, label: 'Rotation' }, ...GENRES_ON_AIR.map((g) => ({ value: g.id, label: g.name }))];
const DEST_OPTS: Option<string>[] = DESTS.map((d) => ({ value: d.value, label: d.label }));
const BADGE: Record<string, 'live' | 'ours' | 'warn' | 'error' | 'neutral'> = { live: 'live', ok: 'ours', warn: 'warn', error: 'error', neutral: 'neutral' };

export default function Streams() {
  const [d, setD] = useState<Data | null>(null);
  const [looks, setLooks] = useState<Option<string>[]>([{ value: AUTO, label: 'Rotation' }]);
  const [link, setLink] = useState<Link | null>(null);
  const [tick, setTick] = useState(0);
  // Keep the last good payload on a failed poll, and on a soft miss: when the manager is briefly unreachable the proxy
  // answers 200 with manager:false and rows:[] — replacing a live cockpit with that looked like a mid-session vanish.
  const load = useCallback(async () => {
    try {
      const next = await get<Data>('/api/streams');
      setD((prev) => {
        if (prev?.rows.some((r) => r.status) && !next.manager && next.rows.length === 0) {
          return { ...prev, manager: false, ready: next.ready ?? prev.ready, build: next.build || prev.build, dirty: next.dirty };
        }
        return next;
      });
    } catch (e) { toast((e as Error).message, 'error'); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); setTick((n) => n + 1); }, 3000); return () => clearInterval(t); }, [load]);
  useEffect(() => {
    get<{ looks: LookRow[] }>('/api/broadcast/looks').then((l) => setLooks([{ value: AUTO, label: 'Rotation' }, ...l.looks.filter((x) => x.onAir).map((x) => ({ value: x.id, label: x.name }))])).catch(() => {});
    get<Link>('/api/streams/link').then(setLink).catch(() => {});
  }, []);
  const act = async (path: string, body: unknown = {}) => { try { const r = await post<{ say?: string }>(path, body); if (r.say) toast(r.say); await load(); return true; } catch (e) { toast((e as Error).message, 'error'); return false; } };

  const running = d?.rows.filter((r) => r.status).length ?? 0;
  const snd = useStreamSound();
  const meters = useEngineMeters();
  const voices = useLeadVoices();
  const likes = useSoundLikes();
  const mixer = useMixerPanes({
    s: snd.sound,
    change: snd.change,
    meters,
    extras: { voices, connected: snd.connected, likes, load: (l) => void snd.replace(l.sound) },
  });
  const liveFold = useLiveFold();
  // Broadcast cockpit tile: one-shot reveal (same pattern as Show Live / mixer focus). n always rises so TileLayout re-applies.
  const [broadcastKick, setBroadcastKick] = useState<{ id: 'broadcast'; n: number } | null>(null);
  const broadcastKickN = useRef(0);
  // Persist Fold Live across reload: apply dismiss once when the saved state is folded.
  useEffect(() => {
    if (liveFold.folded && liveFold.dismissN === 0) setLiveFolded(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // starfield's background follows the stream on air (else the first running one): its look, its folof, its sound
  const onAir = d?.rows.find((r) => r.status?.mode === 'live') ?? d?.rows.find((r) => r.status) ?? null;
  // the stream the cockpit panes show: the one on air, else the first running, else the first
  const main = onAir ?? d?.rows[0] ?? null;
  const jam = useJam(d?.rows);
  const live = d?.rows.filter((r) => r.status?.mode === 'live' && r.status.state === 'recording') ?? [];
  const streamMeta = d
    ? `${d.rows.length} stream${d.rows.length === 1 ? '' : 's'} · ${running} running${d.gpu !== null ? ` · GPU ${d.gpu}%` : ''} · ${d.build || '—'}${d.dirty ? ` +${d.dirty}` : ''}`
    : 'Loading…';
  // Fold Live dismisses the live tile; Show Live / Broadcast / mixer focus kick a one-shot reveal.
  const dismiss = liveFold.folded ? { id: 'live', n: liveFold.dismissN } : null;
  const reveal = liveFold.kick ?? broadcastKick ?? mixer.reveal;
  useEffect(() => {
    if (!liveFold.kick) return;
    // Let TileLayout's reveal effect consume the kick before clearing (same tick is too soon).
    const t = window.setTimeout(() => clearLiveKick(), 50);
    return () => window.clearTimeout(t);
  }, [liveFold.kick?.n]);
  useEffect(() => {
    if (!broadcastKick) return;
    const t = window.setTimeout(() => setBroadcastKick(null), 50);
    return () => window.clearTimeout(t);
  }, [broadcastKick?.n]);
  const openBroadcastTile = () => setBroadcastKick({ id: 'broadcast', n: ++broadcastKickN.current });
  return (
    <Page wide head={false} title="Streams">
      {/* The Streams loupe (⌘K on this page): it jumps to the sections by their ids, cockpit-<name> (cockpit.ts). */}
      <StreamsLoupe />
      {onAir && <StreamBackdrop look={onAir.status?.look ?? onAir.spec.look ?? null} folof={onAir.spec.folof ?? null} meters={meters} />}
      {d && <StreamsMonitor rows={d.rows} />}
      {d && !d.manager && <GlassCard variant="panel" className="st-banner"><p>The stream manager isn't running. It holds the browsers and encoders, so streams keep going when the dev server restarts.</p><PrimaryButton onClick={() => void act('/api/streams/manager')}>Start the manager</PrimaryButton></GlassCard>}
      {d?.ready && <GlassCard variant="panel" className="st-banner"><p>{d.ready}</p></GlassCard>}
      {d && d.problems.length > 0 && <GlassCard variant="panel" className="st-banner"><p>Config: {d.problems.join(' · ')}</p></GlassCard>}
      {/* Sticky sub-header: autopilot + Fold Live / Monitor / Pop out + mixer rail tools. */}
      <div className="st-apilot">
        <AutopilotCard
          bar
          onAir={live.length > 0}
          meta={streamMeta}
          actions={<><FoldLiveToggle /><MonitorButton /><PopOutButton /><YouTubeControlButton />{mixer.tools}<PillButton size="sm" onClick={openBroadcastTile}>Broadcast</PillButton></>}
        />
      </div>
      {/* One TileLayout for the whole cockpit (Live + Visuals + Mixer): Split right / Split down / drag-dock H or V. */}
      <div className="st-cockpit" data-on-air={live.length > 0 || undefined}>
        {d?.manager && d.rows.length === 0 && <EmptyState title="No streams yet">Add one: it renders headless and records to a local file until you take it live.</EmptyState>}
        {main && <TileLayout label="Streams cockpit" storageKey="ozo.streams.cockpit.tiles:v2" initial={COCKPIT_TILES} stackBelow={760} reveal={reveal} dismiss={dismiss} pickMode="free" panes={{
          live: { title: 'Live', tools: <span className="dim st-pane-on">{main.spec.id}</span>, render: () => <StreamCard r={main} tick={tick} looks={looks} act={act} build={d!.build} dirty={d!.dirty} gpu={d!.gpu} part="live" /> },
          queue: { title: 'Queued', render: () => <StreamCard r={main} tick={tick} looks={looks} act={act} build={d!.build} dirty={d!.dirty} gpu={d!.gpu} part="queue" /> },
          controls: { title: 'Visual controls', render: () => (
            <div className="st-vcontrols">
              <SteerSwitch sound={snd.sound} replace={snd.replace} />
              <StreamCard r={main} tick={tick} looks={looks} act={act} build={d!.build} dirty={d!.dirty} gpu={d!.gpu} part="controls" />
              <VisualsPanel streamId={main.spec.id} currentLook={main.status?.look ?? main.spec.look ?? null} />
            </div>
          ) },
          blend: { title: 'Genre blend', render: () => <BlendPanel flat /> },
          broadcast: {
            title: 'Broadcast',
            tools: <PillButton size="sm" onClick={() => { location.hash = '#/command/broadcast'; }}>Full page</PillButton>,
            render: () => <BroadcastStationPanel flat />,
          },
          jam: { title: 'Jam', render: () => <JamSection sender={jam} running={running} /> },
          stations: { title: 'Stations', render: () => <StationsCard section onAir={live.length > 0} /> },
          viewer: { title: 'Viewer commands', render: () => <ViewerSheet section /> },
          streams: { title: 'Streams', render: () => (
            <div className="st-foot">
              {d!.rows.filter((r) => r.spec.id !== main.spec.id).map((r) => <StreamCard key={r.spec.id} r={r} tick={tick} looks={looks} act={act} build={d!.build} dirty={d!.dirty} gpu={d!.gpu} />)}
              {d!.manager && <AddStream act={act} />}
              <PhoneLink link={link} />
            </div>
          ) },
          ...mixer.panes,
        }} />}
        {mixer.menu}
      </div>
    </Page>
  );
}

/** The starting layout (8 Dec 2026, the owner: "make the smaller stream preview off to the left with all visuals under
 *  that column then all of the audio controls on the right"): a 4-column left column with the stream (its picture,
 *  then its Picture / Overlays / Commands); the visual, station and jam controls in two columns beside it (every sound
 *  control is in the mixer console at the foot of the page). Panels with a start column stack in their own column. */
const GRID_DEFAULTS: Record<string, { cols: number; col?: number }> = {
  // the audio controls moved to the mixer console below; the stream on the left, the visual controls in two columns
  stream: { cols: 4, col: 1 }, 'add-stream': { cols: 4, col: 1 },
  visuals: { cols: 4, col: 5 }, autopilot: { cols: 4, col: 5 }, stations: { cols: 4, col: 5 },
  jam: { cols: 4, col: 9 }, pops: { cols: 4, col: 9 }, 'genre-blend': { cols: 4, col: 9 }, 'viewer-commands': { cols: 4, col: 9 },
};
/** Built-in layouts in the Arrange bar: the starting one, and the big picture across the top. */
const BIG = (cols: number) => ({ cols, rows: null, col: null });
const GRID_LAYOUTS = {
  'Controls first': { order: [], sizes: {} },
  'Big picture': {
    order: SECTIONS.map((x) => x.id),
    sizes: {
      stream: BIG(12), pops: BIG(4), jam: BIG(4), visuals: BIG(4), autopilot: BIG(4), 'genre-blend': BIG(4), sound: BIG(3), mixer: BIG(6), automation: BIG(3),
      eq: BIG(12), murum: BIG(6), stations: BIG(6), 'viewer-commands': BIG(6), 'add-stream': BIG(6),
    },
  },
};

/** Whole cockpit starting tree: Live | Pops on top, Broadcast station band, Mixer Strips / EQ / Roles below.
 *  Split right / Split down / drag-dock to rearrange. Fold Live closes the live tile; Broadcast rail button reveals it. */
const COCKPIT_TILES: Tile = {
  kind: 'split', dir: 'column', ratio: 0.34,
  a: {
    kind: 'split', dir: 'row', ratio: 0.55,
    a: { kind: 'pane', id: 'live' },
    b: { kind: 'pane', id: 'pops' },
  },
  b: {
    kind: 'split', dir: 'column', ratio: 0.42,
    a: { kind: 'pane', id: 'broadcast' },
    b: {
      kind: 'split', dir: 'column', ratio: 0.5,
      a: { kind: 'pane', id: 'strips' },
      b: {
        kind: 'split', dir: 'row', ratio: 0.48,
        a: { kind: 'pane', id: 'roles' },
        b: { kind: 'pane', id: 'eq' },
      },
    },
  },
};

type Pane = 'picture' | 'overlays' | 'commands';

/** `part`: 'live' (its picture, health and buttons), 'queue' (the Picture preview and Apply), 'controls' (the Picture,
 *  Overlays and Commands tabs, pickers only), or 'all' (the card as it was, one panel). */
function StreamCard({ r, tick, looks, act, build, dirty, gpu, part = 'all' }: { r: Row; tick: number; looks: Option<string>[]; act: (p: string, b?: unknown) => Promise<boolean>; build: string; dirty: number; gpu: number | null; part?: 'all' | 'live' | 'queue' | 'controls' }) {
  const { spec: s, status: st } = r, id = s.id, base = `/api/streams/${id}`;
  const [cmd, setCmd] = useState('');
  const [remove, setRemove] = useState(false);
  const [live, setLive] = useState(false);
  const [pane, setPane] = useState<Pane>('picture');
  const [tuned, setTuned] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => void act(`${base}/set`, { [k]: v || null });
  const hidden = parseHide(s.hide ?? null);
  const shown = pane === 'commands' && !st ? 'picture' : pane;
  useEffect(() => {
    if (shown !== 'commands') return;
    const load = () => get<{ tuned: { id: string } | null }>('/api/broadcast/autopilot').then((a) => setTuned(a.tuned?.id ?? null)).catch(() => {});
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [shown]);
  /** Send an owner line to this stream. Music lines that need Generate leave a tuned ozo fm station first, wait for
   *  the page to crossfade onto Generate, then fire (and retry once if the log still says Generate was missing). */
  const fire = async (text: string) => {
    const t = text.trim(); if (!t.startsWith('!') || busy) return false;
    setBusy(true);
    try {
      if (commandNeedsGenerate(t)) {
        let station = tuned;
        try {
          const a = await get<{ tuned: { id: string } | null }>('/api/broadcast/autopilot');
          station = a.tuned?.id ?? null; setTuned(station);
        } catch { /* keep last */ }
        if (station) {
          await post('/api/broadcast/station', { id: null });
          setTuned(null);
          toast(`Leaving ${station} so ${t.split(/\s/)[0]} reaches Generate…`);
          await wait(4200);
        }
      }
      let ok = await act(`${base}/owner`, { text: t });
      if (ok && commandNeedsGenerate(t)) {
        await wait(600);
        try {
          const fresh = await get<Data>('/api/streams');
          const log = fresh.rows.find((x) => x.spec.id === id)?.log ?? [];
          if (logNeedsGenerate(log, t)) {
            toast('Generate was still coming up — sending again…');
            await wait(3500);
            ok = await act(`${base}/owner`, { text: t });
          }
        } catch { /* the first send already went */ }
      }
      return ok;
    } finally { setBusy(false); }
  };
  const stage = (
    <div className="st-thumb">
      {st?.thumbAt ? <img src={`${base}/thumb?t=${tick}`} alt={`${id}: the stream's picture a moment ago`} width={1280} height={720} /> : <div className="st-thumb-empty">{st ? 'waiting for the first frame…' : 'not running · Start test to see its picture'}</div>}
    </div>
  );
  const below = <>
    {st && <StreamHealth r={r} gpu={gpu} />}
    {st?.error && <p className="st-error">{st.error}</p>}
    {st && <p className="dim st-target" title={st.target}>{st.target}</p>}
    <Collapsible title="Log" meta={r.log.length ? r.log[r.log.length - 1] : 'nothing yet'} defaultOpen={st?.state === 'error'}>
      <OutputLog label={`${id} log`} lines={r.log} status={st ? (st.state === 'error' ? 'failed' : 'running') : 'idle'} statusText={st ? st.state : 'stopped'} maxHeight={220} empty="Nothing yet." />
    </Collapsible>
  </>;
  const inspector = <>
    <Tabs label={`${id} settings`} id={`st-${id}`} value={shown} onChange={setPane} wide tabs={[
      { value: 'picture', label: 'Picture' },
      { value: 'overlays', label: 'Overlays', meta: `${OVERLAY_PIECES.length - hidden.length}/${OVERLAY_PIECES.length}` },
      { value: 'commands', label: 'Commands', disabled: !st },
    ]} />
    {shown === 'picture' && <div className="st-pane" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-picture`}>
      <PicturePicker id={id} part={part === 'controls' ? 'pickers' : 'all'} running={Boolean(st)} looks={looks.some((o) => o.value === (s.look ?? AUTO)) ? looks : [...looks, { value: s.look!, label: `${s.look} (off air)` }]} genres={GENRE_OPTS}
        s={{ theme: s.theme, lockup: s.lockup, look: s.look ?? null, genre: s.genre ?? null, mood: s.mood ?? null, folof: s.folof ?? null }}
        apply={(picks) => act(`${base}/set`, Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v || null])))} />
      <DriftField drift={s.drift ?? ''} onApply={(d) => set('drift', d)} />
    </div>}
    {shown === 'overlays' && <div className="st-pane" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-overlays`}>
      <OverlayPicks id={id} hide={s.hide ?? null} running={Boolean(st)} onChange={(h) => set('hide', h ?? '')} />
    </div>}
    {shown === 'commands' && st && <div className="st-pane st-owner" role="tabpanel" id={`st-${id}-panel`} aria-labelledby={`st-${id}-tab-commands`}>
      <div className="st-quick">{QUICK.map((q) => <PillButton key={q} size="sm" disabled={busy} title={commandNeedsGenerate(q) ? 'Needs Generate (leaves a tuned station first)' : undefined} onClick={() => void fire(q)}>{q}</PillButton>)}</div>
      {more && <div className="st-quick st-more">{MORE_PILLS.map((q) => <PillButton key={q} size="sm" disabled={busy} title={commandNeedsGenerate(q) ? 'Needs Generate (leaves a tuned station first)' : undefined} onClick={() => void fire(q)}>{q}</PillButton>)}</div>}
      <div className="st-quick"><PillButton size="sm" onClick={() => setMore((v) => !v)}>{more ? 'Fewer buttons' : `More buttons (${MORE_PILLS.length})`}</PillButton></div>
      <form className="st-cmd" onSubmit={(e) => { e.preventDefault(); if (cmd.trim()) void fire(cmd).then((ok) => ok && setCmd('')); }}>
        <Combobox label="Owner command for this stream" value={cmd} onChange={setCmd} freeText options={OWNER_OPTS} placeholder="Type !… · arrows · Return to pick · Send" emptyText="No owner command matches" limit={40} />
        <PillButton type="submit" disabled={busy || !cmd.trim()}>Send</PillButton>
      </form>
      <p className="dim st-note">The same commands chat's owner has, sent to {id} alone.{tuned ? <> On air now: station <b>{tuned}</b> — music pills leave it so Generate can hear them.</> : <> On air now: own mix (Generate).</>}</p>
      {lastOwnerLines(r.log).length > 0 && <p className="st-owner-result" aria-live="polite">{lastOwnerLines(r.log).map((l) => l.replace(/^\d{2}:\d{2}:\d{2}\s*/, '')).join(' · ')}</p>}
      <Collapsible title="Owner cheat sheet" meta={`${OWNER_SHEET.reduce((n, g) => n + g.rows.length, 0)} commands · from the chat catalog`} defaultOpen={false}>
        <div className="st-sheet">
          {OWNER_SHEET.map((g) => (
            <section key={g.group} className="st-sheet-group">
              <h3>{g.group}</h3>
              <ul>{g.rows.map((row) => (
                <li key={row.usage}>
                  <button type="button" className="st-sheet-cmd" disabled={busy} title={row.does} onClick={() => { setCmd(row.example); void fire(row.example); }}>
                    <code>{row.usage}</code>
                    <span>{row.does}</span>
                  </button>
                </li>
              ))}</ul>
            </section>
          ))}
        </div>
        <p className="dim st-note">Typeahead: start with <code>!</code>, filter with letters, arrows + Return to fill, Send to fire. Click a row to send its example.</p>
      </Collapsible>
    </div>}
  </>;
  const pickerProps = { id, running: Boolean(st), looks: looks.some((o) => o.value === (s.look ?? AUTO)) ? looks : [...looks, { value: s.look!, label: `${s.look} (off air)` }], genres: GENRE_OPTS,
    s: { theme: s.theme, lockup: s.lockup, look: s.look ?? null, genre: s.genre ?? null, mood: s.mood ?? null, folof: s.folof ?? null },
    apply: (picks: Record<string, string>) => act(`${base}/set`, Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v || null]))) };
  if (part === 'queue') return <div className="st-queue"><PicturePicker {...pickerProps} part="preview" /></div>;
  if (part === 'controls') return <div className="st-controls">{inspector}</div>;
  // Live pane: same flat language as Queued (no nested GlassCard inside the tile). Full card only for standalone lists.
  if (part === 'live') {
    return (
      <div className="st-live" data-part="live">
        <div className="st-head">
          <div className="st-title">
            <h2>{id}</h2>
            <Badge tone={st ? BADGE[stateTone(st)] : 'neutral'} dot>{st ? `${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}` : 'stopped'}</Badge>
            <span className="dim" title={s.url ?? undefined}>→ {livePlatforms(s).join(' + ') || s.dest}{st?.uptime !== undefined ? ` · up ${fmtUptime(st.uptime)}` : ''}</span>
          </div>
          <div className="st-actions">
            {!st ? <PrimaryButton onClick={() => void act(`${base}/start`)}>Start test</PrimaryButton> : <PillButton onClick={() => void act(`${base}/stop`)} danger>Stop</PillButton>}
            {st && <PillButton onClick={() => void act(`${base}/restart`)}>Restart</PillButton>}
            <PillButton onClick={() => void act(`${base}/duplicate`)}>Duplicate</PillButton>
            <PillButton onClick={() => setRemove(true)} disabled={Boolean(st)} title={st ? 'Stop it first' : undefined}>Remove</PillButton>
            {s.dest !== 'file' && st?.mode !== 'live' && <PillButton onClick={() => setLive(true)} disabled={!st?.thumbAt} title={!st?.thumbAt ? 'Start a test first: Go live shows its frame' : undefined}>Go live…</PillButton>}
          </div>
        </div>
        {s.dest !== 'file' && <PlatformDests id={id} spec={s} live={st?.mode === 'live'} />}
        <CaptureSourceToggle id={id} capture={s.capture ?? null} set={(v) => void act(`${base}/set`, { capture: v })} />
        {stage}
        {below}
        <ConfirmDialog open={remove} title={`Remove ${id}?`} body="It comes out of the stream list (~/.config/ozo/virtual.json). Its recordings stay." confirmLabel="Remove" danger onCancel={() => setRemove(false)} onConfirm={() => { setRemove(false); void fetch(base, { method: 'DELETE' }).then(async (x) => { const j = await x.json().catch(() => ({})); toast(j.say ?? j.error ?? 'done', x.ok ? 'ok' : 'error'); }); }} />
        {live && <GoLive id={id} spec={s} base={base} build={build} dirty={dirty} onClose={() => setLive(false)} act={act} />}
      </div>
    );
  }
  return (
    <GlassCard variant="panel" className="st-card" data-part={part}>
      <div className="st-head">
        <div className="st-title">
          <h2>{id}</h2>
          <Badge tone={st ? BADGE[stateTone(st)] : 'neutral'} dot>{st ? `${st.mode === 'live' ? 'LIVE · ' : 'test · '}${st.state}` : 'stopped'}</Badge>
          <span className="dim" title={s.url ?? undefined}>→ {livePlatforms(s).join(' + ') || s.dest}{st?.uptime !== undefined ? ` · up ${fmtUptime(st.uptime)}` : ''}</span>
        </div>
        <div className="st-actions">
          {!st ? <PrimaryButton onClick={() => void act(`${base}/start`)}>Start test</PrimaryButton> : <PillButton onClick={() => void act(`${base}/stop`)} danger>Stop</PillButton>}
          {st && <PillButton onClick={() => void act(`${base}/restart`)}>Restart</PillButton>}
          <PillButton onClick={() => void act(`${base}/duplicate`)}>Duplicate</PillButton>
          <PillButton onClick={() => setRemove(true)} disabled={Boolean(st)} title={st ? 'Stop it first' : undefined}>Remove</PillButton>
          {s.dest !== 'file' && st?.mode !== 'live' && <PillButton onClick={() => setLive(true)} disabled={!st?.thumbAt} title={!st?.thumbAt ? 'Start a test first: Go live shows its frame' : undefined}>Go live…</PillButton>}
        </div>
      </div>
      {s.dest !== 'file' && <PlatformDests id={id} spec={s} live={st?.mode === 'live'} />}
      <CaptureSourceToggle id={id} capture={s.capture ?? null} set={(v) => void act(`${base}/set`, { capture: v })} />
      <Workbench label={id} stage={stage} below={below} inspector={inspector} inspectorWidth={340} />
      <ConfirmDialog open={remove} title={`Remove ${id}?`} body="It comes out of the stream list (~/.config/ozo/virtual.json). Its recordings stay." confirmLabel="Remove" danger onCancel={() => setRemove(false)} onConfirm={() => { setRemove(false); void fetch(base, { method: 'DELETE' }).then(async (x) => { const j = await x.json().catch(() => ({})); toast(j.say ?? j.error ?? 'done', x.ok ? 'ok' : 'error'); }); }} />
      {live && <GoLive id={id} spec={s} base={base} build={build} dirty={dirty} onClose={() => setLive(false)} act={act} />}
    </GlassCard>
  );
}

/** Which overlays this stream shows: one switch per piece, saved per stream (~/.config/ozo/virtual.json) and passed
 *  to the stream's page (?hide=), live while it runs. The maker credit and a look's credit always show. */
/** folof's drift for this stream in one line (the overlay's terms): the looks it moves between, then its timing. Applied
 *  on Apply, live, with a meld; empty turns it off. A drift alone starts folof on its first look. */
function DriftField({ drift, onApply }: { drift: string; onApply: (d: string) => void }) {
  const [text, setText] = useState(drift);
  useEffect(() => setText(drift), [drift]);
  return <form className="st-cmd" onSubmit={(e) => { e.preventDefault(); if (text.trim() !== drift) onApply(text.trim()); }}>
    <TextField label="folof drift" value={text} onChange={setText} placeholder="voxel-shell:3,voxel-ecto-bloom:2,prism-drift:1 hold=90 meld=4 wander=0.5" />
    <PillButton type="submit" disabled={text.trim() === drift}>Apply</PillButton>
  </form>;
}

function OverlayPicks({ id, hide, running, onChange }: { id: string; hide: string | null; running: boolean; onChange: (hide: string | null) => void }) {
  const hidden = parseHide(hide);
  return (
    <fieldset className="st-overlays">
      <legend>Overlays <span className="dim">{hidden.length ? `${OVERLAY_PIECES.length - hidden.length} of ${OVERLAY_PIECES.length} on` : 'all on'}{running ? ' · applies now' : ' · used at the next start'}</span></legend>
      <div className="st-overlay-grid">
        {OVERLAY_PIECES.map((p) => (
          <Toggle key={p.id} label={p.name} description={p.note} checked={!hidden.includes(p.id)} onChange={(on) => onChange(toggleHide(hide, p.id, on))} />
        ))}
      </div>
      <p className="dim st-overlay-note">The station ident, the maker credit (lockup) and a third-party look's credit always show. Theme and lockup are under Picture. {id}'s picks are saved with the stream.</p>
    </fieldset>
  );
}

const LIVE_PLAT_OPTS: { value: Exclude<Dest, 'file'>; label: string }[] = [
  { value: 'twitch', label: 'Twitch' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'kick', label: 'Kick' },
];

/** Starfield dashboard as a fixed right-rail canvas region (not full-screen OS capture). Applies live via set. */
function CaptureSourceToggle({ id, capture, set }: { id: string; capture: string | null; set: (v: string | null) => void }) {
  const on = capture === 'starfield-dashboard';
  return (
    <div className="st-plats" role="group" aria-label={`Capture source for ${id}`}>
      <span className="dim st-plats-label">Capture</span>
      <Toggle
        label="Starfield dashboard (region)"
        description="Draws a right-rail panel into the stream canvas only — platforms + viewers, no keys. Not full-display capture."
        checked={on}
        onChange={(v) => set(v ? 'starfield-dashboard' : null)}
      />
    </div>
  );
}

/** Toggle which platforms this stream tees to on Go live. Saved to virtual.json; applies next Go live. */
function PlatformDests({ id, spec, live }: { id: string; spec: Spec; live?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(() => livePlatforms(spec));
  useEffect(() => setOn(livePlatforms(spec)), [spec]);
  const toggle = async (plat: Exclude<Dest, 'file'>) => {
    const next = on.includes(plat) ? on.filter((p) => p !== plat) : [...on, plat];
    if (!next.length) { toast('Keep at least one platform', 'error'); return; }
    setBusy(true);
    setOn(next);
    try {
      const r = await post<{ say?: string }>(`/api/streams/${id}/destinations`, { platforms: next });
      toast(r.say ?? `${id} → ${next.join(' + ')}`);
    } catch (e) {
      setOn(livePlatforms(spec));
      toast(e instanceof Error ? e.message : 'Could not save platforms', 'error');
    } finally { setBusy(false); }
  };
  return (
    <div className="st-plats" role="group" aria-label={`Go live platforms for ${id}`}>
      <span className="dim st-plats-label">Go live to</span>
      {LIVE_PLAT_OPTS.map((p) => (
        <PillButton key={p.value} size="sm" pressed={on.includes(p.value)} disabled={busy} onClick={() => void toggle(p.value)}
          title={on.includes(p.value) ? `On — click to leave ${p.label} off for the next Go live` : `Off — click to include ${p.label} on the next Go live`}>
          {p.label}
        </PillButton>
      ))}
      {live && <span className="dim st-plats-note">Saved for next Go live (Stop first to leave the current encode)</span>}
    </div>
  );
}

/** Go live: the exact frame the challenge is tied to, the build that would go out, and a box where the owner types the
 *  phrase himself. Nothing is sent until the manager checks the answer. */
function GoLive({ id, spec, base, build, dirty, onClose, act }: { id: string; spec: Spec; base: string; build: string; dirty: number; onClose: () => void; act: (p: string, b?: unknown) => Promise<boolean> }) {
  const [c, setC] = useState<Prepared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [plats, setPlats] = useState(() => livePlatforms(spec));
  const prepare = useCallback(() => { setC(null); setErr(null); setTyped(''); post<Prepared>(`${base}/live/prepare`).then(setC).catch((e) => setErr((e as Error).message)); }, [base]);
  useEffect(prepare, [prepare]);
  const ok = c !== null && phraseOk(typed, c.phrase) && plats.length > 0;
  const go = async () => {
    try {
      await post(`/api/streams/${id}/destinations`, { platforms: plats });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save platforms'); return;
    }
    const done = await act(`${base}/live`, { nonce: c!.nonce, typed, frameAt: c!.frameAt });
    if (done) onClose();
  };
  return (
    <Dialog open title={`Go live: ${id} → ${plats.join(' + ') || '…'}`} onClose={onClose} closeButton width={640}
      actions={<><PillButton onClick={onClose}>Cancel</PillButton><PillButton onClick={prepare}>New frame</PillButton><PrimaryButton danger disabled={!ok} onClick={() => void go()}>Go live</PrimaryButton></>}>
      {err && <p className="st-error">{err}</p>}
      <div className="st-plats" role="group" aria-label="Platforms for this Go live">
        <span className="dim st-plats-label">Platforms</span>
        {LIVE_PLAT_OPTS.map((p) => (
          <PillButton key={p.value} size="sm" pressed={plats.includes(p.value)}
            onClick={() => setPlats((cur) => cur.includes(p.value) ? cur.filter((x) => x !== p.value) : [...cur, p.value])}>
            {p.label}
          </PillButton>
        ))}
      </div>
      {c && <div className="st-live">
        <img src={`data:image/jpeg;base64,${c.frame}`} alt={`The frame that goes out first: ${id} at ${new Date(c.frameAt).toLocaleTimeString()}`} width={480} height={270} />
        <p>This is what {plats.join(' + ') || 'the platforms'} get, from build <b>{c.build}</b>{dirty || c.build !== build ? <span className="st-warn"> (the checkout has uncommitted changes: what runs is the working copy)</span> : null}. Frame from {new Date(c.frameAt).toLocaleTimeString()}; the answer holds for two minutes.</p>
        <TextField label={`Type: ${c.phrase}`} value={typed} onChange={setTyped} placeholder={c.phrase} />
      </div>}
    </Dialog>
  );
}

function AddStream({ act }: { act: (p: string, b?: unknown) => Promise<boolean> }) {
  const [id, setId] = useState(''), [dest, setDest] = useState('file'), [theme, setTheme] = useState('D'), [url, setUrl] = useState('');
  const info = destInfo(dest), urlProblem = info.needsUrl ? ingestUrlProblem(url) : null;
  const ok = /^[a-z0-9-]{1,24}$/.test(id.trim()) && !urlProblem;
  return (
    <GlassCard variant="panel" className="st-add">
      <h2>Add a stream</h2>
      <form className="st-add-row" onSubmit={(e) => { e.preventDefault(); if (!ok) return; void act('/api/streams', { id: id.trim(), dest, theme, lockup: 'L3', ...(info.needsUrl ? { url: url.trim() } : {}) }).then((done) => { if (done) { setId(''); setUrl(''); } }); }}>
        <TextField label="Id (a-z, 0-9, -)" value={id} onChange={(v) => setId(v.toLowerCase())} placeholder="ozo-night" />
        <Select label="Goes to" layout="stack" value={dest} options={DEST_OPTS} onChange={setDest} />
        <Select label="Theme" layout="stack" value={theme} options={THEME_OPTS} onChange={setTheme} />
        <PrimaryButton type="submit" disabled={!ok}>Add</PrimaryButton>
      </form>
      {info.needsUrl && <div className="st-add-url">
        <TextField label={`${info.label} Stream URL (no key)`} value={url} onChange={setUrl} placeholder="rtmps://<your kick ingest>/app" />
        <p className={url && urlProblem ? 'st-error' : 'dim'}>{url && urlProblem ? urlProblem : `${info.label} gives each account its own ingest server: copy the Stream URL from its dashboard. The Stream Key goes only in the Keychain.`}</p>
      </div>}
      {info.key && <CodeBlock label={`${info.label} stream key (Keychain: ${info.key})`}>{keychainCommand(info.key)}</CodeBlock>}
      <p className="dim">Twitch, YouTube and Kick read their key from the Keychain only when the stream goes live; a test always records to a local file.</p>
    </GlassCard>
  );
}

function PhoneLink({ link }: { link: Link | null }) {
  if (!link) return null;
  return (
    <GlassCard variant="panel" className="st-add">
      <h2>On your phone</h2>
      {link.url && link.tailnet ? <ShareLink url={link.url} label="Streams page (tailnet)" compact /> : <p className="dim">{link.url ? `Tailnet link: ${link.url} — ` : ''}{link.why ?? 'not available'}</p>}
    </GlassCard>
  );
}
