// ozo fm: the public demo page, dressed as the ozo station's stream. Endless generative music from ozo's own engines
// (pipip on top, wubuw bass, tumut drums, humuh/wawaw/tabat pads, sasas beds), Holo looks full screen, the station's
// overlays on top, and one player bar with one drawer (Listen, Stations, Keep, Settings) to steer the music (the genre matrix) and try every overlay theme, lockup, look
// and terminal card, the atmosphere, playlists (?playlist=<id>) and loved looks. Clearly a demo: "ON AIR · DEMO", no
// viewers, no chat. Static: no server, no fetch (the dev server alone adds taste rows on keep and love).
import '../legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import 'maia-ui/styles.css';
import './fm.css';
import { StrictMode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AudioStatsCollector, AudioStatsReadout, Collapsible, IconButton, LinkButton, MiniTransport, OnAirDot, Progress, ComfortControls, Dropzone, LevelMeter, OfflineBadge, PillButton, PlayIcon, RestoreIcon, Segmented, Select, TextField, Toggle, installUploadCounter, sidePanel } from 'maia-ui';
import { LiveMark } from '../../src/brand/LiveMark';
import { CaptureBar } from '../capture/CaptureBar';
import { useCapture } from '../capture/useCapture';
import { FmRadio, type FmState } from './engine';
import { capsWords, detect, pickTier } from './tier';
import { GenreMap } from './GenreMap';
import { forgetMoment, lastSaveOk, loadMoments, saveMoment, type Moment } from './moments';
import { ATMOS_LABELS, type AtmosLevel } from './colour';
import { DEV_PLAYLISTS, PlaylistPlayer, allPlaylists, exportPlaylist, forgetPlaylist, importPlaylist, myPlaylists, playlistFrom, savePlaylist, type LookPin, type Playlist } from './playlists';
import { lookIntoPlaylist, loveLook, lovedLooks, tasteRow, unloveLook, type LovedLook } from './loves';
import { FactoryLine } from './FactoryLine';
import { StationDriver, loopWords, nowLine, positionAt, routeOf, stationById, stationSchedule, type Position } from './stations';
import { StationList } from './StationList';
import { InstrumentPanel } from './InstrumentPanel';
import { applyPools, loadPools } from './leadPoolsStore';
import { AtmosControl, Drawer, KeepTile, KekekFloat, KekekUnder, PlayerBar, StationSelect, SteerPad, TonePad, VolumeControl, useKekekFloat } from './Player';
import { CONTROLS_STYLES, KEKEK_DOCKS, loadPrefs, savePrefs, type ControlsStyle, type DrawerTab, type FmLayoutPrefs, type KekekDock } from './layout';
import { GLYPH_STYLES, saveGlyphStyle, savedGlyphStyle, type GlyphStyle } from 'maia-ui';
import { GLYPH_KEY } from './glyphs';
import { LivePage } from './LivePage';
import { StationsHome } from './StationsHome';
import { jamHost, nowKey } from '../kekek/nowKey';
import { CARD_IDS, FmStage, LOCKS, LOOKS, THEMES, type CardId, type LockId, type StageView, type ThemeId } from './stage';
import { streamMode, type StreamOpts } from './streamMode';

// "Nothing uploaded" in the performance overlay counts from here: every request with a body (it only counts).
installUploadCounter();
// The page started: public/boot.js's watchdog stands down. Then the tier (tier.ts): full, lite, or the friendly page.
(window as unknown as { __fmBooted?: boolean }).__fmBooted = true;
const CAPS = detect();
const TIER = pickTier(CAPS, new URLSearchParams(location.search).get('tier'));
/** Which page: the stations home (/), the free-wander player (/wander), a synced station (/s/<id>: the shared clock steers) or a broadcast one (/live/<id>). */
const ROUTE = routeOf(location.pathname, location.search);
/** Stream mode (streamMode.ts): ?stream=1 on this machine's dev server only. The visual and its overlays, nothing to
 *  touch. The public build leaves it out entirely (__OZO_DEV__ is false there), so no visitor can ever land in it. */
const STREAM = __OZO_DEV__ ? streamMode(location.search, location.hostname) : null;
const STATION = ROUTE.kind === 'synced' ? stationById(ROUTE.id) : undefined;
const SCHED = STATION ? stationSchedule(STATION.id) : null;
applyPools(loadPools()); // the lead voice pools tuned on this machine (LeadStudio), before the first phrase is written
const radio = new FmRadio(SCHED?.seed);
radio.setLite(TIER.tier === 'lite');
/** Lite now (picked at start, or stepped down while playing by the strain watch). */
let liteWhy: string | null = TIER.tier === 'lite' ? TIER.why.join(', ') : null;
// The console handle: read-outs everywhere; on the dev server also the AudioContext and master, so a session can record.
(window as unknown as { ozoFm: unknown }).ozoFm = {
  stats: () => radio.stats(), state: () => radio.state(), bands: () => radio.bands(), keep: () => radio.keep(), load: (m: Moment, hold = true) => radio.load(m, hold),
  atmos: (l: AtmosLevel) => radio.setAtmos(l),
  tier: () => ({ tier: radio.isLite ? 'lite' : TIER.tier, picture: liteWhy && !radio.isLite ? 'still' : undefined, why: liteWhy, caps: CAPS }),
  ...(__OZO_DEV__ ? { audio: () => radio.audio(), vox: () => radio.vovovReport } : {}),
};

