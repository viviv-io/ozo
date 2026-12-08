import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import BRAND from '../brand.json';

import { LiveMark, markPowers } from './brand/LiveMark';
import { holoHooks } from './brand/holoPowers';
import { POWERS } from './brand/powers';
import { holoSignalNow } from './ui/holoSignal';
import { bus } from '../modules/audio';
import { emit, get, on, post, type Job } from './api';
import { HOME, ROUTES } from './routes';
import { ConfirmHost, Empty, RunLog } from './ui/bits';
import { ContextMenuHost } from './ui/MenuHost';
import { UpdateChip } from './ui/update';
import { LiveLinkChip } from '../modules/livelink/Chip';
import { FLAVOUR, FLAVOUR_LABEL } from './flavour';
import { TransportChip } from '../modules/transport/TransportChip';
import { useOnline } from './ui/online';
import { HoloLayer, nudge, type HoloMode } from './ui/HoloLayer';
import { Palette, setPageCommands } from './ui/Palette';
import { HelperChips, Helpers } from './ui/Helpers';
import { DockDeck } from 'maia-ui';
import { DOCK_KEY, POP_COLOURS } from '../modules/dock/ozo';
import { POPS_LIBRARY } from '../modules/pops/PopsPanel';
import { Glyph } from './ui/glyphs';
import { navigate, useRoute } from './router';
import { ComfortControls, EffectsProvider, PillButton, ScrollArea, Slider, type ToastItem, ToastStack, chordParts, createMoteEngine } from 'maia-ui';
import { shortcuts } from '../modules/shortcuts';
import { COMFORT_COMMANDS, useComfortHud } from './ui/comfort';
import { RailEdge, RailNav } from './ui/RailNav';
import { TopRail } from './ui/TopRail';
import { Splash } from './splash/Splash';
import { rail } from './ui/railPrefs';
import './ui/rail.css';

function NowPlaying() {
  useSyncExternalStore((f) => bus.subscribe(f), () => `${bus.src}|${bus.el.paused}|${Math.floor(bus.el.currentTime)}`);
  if (!bus.src) return null;
  const d = bus.el.duration || 0, t = bus.el.currentTime;
  return (
    <div className="nowbar">
      <button type="button" className="play" onClick={() => bus.toggle()} aria-label={bus.el.paused ? 'Play' : 'Pause'}><Glyph name={bus.el.paused ? 'play' : 'pause'} size={12} /></button>
      <span className="nowbar-title">{bus.title}</span>
      <span className="nowbar-seek"><Slider label="Position" hideLabel min={0} max={1} step={0.001} value={d ? t / d : 0} display={`${Math.floor(t)} of ${Math.floor(d)} seconds`} onChange={(v) => bus.seek(v)} effects={false} /></span>
      <small className="faint">{Math.floor(t)} / {Math.floor(d)} s</small>
    </div>
  );
}

function Console({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [focus, setFocus] = useState<Job | null>(null);
  const load = () => get<Job[]>('/api/jobs').then(setJobs).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 3000); const off = on((e) => { if (e.type === 'job') { setFocus(e.job); setOpen(true); load(); nudge('run'); } }); return () => { clearInterval(t); off(); }; }, []);
  const running = jobs.filter((j) => j.status === 'running').length;
  return (
    <aside className={`console ${open ? 'open' : ''}`} aria-label="Runs">
      <button type="button" className="console-tab" onClick={() => setOpen(!open)}>Runs{running ? ` · ${running} running` : ''}</button>
      {open && <ScrollArea label="Runs" className="console-scroll" focusable={false}><div className="console-body">
        {focus && <RunLog job={focus} onEnd={(s) => { nudge(s === 'done' ? 'done' : 'error'); load(); }} />}
        <ul className="runs">{jobs.slice(0, 30).map((j) => (
          <li key={j.id}><button type="button" className="link" onClick={() => setFocus(j)}><span className={`dot ${j.status}`} />{j.title}</button><small className="faint">{j.last}</small></li>
        ))}</ul>
        {!jobs.length && <Empty>Nothing has run yet.</Empty>}
      </div></ScrollArea>}
    </aside>
  );
}

