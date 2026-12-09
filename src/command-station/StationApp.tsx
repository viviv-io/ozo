// starfield (made by viviv): a slim frame around the Command center (src/pages/command/Root.tsx, the same module ozo
// shows at #/command). A header with the mark, the name and the Command center's places as tabs; toasts, confirms
// and a run log. Links to the rest of ozo open ozo (in the apps, a tab of their built-in browser).
import { Suspense, lazy, useEffect, useState } from 'react';
import { EffectsProvider, GlassCard, LinkButton, PillButton, Tabs, ToastStack, createMoteEngine, type ToastItem } from 'maia-ui';
import { on, type Job } from '../api';
import { navigate, useRoute } from '../router';
import { ConfirmHost, RunLog } from '../ui/bits';
import { RouteErrorBoundary } from '../ui/RouteError';
import { FindHost } from '../../modules/find/FindHost';
import { StationSearch, StationSearchButton } from '../../modules/fetef/StationSearch';
// The viviv mark (direction A, Signal: the pass's default; no direction picked yet), from viviv-site's favicon.
const vivivMark = new URL('./viviv-mark.svg', import.meta.url).href;
import { useInbox } from '../pages/command/inbox/ApproveInbox';
import './station.css';

const CommandRoot = lazy(() => import('../pages/command/Root'));
// The pops (ozo's dock deck, every pop and the pops panel), on the Streams pages only: see StationPops.tsx.
const StationPops = lazy(() => import('./StationPops'));
const MOTES = createMoteEngine();

/** The Command center's places, as tabs. The ones a build leaves out simply show the main view. */
export const PLACES = [
  { value: '', label: 'Command' },
  { value: '/promo', label: 'Marketing' },
  { value: '/sites', label: 'Sites' },
  { value: '/health', label: 'Health' },
  { value: '/streams', label: 'Streams' },
  { value: '/scripts', label: 'Scripts' },
  { value: '/records', label: 'Records' },
  { value: '/timeline', label: 'Timeline' },
] as const;
type Place = (typeof PLACES)[number]['value'];
export const placeOf = (sub: string): Place => (PLACES.find((p) => p.value && sub.startsWith(p.value))?.value ?? '') as Place;
/** Where a nav event goes: Command center places stay here; any other ozo page opens ozo itself. */
export const navTarget = (to: string): { here: true; hash: string } | { here: false; url: string } => (to.startsWith('/command') ? { here: true, hash: to } : { here: false, url: `/#${to}` });

const TONE = { ok: 'neutral', warn: 'warn', error: 'error' } as const;
function Toasts() {
  const [list, setList] = useState<ToastItem[]>([]);
  useEffect(() => on((e) => { if (e.type === 'toast') setList((l) => [...l.slice(-3), { id: Date.now() + Math.random(), text: e.text, tone: TONE[e.tone ?? 'ok'] }]); }), []);
  return <ToastStack toasts={list} duration={5000} onDismiss={(id) => setList((l) => l.filter((x) => x.id !== id))} />;
}

function Runs() {
  const [job, setJob] = useState<Job | null>(null);
  useEffect(() => on((e) => { if (e.type === 'job') setJob(e.job); }), []);
  if (!job) return null;
  return (
    <GlassCard variant="panel" className="st-runs">
      <div className="st-runs-head"><b>{job.title}</b><PillButton size="sm" onClick={() => setJob(null)}>Close</PillButton></div>
      <RunLog job={job} />
    </GlassCard>
  );
}

/** The design-pass review inbox (design-pass `bun run inbox`, port 4377) on the same machine this page came from. */
export const picksUrl = (loc: { protocol: string; hostname: string } = location) => `${loc.protocol}//${loc.hostname}:4377/`;

/** Inside the Mac, iPhone and iPad apps (their user agent says so), the app's own tabs replace this header. */
export const inApp = (ua = typeof navigator === 'undefined' ? '' : navigator.userAgent) => ua.includes('viviv-command-station/');

/** The rail's count of what waits for his yes; it opens the Approve inbox at the top of the Command center. */
function ApproveChip() {
  const { v } = useInbox(60_000);
  if (!v) return null;
  return <PillButton size="sm" onClick={() => { navigate('/command'); setTimeout(() => document.getElementById('approve')?.scrollIntoView({ block: 'start' }), 80); }}>{`Approve (${v.count})`}</PillButton>;
}

export function StationApp() {
  const { sub } = useRoute();
  const embedded = inApp();
  // the stream monitor's small window shows the monitor alone: no header, no pops
  const bare = sub.startsWith('/streams/monitor');
  useEffect(() => on((e) => {
    if (e.type !== 'nav') return;
    const t = navTarget(e.to);
    if (t.here) navigate(t.hash); else window.open(t.url, '_blank');
  }), []);
  return (
    <EffectsProvider engine={MOTES}>
      <div className={`st-shell${embedded ? ' in-app' : ''}`}>
        {!embedded && !bare && <header className="st-head">
          <a className="st-brand" href="#/command" aria-label="starfield, home">
            <img src={vivivMark} alt="" width={26} height={26} />
            <span>starfield</span>
          </a>
          <nav className="st-tabs" aria-label="Command center places">
            <Tabs label="Command center places" value={placeOf(sub)} tabs={PLACES} onChange={(v) => navigate(`/command${v}`)} />
          </nav>
          <ApproveChip />
          <StationSearchButton />
          <LinkButton href={picksUrl()} variant="pill" size="sm" external>Design picks</LinkButton>
          <LinkButton href="/#/" variant="pill" size="sm" external>Open ozo</LinkButton>
        </header>}
        {embedded && !bare && <div className="st-rail"><ApproveChip /><StationSearchButton /></div>}
        <main className="st-main">
          <RouteErrorBoundary label="Command">
            <Suspense fallback={<p className="faint st-loading">Loading…</p>}><CommandRoot /></Suspense>
          </RouteErrorBoundary>
        </main>
      </div>
      {/* Pops load after Streams paints; an error here must not unmount the shell (shows-then-vanishes). */}
      {sub.startsWith('/streams') && !bare && (
        <RouteErrorBoundary label="Pops dock">
          <Suspense fallback={null}><StationPops page={`/command${sub.split('?')[0]}`} /></Suspense>
        </RouteErrorBoundary>
      )}
      <Runs />
      <StationSearch />
      <FindHost />
      <ConfirmHost />
      <Toasts />
    </EffectsProvider>
  );
}