/** Remote control: ?playlist=<id> (the command centre's Open in fm) or ?moment=<id>; either starts on the Play press. */
const QUERY = new URLSearchParams(location.search);
const saveFile = (name: string, text: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/** The offline service worker's own list of files (sw-assets.json, written by the build): the offline check waits for all of them. */
const swAssets = () => fetch('/sw-assets.json').then((r) => r.json() as Promise<{ assets: string[] }>).then((j) => j.assets);
/** After the first Play (the page is past the PIN gate by then): register the service worker that saves the page for
 *  offline. Built pages only, on https or this machine; never on the dev server. */
let swAsked = false;
const registerOffline = () => {
  if (swAsked || __OZO_DEV__ || !('serviceWorker' in navigator) || !isSecureContext) return;
  swAsked = true;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { swAsked = false; });
};

/** The performance overlay (maia-ui's AudioStatsReadout): measured numbers from this browser, off until asked for. */
const STATS_KEY = 'ozo.fm.stats';
let lufsNow: number | null = null;
const stats = new AudioStatsCollector({
  context: () => radio.context, analyser: () => radio.output,
  voices: () => (radio.playing ? radio.voices() : null), engines: () => (radio.playing ? radio.engines() : null),
  lufs: () => (radio.playing ? lufsNow : null), offline: { assets: swAssets },
});

const ONE_AT_A_TIME = '(max-width: 899px), (max-height: 700px)';
/** Whether a media query matches, kept up to date. */
function useMatch(q: string): boolean {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const on = () => setM(mq.matches); mq.addEventListener('change', on); on(); return () => mq.removeEventListener('change', on); }, [q]);
  return m;
}

const CARD_LABEL: Record<CardId, string> = { connect: 'Connect', granted: 'Granted', online: 'Online', keygen: 'Keygen' };