const TOAST_TONE = { ok: 'neutral', warn: 'warn', error: 'error' } as const;
function Toasts() {
  const [list, setList] = useState<ToastItem[]>([]);
  useEffect(() => on((e) => {
    if (e.type !== 'toast') return;
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { id, text: e.text, tone: TOAST_TONE[e.tone ?? 'ok'] }]);
    if (e.tone === 'error') nudge('error');
  }), []);
  return <ToastStack toasts={list} duration={5000} onDismiss={(id) => setList((l) => l.filter((x) => x.id !== id))} />;
}

/** Which build this is, always in view; the full build also says when the machine is offline. */
function ModeBadge() {
  const online = useOnline();
  const off = FLAVOUR === 'full' && !online;
  return (
    <a href={__OZO_ISLAND__ ? '#/' : '#/setup'} className={`mode-badge mode-${FLAVOUR}${off ? ' mode-off' : ''}`} title={off ? 'Offline: features that need the internet are unavailable until you are back online' : __OZO_ISLAND__ ? 'The island build: everything is inside this app, no network; the home page lists what stays on the Mac' : `${FLAVOUR_LABEL} build: see Setup for what it leaves out`}>
      {off ? 'Full · offline' : FLAVOUR_LABEL}
    </a>
  );
}

/** One mote engine for every control's effect layer (one shared loop, drawn only while visible). */
const MOTES = createMoteEngine();

// The rail logo's powers (src/brand/powers.ts): Holo joins in; with nothing playing a click goes Home.
const MARK_HOOKS = holoHooks();
const goHome = () => navigate('/');
const LOGO_POWERS = POWERS.filter((p): p is typeof p & { id: 'spark' | 'rewind' | 'warp' | 'summon' } => ['spark', 'rewind', 'warp', 'summon'].includes(p.id));