function App() {
  const holo = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const stage = useRef<FmStage | null>(null);
  const [state, setState] = useState<FmState>(radio.state());
  const [busy, setBusy] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [level, setLevel] = useState({ rms: 0, peak: 0 });
  const [view, setView] = useState<StageView>({ theme: 'D', lockup: 'L3', look: LOOKS[0]?.id ?? '', autoLooks: true });
  const [waiting, setWaiting] = useState(true);
  const [moments, setMoments] = useState<Moment[]>(loadMoments);
  const [kept, setKept] = useState('');
  const [atmos, setAtmosState] = useState<AtmosLevel>(radio.atmos);
  const [lists, setLists] = useState<Playlist[]>(allPlaylists);
  const [listOn, setListOn] = useState<{ id: string; stop: number } | null>(null);
  const [pending, setPending] = useState<string | null>(QUERY.get('playlist') ?? null);
  const [listName, setListName] = useState('');
  const [listMsg, setListMsg] = useState('');
  const [loves, setLoves] = useState<LovedLook[]>(lovedLooks);
  const player = useRef<PlaylistPlayer | null>(null);
  const driver = useRef<StationDriver | null>(null);
  const [pos, setPos] = useState<Position | null>(() => (SCHED ? positionAt(SCHED, Date.now()) : null));
  const [showAll, setShowAll] = useState(false);
  // The layout (fm-layout A): one player bar, one drawer (closed by default: calm), kekek floating or under the bar.
  // Phones, upright tablets and short windows have room for one of the drawer, kekek and the Sound tier at a time.
  const phone = useMatch(ONE_AT_A_TIME);
  const [drawer, setDrawer] = useState(false);
  const [tab, setTab] = useState<DrawerTab>('listen');
  const [prefs, setPrefsState] = useState<FmLayoutPrefs>(loadPrefs);
  const setPrefs = (p: FmLayoutPrefs) => { setPrefsState(p); savePrefs(p); };
  const [glyphs, setGlyphs] = useState<GlyphStyle>(() => savedGlyphStyle(GLYPH_KEY));
  const [keysUnder, setKeysUnder] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  // Clean view (H, or the bar's Hide button): the bar, the drawer, kekek and the comfort corner go; a small pill with
  // play/pause and volume stays in the bottom right corner, with a button to bring the controls back (the owner, 7 Dec 2026:
  // "there should always be a pause button somewhere", "and a volume slider that's easy to access").
  const [clean, setClean] = useState(false);
  const kekekFloat = useKekekFloat();
  const mainRef = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  // A window that narrows keeps the drawer.
  useEffect(() => { if (phone && drawer) { kekekFloat.close(); setKeysUnder(false); setSoundOpen(false); } }, [phone]);
  // Keep-clear sizes for what floats (kekek's corners, the overlay picture, the capture chip): how much of the bottom
  // the bar (and a drawer below it) takes, and how much of the right a drawer beside it takes. Measured, so they follow
  // the Sound tier, the Steer card and kekek under the bar as they open.
  useEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      // Clean view: only the small pill in the bottom right, so the overlay picture stops just above it.
      if (clean) { root.style.setProperty('--fm-clear-bottom', '76px'); root.style.setProperty('--fm-clear-right', '16px'); return; }
      const d = dockRef.current?.getBoundingClientRect(), w = drawerRef.current?.getBoundingClientRect();
      const side = !!w && w.top < (d?.top ?? innerHeight) - 1 && w.left > innerWidth / 3;
      const top = Math.min(d?.top ?? innerHeight, w && !side ? w.top : innerHeight);
      root.style.setProperty('--fm-clear-bottom', `${Math.max(16, Math.round(innerHeight - top + 12))}px`);
      root.style.setProperty('--fm-clear-right', `${side && w ? Math.round(innerWidth - w.left + 12) : 16}px`);
    };
    const ro = new ResizeObserver(measure);
    for (const el of [dockRef.current, drawerRef.current, mainRef.current]) if (el) ro.observe(el);
    addEventListener('resize', measure);
    measure();
    return () => { ro.disconnect(); removeEventListener('resize', measure); };
  }, [drawer, prefs, keysUnder, soundOpen, clean]);
  const instr = useMemo(() => sidePanel('ozo.fm.instruments.v1'), []);
  const instrOpen = useSyncExternalStore(instr.subscribe, () => instr.get().open);
  const [statsOn, setStatsOn] = useState(() => { try { return localStorage.getItem(STATS_KEY) === 'on'; } catch { return false; } });
  const showStats = (on: boolean) => { setStatsOn(on); try { localStorage.setItem(STATS_KEY, on ? 'on' : 'off'); } catch { /* storage blocked */ } };
  useEffect(() => { void DEV_PLAYLISTS.then((d) => { if (d.length) setLists((l) => [...l, ...d.filter((x) => !l.some((y) => y.id === x.id))]); }); }, []);

  // Retro capture on the master: the last minute or two always held in memory (on by default on the dev server,
  // where a keep also stages the WAV; on the public page it is the visitor's switch, and saves are downloads).
  // (Written for capture's per-tool switch and permission, and for the single audio switch before it.)
  const capOpts = {
    tool: 'fm', staticSite: !__OZO_DEV__,
    sources: [{ analyser: radio.output, context: radio.context }],
    describe: () => { const st = radio.state(); return { source: { id: 'ozo-fm', name: 'ozo fm' }, preset: `${st.blend} · ${st.key}`, tempo: st.tempo, changed: { seed: radio.seed, bar: st.bar } }; },
  };
  const cap = useCapture(capOpts as Parameters<typeof useCapture>[0]);
  const capOn = (cap as { on?: boolean }).on ?? (cap.prefs as { audio?: boolean }).audio ?? false;
  useEffect(() => {
    if (!__OZO_DEV__ || capOn) return;
    cap.setPrefs((p) => ({ ...p, allowed: true, audio: true, seconds: 120, tools: { ...(p as { tools?: Record<string, boolean> }).tools, fm: true } }) as unknown as typeof p);
  }, []);

  useEffect(() => {
    const s = (stage.current = new FmStage(holo.current!, over.current!, radio, { lite: TIER.tier === 'lite' }));
    // Adaptive quality, once each while it plays: audio running late drops to lite sound and a still picture (both
    // free the CPU); frames climbing only still the picture and slow the overlay.
    radio.onStrain = () => { liteWhy = 'audio ran late'; radio.setLite(true); s.setLite(true); };
    s.onStrain = () => { if (!liteWhy) liteWhy = 'frames took too long: still picture'; s.setLite(true); };
    const t = setInterval(() => { player.current?.tick(); if (driver.current && radio.playing) setPos(driver.current.tick()); else if (SCHED) setPos(positionAt(SCHED, Date.now())); const now = radio.state(); setState(now); nowKey.publish('fm', now.playing ? now.key : null); if (radio.context) jamHost.set(radio.context); const st = radio.stats(); setLevel({ rms: st.rms, peak: st.peakRecent }); setView({ ...s.view }); }, 150);
    // Nothing plays until the visitor presses Play (after the PIN gate too: its AudioContext is adopted on that press).
    return () => { clearInterval(t); s.dispose(); };
  }, []);

  // balab's short-term loudness for the overlay, only while it is shown and the master exists.
  useEffect(() => {
    const b = statsOn && state.playing ? radio.audio().balab : null;
    if (!b) { lufsNow = null; return; }
    const off = b.meter((m) => { lufsNow = Number.isFinite(m.s) ? m.s : null; });
    return () => { off(); lufsNow = null; };
  }, [statsOn, state.playing]);

  const start = async () => {
    setBusy(true);
    stats.markPress();
    try {
      const moment = QUERY.get('moment');
      const m = moment ? moments.find((x) => x.id === moment) : undefined;
      if (SCHED) tuneIn();
      else if (pending) { setPending(null); await playList(pending); }
      else if (m && waiting) await radio.load(m, false);
      if (!radio.playing) await radio.play();
      setWaiting(false);
      registerOffline();
    } finally { setBusy(false); setState(radio.state()); }
  };
  /** A synced station: join it where the shared clock says (same stop and bar as every listener). */
  const tuneIn = () => {
    if (!SCHED) return;
    const d = (driver.current ??= new StationDriver(radio, SCHED));
    d.onStop = (p) => { const l = p.slot.stop.look; if (l) set({ look: l.look, theme: l.theme as ThemeId, lockup: l.lockup as LockId, autoLooks: false }); setAtmosState(radio.atmos); };
    setPos(d.tune());
  };
  /** Play a playlist (null: stop it and go back to the free wander). */
  const playList = async (id: string | null) => {
    player.current?.stop(); player.current = null; setListOn(null);
    if (id === null) { radio.setTravel(true); return; }
    const pl = lists.find((p) => p.id === id);
    if (!pl) { setListMsg(`No playlist called ${id}.`); return; }
    const pp = (player.current = new PlaylistPlayer(radio, pl, moments));
    pp.onLook = (l: LookPin) => set({ look: l.look, theme: l.theme as ThemeId, lockup: l.lockup as LockId, autoLooks: false });
    pp.onStop = (i) => { setListOn({ id: pl.id, stop: i }); setAtmosState(radio.atmos); };
    await pp.start();
    if (!radio.playing) await radio.play();
    setWaiting(false);
  };
  const toggle = async () => {
    if (busy) return;
    if (radio.playing) { radio.stop(); driver.current?.stop(); driver.current = null; stats.markStop(); setState(radio.state()); return; }
    await start();
  };
  /** Keep this: the moment, exactly (replayable), and the held audio as a WAV when the look-back is on. */
  const keep = async () => {
    if (!radio.playing) return;
    const m = radio.keep();
    setMoments(saveMoment(m));
    setKept(lastSaveOk ? `Kept ${m.name}, bar ${m.info.bar}.` : `Kept ${m.name} for this visit only: this browser didn't let the page save it. Use Save to download it.`);
    tasteRow({ kind: 'moment', what: `${m.info.blend}, ${m.info.key}, ${m.info.tempo} BPM, ${m.info.layers}`, back: `Kept moment ${m.id} (seed ${m.seed}, bar ${m.info.bar}) in this browser's ozo.fm.moments` });
    if (capOn && cap.held > 1) await cap.capture();
  };
  const playMoment = async (m: Moment, hold: boolean) => {
    setBusy(true);
    try { await radio.load(m, hold); setWaiting(false); } finally { setBusy(false); setState(radio.state()); }
  };
  const download = (m: Moment) => saveFile(`ozo fm moment ${m.savedAt.slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(m, null, 1));
  const pin = (): LookPin => ({ look: view.look, theme: view.theme, lockup: view.lockup });
  const lookName = (l: LookPin) => `${LOOKS.find((x) => x.id === l.look)?.name ?? l.look} · theme ${l.theme} · ${LOCKS.find((x) => x.id === l.lockup)?.name ?? l.lockup}`;
  /** Love this look: a favourite here; on the dev server also a taste row. */
  const love = () => {
    const p = pin(), r = loveLook(p, lookName(p));
    setLoves(r.list);
    tasteRow({ kind: 'look', what: `ozo fm look ${p.look}, overlay theme ${p.theme}, lockup ${p.lockup}`, back: `Loved looks in this browser (ozo.fm.looks); ?look pins: ${JSON.stringify(p)}` });
    setListMsg(r.saved ? `Loved ${lookName(p)}.` : `Loved ${lookName(p)} for this visit only (this browser didn't let the page save it).`);
  };
  /** The loved look onto the playing playlist's current stop (saved as your own copy). */
  const lookToList = (l: LookPin) => {
    const on = listOn && lists.find((p) => p.id === listOn.id);
    if (!on || !listOn) return;
    const out = lookIntoPlaylist(on, l, listOn.stop);
    setLists(allPlaylists());
    setListMsg(`Saved the look on stop ${listOn.stop + 1} of ${out.title}${out.id === on.id ? '' : ' (as your own copy)'}.`);
  };
  /** Make: your kept moments (oldest first), each for 32 bars, at the current atmosphere and look. */
  const makeList = () => {
    const mine = moments.filter((m) => !m.id.startsWith('liked-')).reverse();
    const from = mine.length ? mine : moments.slice(0, 3);
    try {
      const pl = playlistFrom(listName.trim() || 'My moments', from.map((m) => ({ moment: m.id, bars: 32, atmos, look: pin() })));
      setListMsg(savePlaylist(pl) ? `Saved ${pl.title} (${pl.stops.length} stops).` : 'This browser did not let the page save it; Export it instead.');
      setLists(allPlaylists()); setListName('');
    } catch (e) { setListMsg((e as Error).message); }
  };
  const importLists = async (files: File[]) => {
    for (const f of files) {
      try { const pl = importPlaylist(await f.text()); savePlaylist(pl); setListMsg(`Imported ${pl.title}.`); }
      catch (e) { setListMsg(`${f.name}: ${(e as Error).message}`); }
    }
    setLists(allPlaylists());
  };
  const mineIds = new Set(myPlaylists().map((p) => p.id));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = !!el.closest('input, textarea, select, [contenteditable]');
      if (e.code === 'Space' && !el.closest('input, button, select, [role=slider], [role=radio], [role=button]')) { e.preventDefault(); void toggle(); }
      if (e.code === 'KeyK' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); void keep(); }
      if (e.code === 'KeyP' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); showStats(!statsOn); }
      if (e.code === 'KeyI' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); instr.toggle(); }
      if (e.code === 'KeyH' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setClean(!clean); }
      if (e.key === 'Escape' && clean && !e.defaultPrevented && !el.closest('[role=dialog], .volume-pop')) setClean(false);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  const set = (v: Partial<StageView>) => { stage.current?.set(v); setView({ ...stage.current!.view }); };
  const playing = state.playing;
  const theme = THEMES.find((t) => t.id === view.theme)!;

  const headEl = (
    <header className="fm-head">
      <span className="brand-logo fm-logo"><LiveMark signal={() => radio.signal()} label="ozo" /></span>
      <div>
        <h1>ozo fm <small>demo</small></h1>
        <p className="fm-line">The station's look, with generated music. Nothing leaves your browser unless you save it.</p>
      </div>
    </header>
  );
  const stationNow = STATION && SCHED && pos ? (
    <div className="fm-station-now">
      <p className="fm-station-name"><OnAirDot state="synced" label={playing ? 'Playing now, in step with every listener' : 'Playing now on the shared clock'} showLabel /> <b>{STATION.title}</b></p>
      <p className="fm-now" aria-live="off">{nowLine(pos)}</p>
      {SCHED.roll ? <FactoryLine sched={SCHED} pos={pos} /> : <Progress label={`${STATION.title}: playlist loop`} value={pos.progress} display={loopWords(SCHED, pos)} glow={false} effects={false} tone="live" />}
    </div>
  ) : null;
  const setAtmos = (l: AtmosLevel) => { radio.setAtmos(l); setAtmosState(l); setState(radio.state()); };
  const setVol = (v: number) => { setVolume(v); radio.setVolume(v); };
  const steer = (x: number, y: number) => { radio.setPuck(x, y); setState(radio.state()); };
  const tone = (m: number, v: number) => { radio.setMeld(m); setVol(v); setState(radio.state()); };
  const steerPad = <SteerPad x={state.puck.x} y={state.puck.y} genre={state.genre} onSteer={steer} />;
  const tonePad = <TonePad meld={state.meld} meldName={state.meldName} volume={volume} onTone={tone} />;
  // The bar's Sound tier (C) or Steer card (B): the Steer pad on the free wander (a station's clock steers its genre,
  // so there the Tone pad), atmosphere (free wander) and volume.
  const soundEl = prefs.controls === 'B' ? (
    <>
      <StationSelect current={STATION?.id} />
      {STATION ? tonePad : steerPad}
      {!STATION && <AtmosControl value={atmos} onChange={setAtmos} showLabel />}
      <VolumeControl value={volume} onChange={setVol} />
    </>
  ) : (
    <>
      <div className="pb-pad">{STATION ? tonePad : steerPad}</div>
      <div className="pb-side">
        {!STATION && <AtmosControl value={atmos} onChange={setAtmos} showLabel />}
        <VolumeControl value={volume} onChange={setVol} />
      </div>
    </>
  );

  // ---- the drawer's tabs
  const listenTab = (
    <div className="fm-stack">
      {stationNow}
      <p className="fm-now">{state.blend} · {state.key} · {state.tempo} BPM{STATION ? '' : ` · bar ${state.bar}`}<br />{state.layers}</p>
      {!STATION && <section className="fm-sec" aria-label="Genre"><GenreMap radio={radio} state={state} moments={moments} onState={() => setState(radio.state())} /></section>}
      <section className="fm-sec" aria-label="Tone">
        <span className="fm-label">Tone <small>{state.meldName}</small></span>
        {tonePad}
        <Toggle label="Auto meld" description="wubuw's ladder drifts between Classic, Squelch, Round and Bite." checked={state.meldAuto}
          onChange={(on) => { radio.setMeld(on ? null : state.meld); setState(radio.state()); }} />
      </section>
      {!STATION && (
        <section className="fm-sec" aria-label="Atmosphere">
          <span className="fm-label">Atmosphere <small>{state.atmosNow ? `now: ${state.atmosNow}` : state.atmos}</small></span>
          <AtmosControl value={atmos} onChange={setAtmos} />
          <p className="fm-hint">Breakdowns, bridges and dropouts at the turn of every 16 bars: pads, beds and long reverb, the breaks half-time, filtered or gone. More of them in airy corners.</p>
        </section>
      )}
      <section className="fm-sec" aria-label="Volume">
        <VolumeControl value={volume} onChange={setVol} />
        <LevelMeter label="Output level" level={level.rms} peak={level.peak} />
      </section>
    </div>
  );
  const stationsTab = (
    <div className="fm-stack">
      <StationList current={STATION?.id} />
      <div className="fm-stations-row">
        <LinkButton href="/" variant="pill" size="sm" className="fm-44" aria-label="All stations: ozo fm's home">All stations</LinkButton>
        {STATION && <LinkButton href="/wander" variant="pill" size="sm" className="fm-44" aria-label="Free wander: steer the music yourself">Free wander</LinkButton>}
        {ROUTE.kind === 'synced' && !STATION ? <span className="fm-hint">No station called {ROUTE.id}.</span> : null}
      </div>
    </div>
  );
  const keepTab = (
    <div className="fm-stack">
      <PillButton size="lg" wide className="fm-keep" onClick={() => void keep()} disabled={!playing} aria-keyshortcuts="K"><span>♥ Keep this</span><kbd>K</kbd></PillButton>
      <p className="fm-kept-msg" role="status" aria-live="polite">{kept}</p>
      <h3 className="fm-grid-h">Kept moments <small>{moments.length}</small></h3>
      <ul className="fm-tiles" aria-label="Kept moments">
        {(showAll ? moments : moments.slice(0, 6)).map((m) => (
          <KeepTile key={m.id} name={m.name} line={`${m.info.blend} · bar ${m.info.bar}`}
            main={<PillButton size="sm" className="fm-44" disabled={busy} onClick={() => void playMoment(m, false)} aria-label={`Play on from: ${m.name}`}>Play on</PillButton>}
            more={[
              { id: 'hold', label: 'Hold here', onSelect: () => void playMoment(m, true) },
              { id: 'save', label: 'Save (download)', onSelect: () => download(m) },
              ...(m.id.startsWith('liked-') ? [] : [{ id: 'forget', label: 'Forget', danger: true, onSelect: () => setMoments(forgetMoment(m.id)) }]),
            ]} />
        ))}
      </ul>
      {moments.length > 6 && <PillButton size="sm" className="fm-44" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? 'Show fewer' : `Show all ${moments.length}`}</PillButton>}
      <CaptureBar cap={cap} />
      {!STATION && (
        <>
          <h3 className="fm-grid-h">Playlists <small>{listOn ? `${lists.find((p) => p.id === listOn.id)?.title ?? ''} · stop ${listOn.stop + 1}` : pending ? `${pending} on Play` : 'free wander'}</small></h3>
          <ul className="fm-tiles" aria-label="Playlists">
            {lists.map((p) => (
              <KeepTile key={p.id} name={`${p.title}${p.devOnly ? ' (dev)' : ''}`} line={p.subtitle ?? `${p.stops.length} stops`}
                main={listOn?.id === p.id
                  ? <PillButton size="sm" className="fm-44" onClick={() => void playList(null)} aria-label={`Stop playlist: ${p.title}`}>Stop</PillButton>
                  : <PillButton size="sm" className="fm-44" disabled={busy} onClick={() => void playList(p.id)} aria-label={`Play playlist: ${p.title}`}>Play</PillButton>}
                more={[
                  { id: 'export', label: 'Export', onSelect: () => saveFile(`ozo fm playlist ${p.id}.json`, exportPlaylist(p)) },
                  ...(mineIds.has(p.id) ? [{ id: 'forget', label: 'Forget', danger: true, onSelect: () => { forgetPlaylist(p.id); setLists(allPlaylists()); } }] : []),
                ]} />
            ))}
          </ul>
          <Collapsible title="New playlist" meta="from your kept moments, or a file">
            <div className="fm-stack">
              <TextField label="New playlist name" value={listName} onChange={setListName} placeholder="My moments" />
              <PillButton size="sm" className="fm-44" onClick={makeList}>Make from my kept moments</PillButton>
              <Dropzone label="Import a playlist" accept=".json,application/json" multiple hint="A playlist file (v1 JSON)" onFiles={(f) => void importLists(f)} />
            </div>
          </Collapsible>
          <p className="fm-kept-msg" role="status" aria-live="polite">{listMsg}</p>
        </>
      )}
    </div>
  );
  const settingsTab = (
    <div className="fm-stack">
      <section className="fm-sec" aria-label="Layout">
        <span className="fm-label">Layout</span>
        <Segmented<ControlsStyle> label="Controls" showLabel wide value={prefs.controls} options={CONTROLS_STYLES.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => setPrefs({ ...prefs, controls: v })} />
        <Segmented<KekekDock> label="kekek docks" showLabel wide value={prefs.kekek} options={KEKEK_DOCKS.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => setPrefs({ ...prefs, kekek: v })} />
        <Segmented<GlyphStyle> label="Station glyphs" showLabel wide value={glyphs} options={GLYPH_STYLES.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => { setGlyphs(v); saveGlyphStyle(GLYPH_KEY, v); }} />
      </section>
      <section className="fm-sec" aria-label="Comfort">
        <div className="fm-comfort"><span className="fm-label">Comfort</span><ComfortControls size="sm" /></div>
        <Toggle label="Performance overlay" description="Measured numbers in a corner: audio load, voices, loudness, offline (key P)." checked={statsOn} onChange={showStats} />
      </section>
      <section className="fm-sec" aria-label="Overlay">
        <span className="fm-label">Overlay theme <small>{theme.name}</small></span>
        <Segmented<ThemeId> label="Overlay theme" value={view.theme} options={THEMES.map((t) => ({ value: t.id, label: t.id }))} onChange={(v) => set({ theme: v })} wide />
        <Select<LockId> label="Lockup" value={view.lockup} options={LOCKS.map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => set({ lockup: v })} wide />
        <Select<string> label="Look" value={view.look} options={LOOKS.map((l) => ({ value: l.id, label: `${l.name} (${l.family})` }))} onChange={(v) => set({ look: v, autoLooks: false })} wide />
        <Toggle label="Auto looks" description="A new Holo look every 40 seconds." checked={view.autoLooks} onChange={(on) => set({ autoLooks: on })} />
        <PillButton size="sm" className="fm-44" onClick={love} aria-label={`Love this look: ${lookName(pin())}`}>♥ Love this look</PillButton>
        {loves.length > 0 && (
          <ul className="fm-tiles" aria-label="Loved looks">
            {loves.map((l) => (
              <KeepTile key={`${l.look}|${l.theme}|${l.lockup}`} name={l.name} line="loved look"
                main={<PillButton size="sm" className="fm-44" onClick={() => set({ look: l.look, theme: l.theme as ThemeId, lockup: l.lockup as LockId, autoLooks: false })} aria-label={`Show: ${l.name}`}>Show</PillButton>}
                more={[
                  ...(listOn ? [{ id: 'stop', label: 'Put on this playlist stop', onSelect: () => lookToList(l) }] : []),
                  { id: 'unlove', label: 'Unlove', onSelect: () => setLoves(unloveLook(l)) },
                ]} />
            ))}
          </ul>
        )}
        <span className="fm-label">Terminal cards</span>
        <div className="fm-cards">{CARD_IDS.map((c) => <PillButton key={c} size="sm" className="fm-44" onClick={() => stage.current?.showCard(c)}>{CARD_LABEL[c]}</PillButton>)}</div>
      </section>
      <section className="fm-sec" aria-label="Instruments">
        <span className="fm-label">Instruments</span>
        <PillButton size="sm" className="fm-44" onClick={instr.toggle}>Instruments… (key I)</PillButton>
      </section>
      {headEl}
      <footer className="fm-foot">
        <span><b>ozo</b> by viviv</span>
        <span>pipip · wubuw · tumut · humuh · wawaw · tabat · sasas. No samples, no recordings.</span>
        <OfflineBadge assets={swAssets} explainer="Every file this page needs is saved on this device: it plays with no connection." />
      </footer>
    </div>
  );

  const showKeys = !radio.isLite;
  const keysOpen = prefs.kekek === 'A' ? keysUnder : kekekFloat.open;
  const toggleKeys = () => {
    // Under the bar (A), kekek takes the Sound tier's or Steer card's place: one opens, the other folds.
    if (prefs.kekek === 'A') { if (!keysUnder) setSoundOpen(false); setKeysUnder(!keysUnder); } else kekekFloat.toggle();
    if (!keysOpen && phone) { setDrawer(false); setSoundOpen(false); } // a phone has room for one: kekek, the drawer or the Sound tier
  };
  const toggleDrawer = () => {
    if (!drawer && phone) { setKeysUnder(false); kekekFloat.close(); setSoundOpen(false); }
    setDrawer(!drawer);
  };

  return (
    <main ref={mainRef} className={`fm fm-v2${drawer ? ' fm-drawer-open' : ''}${clean ? ' fm-clean' : ''}`} data-tab={drawer ? tab : undefined}>
      <canvas ref={holo} className="fm-holo" aria-hidden />
      <canvas ref={over} className="fm-overlay" aria-hidden />
      <InstrumentPanel store={instr} stationKey={SCHED?.station ?? 'wander'} stationName={stationById(SCHED?.station ?? '')?.title ?? 'Free wander'} layers={() => radio.state().layers} puck={() => radio.state().puck} apply={(t) => radio.setTune(t)} onTune={(x, y) => radio.setPuck(x, y)} />
      {statsOn && (
        <AudioStatsReadout collector={stats} mode="overlay" corner="top-left" className="fm-stats" note={`Measured in this browser, nothing estimated or sent anywhere. Quality: ${liteWhy ? `lite (${liteWhy})` : 'full'}; ${capsWords(CAPS)}.`} />
      )}
      {/* kekek waits until the music has started: nothing covers the invitation. */}
      {showKeys && prefs.kekek === 'C' && !waiting && !clean && <KekekFloat />}
      {clean && (
        <MiniTransport corner="bottom-right" className="fm-mini" label="ozo fm playback" playing={playing} onPlay={() => void toggle()} volume={volume} onVolume={setVol}
          playLabels={busy ? { play: 'Starting', stop: 'Pause' } : undefined}>
          <IconButton aria-label="Show the controls (H)" title="Show the controls (H)" aria-keyshortcuts="H" onClick={() => setClean(false)}><RestoreIcon size={16} /></IconButton>
        </MiniTransport>
      )}
      <p className="visually-hidden" aria-live="polite">{playing ? `Now playing: ${state.genre}, ${state.key}, ${state.tempo} BPM.` : ''}</p>

      <div className="fm-ui">
        <div className="fm-stage">
          {!playing && (
            <div className="fm-start">
              <PillButton size="lg" className={waiting ? 'fm-play fm-glow' : 'fm-play'} onClick={() => void toggle()} disabled={busy} aria-label={STATION ? `Tune in to ${STATION.title}: made live in your browser, in step with every listener` : 'Press play: music made live in your browser'}>
                <PlayIcon size={22} /><span>{busy ? 'Starting…' : STATION ? `Tune in: ${STATION.title}` : 'Press play'}</span>
              </PillButton>
              {STATION && pos && <p className="fm-invite">{nowLine(pos)}</p>}
              <p className="fm-invite">Music made live in your browser.</p>
              <p>A demo of the ozo station: every note written and synthesised as you listen. Not a live broadcast.</p>
            </div>
          )}
          <div className="fm-corner"><ComfortControls size="sm" /></div>
        </div>
        <div className="fm-dock" ref={dockRef}>
          <PlayerBar style={prefs.controls} playing={playing} busy={busy} onPlay={() => void toggle()} onKeep={() => void keep()}
            station={STATION?.title ?? 'Free wander'} stationId={STATION?.id} onAir={STATION ? 'synced' : 'live'}
            what={`${state.genre} · ${state.key} · ${state.tempo} BPM`} sound={soundEl}
            more={soundOpen} onMore={(o) => {
              setSoundOpen(o);
              if (o && (prefs.kekek === 'A' || phone)) setKeysUnder(false);
              if (o && phone) { setDrawer(false); kekekFloat.close(); }
            }}
            keys={{ show: showKeys && !waiting, open: keysOpen, toggle: toggleKeys }} drawer={{ open: drawer, toggle: toggleDrawer }} instruments={{ open: instrOpen, toggle: instr.toggle }}
            volume={volume} onVolume={setVol} onHide={() => setClean(true)} />
          {showKeys && prefs.kekek === 'A' && keysUnder && !clean && <KekekUnder />}
          <p className="fm-kept-msg fm-bar-msg" role="status" aria-live="polite">{drawer && tab === 'keep' ? '' : kept}</p>
        </div>
        {drawer && !clean && (
          <div className="fm-drawer-cell" ref={drawerRef}>
            <Drawer tab={tab} onTab={setTab} onClose={() => setDrawer(false)}>
              {tab === 'listen' ? listenTab : tab === 'stations' ? stationsTab : tab === 'keep' ? keepTab : settingsTab}
            </Drawer>
          </div>
        )}
      </div>
    </main>
  );
}

/** Stream mode: the two canvases and nothing else. No React state ticks (nothing to show), no listeners, no capture,
 *  no kekek; it starts on its own (the stream browser allows sound without a click) at the address's volume. */
function StreamApp({ o }: { o: StreamOpts }) {
  const holo = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const s = new FmStage(holo.current!, over.current!, radio, { lite: TIER.tier === 'lite', stream: true, hide: o.hide });
    s.set({ ...(o.theme ? { theme: o.theme } : {}), ...(o.lockup ? { lockup: o.lockup } : {}), ...(o.look ? { look: o.look, autoLooks: false } : {}) });
    radio.setVolume(o.volume);
    let driver: StationDriver | null = null, stopped = false;
    const go = async () => {
      if (SCHED) { driver = new StationDriver(radio, SCHED); driver.tune(); }
      if (!radio.playing) await radio.play();
      radio.setVolume(o.volume);
    };
    void go().catch(() => {});
    // A synced station follows the shared clock; nothing else needs a tick.
    const t = setInterval(() => { if (!stopped && driver && radio.playing) driver.tick(); }, 250);
    (window as unknown as { __fmStream?: unknown }).__fmStream = { ...o, playing: () => radio.playing };
    return () => { stopped = true; clearInterval(t); driver?.stop(); s.dispose(); };
  }, []);
  return (
    <main className="fm fm-stream" aria-label="ozo fm stream picture">
      <canvas ref={holo} className="fm-holo" aria-hidden />
      <canvas ref={over} className="fm-overlay" aria-hidden />
    </main>
  );
}

// A device that can't run it gets boot.js's dark page (what it needs, which browsers work), never a blank screen.
if (ROUTE.kind === 'live') createRoot(document.getElementById('root')!).render(<StrictMode><LivePage id={ROUTE.id} /></StrictMode>);
// The stations home makes no sound itself, so it shows on every device (a station's page says if it can't play).
else if (ROUTE.kind === 'home') createRoot(document.getElementById('root')!).render(<StrictMode><StationsHome lite={TIER.tier !== 'full'} /></StrictMode>);
else if (STREAM) { document.documentElement.classList.add('fm-streaming'); createRoot(document.getElementById('root')!).render(<StrictMode><StreamApp o={STREAM} /></StrictMode>); }
else if (TIER.tier === 'none') (window as unknown as { __fmFallback?: (why: string) => void }).__fmFallback?.(TIER.why.join(', '));
else createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