export function App() {
  const { path } = useRoute();
  useEffect(() => { nudge('nav'); }, [path]);
  useComfortHud();
  const [mode, setMode] = useState<HoloMode>(() => (localStorage.getItem('ozo.holo') as HoloMode) ?? 'on');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [firstRun, setFirstRun] = useState(false);
  useEffect(() => { localStorage.setItem('ozo.holo', mode); }, [mode]);
  useEffect(() => { get('/api/settings').then((s) => setFirstRun(s.firstRun)).catch(() => {}); }, []);
  useEffect(() => on((e) => { if (e.type === 'nav') navigate(e.to); }), []);
  const pins = useSyncExternalStore(rail.subscribe, () => rail.get().pins);
  const here = ROUTES.find((r) => r.path === path);
  useEffect(() => {
    const pinned = !!here && pins.includes(here.path);
    setPageCommands([
      ...(here ? [{ id: 'rail.pin', title: pinned ? 'Unpin this page' : 'Pin this page', area: 'Rail', subtitle: `${pinned ? 'Take' : 'Keep'} ${here.title} ${pinned ? 'out of' : 'in'} the rail's Pinned group`, keywords: ['pin', 'unpin', 'favourite', 'sidebar', 'rail'], glyph: here.glyph, run: () => rail.pin(here.path, !pinned) }] : []),
      { id: 'go.home', title: 'Home', area: 'Go to', glyph: 'home', run: () => navigate('/') },
      ...ROUTES.map((r) => ({ id: `go.${r.path}`, title: r.title, area: 'Go to', subtitle: r.line, glyph: r.glyph, run: () => navigate(r.path) })),
      { id: 'play.toggle', title: 'Play or Pause', area: 'Audio', keywords: ['stop', 'audio'], glyph: 'play', run: () => bus.toggle() },
      { id: 'holo.on', title: 'Holo On', area: 'Holo', keywords: ['background'], glyph: 'holo', run: () => setMode('on') },
      { id: 'holo.calm', title: 'Holo Calm', area: 'Holo', keywords: ['background', 'quiet'], glyph: 'holo', run: () => setMode('calm') },
      { id: 'holo.off', title: 'Holo Off', area: 'Holo', keywords: ['background'], glyph: 'holo', run: () => setMode('off') },
      { id: 'holo.lab', title: 'Holo Lab', area: 'Holo', keywords: ['presets', 'sliders', 'fps'], glyph: 'holo', run: () => window.open('/holo-lab.html', '_blank') },
      ...LOGO_POWERS.map((p) => ({ id: `logo.${p.id}`, title: `Logo: ${p.name}`, area: 'Logo powers', subtitle: `${p.how} · ${p.keys}: ${p.does}`, keywords: ['ozo', 'logo', 'power', 'play'], glyph: 'play' as const, run: () => markPowers()?.[p.id]() })),
      ...COMFORT_COMMANDS,
      { id: 'runs.open', title: 'Show Runs', area: 'Console', keywords: ['log', 'output', 'jobs'], glyph: 'tools', run: () => setConsoleOpen(true) },
    ]);
  }, [path, pins]);
  // Global shortcut: ⇧⌘S smears whatever is playing.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && bus.src) {
        e.preventDefault(); const p = new URL(bus.src, location.href).searchParams.get('p'); if (p) navigate(`/meld?f=${encodeURIComponent(p)}`);
      }
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  const route = here;
  const Page = route?.page ?? HOME;
  const groups = ['Start', 'Find', 'Bring back', 'Make', 'House', ...(__OZO_DEV__ ? ['Dev'] as const : [])] as const;
  return (
    <EffectsProvider engine={MOTES}>
      <Splash />
      {/* the one dock deck for every floating tool (modules/dock): its keys run through the shortcut registry */}
      <DockDeck page={path} storageKey={DOCK_KEY} keys={null} peekLabel="Pops" dissolveColors={POP_COLOURS} library={POPS_LIBRARY}>
      <HoloLayer mode={mode} />
      <div className={`shell ${consoleOpen ? 'with-console' : ''}`}>
        <nav className="rail" aria-label="Tools">
          <div className="brand-row">
            <div className="brand brand-logo"><LiveMark label={BRAND.name} signal={holoSignalNow} hooks={MARK_HOOKS} home={goHome} /></div>
            <div className="brand-chips"><ModeBadge /><TransportChip /></div>
          </div>
          <ScrollArea label="Tools list" className="rail-scroll" focusable={false}>
          <RailNav routes={ROUTES} groups={groups} path={path} />
          </ScrollArea>
          <div className="rail-foot">
            <UpdateChip />
            <LiveLinkChip />
            <PillButton size="sm" className="rail-chip" onClick={() => emit({ type: 'palette' })} title="fetef: search every command, page, sound, doc and server"><Glyph name="search" size={12} /> Search <kbd>{chordParts(shortcuts.keysOf('fetef.open')[0] ?? 'Mod+k').join('')}</kbd></PillButton>
            <HelperChips />
            <ComfortControls size="sm" up align="start" />
            <PillButton size="sm" className="rail-chip" onClick={() => setMode(mode === 'on' ? 'calm' : mode === 'calm' ? 'off' : 'on')} title="Holo: on, calm or off">
              <span className={`dot ${mode === 'off' ? '' : 'running'}`} /> Holo {mode}
            </PillButton>
          </div>
        </nav>
        <RailEdge />
        <ScrollArea label={route?.title ?? 'Home'} className="main-scroll" focusable={false}>
        <main className="main">
          <TopRail />
          {firstRun && path !== '/setup' && <div className="banner">{BRAND.mission} <a href="#/setup">Set up {BRAND.name}</a> to point it at your project and folders.</div>}
          <Suspense fallback={<Empty>Loading…</Empty>}><Page key={path} /></Suspense>
        </main>
        </ScrollArea>
        <Console open={consoleOpen} setOpen={setConsoleOpen} />
      </div>
      <NowPlaying />
      <Palette />
      <Helpers />
      <ContextMenuHost />
      <ConfirmHost />
      <Toasts />
      </DockDeck>
    </EffectsProvider>
  );
}

void post;
