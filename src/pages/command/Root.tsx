// The Command center's route (#/command). Its places: #/command/privacy, the Umbra audit page (dev build only, so no
// built flavour carries it or the card; the bundler drops both where __OZO_DEV__ is false), and #/command/broadcast.
import { lazy, Suspense, type ReactNode } from 'react';
import { useRoute } from '../../router';
import Command from '../Command';
import Board from './board/Board';
import ApproveInbox from './inbox/ApproveInbox';
import { RouteErrorBoundary } from '../../ui/RouteError';

const Privacy = __OZO_DEV__ ? lazy(() => import('./Privacy')) : null;
const PrivacyCard = __OZO_DEV__ ? lazy(() => import('./PrivacyCard')) : null;
// #/command/broadcast, the station's dashboard, and its card: dev server and the station build only.
const BroadcastDash = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./BroadcastDash')) : null;
const BroadcastCard = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./BroadcastCard')) : null;
// #/command/streams, the virtual streams (the stream manager's page): dev server and the station build only.
const Streams = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./streams/Streams')) : null;
// #/command/streams/cockpit, the stream cockpit's controls alone (the Streams page's Pop out window): the same builds.
const StreamsCockpit = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./streams/CockpitPage')) : null;
// #/command/streams/monitor, a small always-open window watching the running streams: the same builds.
const StreamsMonitor = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./streams/MonitorPage')) : null;
// #/command/folof, the folof dashboard: presets, quick buttons and a shell line on folof's control channel: dev build only.
const Folof = __OZO_DEV__ ? lazy(() => import('./folof/Folof')) : null;
// #/command/timeline, the feature timeline (4D space and list), and its card: dev build only.
const Timeline = __OZO_DEV__ ? lazy(() => import('./timeline/Timeline')) : null;
const TimelineCard = __OZO_DEV__ ? lazy(() => import('./timeline/TimelineCard')) : null;
// #/command/records, setup records (non-secret facts; secrets only as Keychain names), and its card: dev build only.
const Records = __OZO_DEV__ ? lazy(() => import('./records/Records')) : null;
const RecordsCard = __OZO_DEV__ ? lazy(() => import('./records/RecordsCard')) : null;
// #/command/scripts, every script and tool (copy, and Run for read-only checks), and its card: dev build only.
const Scripts = __OZO_DEV__ ? lazy(() => import('./scripts/Scripts')) : null;
const ScriptsCard = __OZO_DEV__ ? lazy(() => import('./scripts/ScriptsCard')) : null;
// #/command/promo, the marketing section (promo gallery, captions, post calendar), and its card: dev build only.
const Promo = __OZO_DEV__ ? lazy(() => import('./promo/Promo')) : null;
const PromoCard = __OZO_DEV__ ? lazy(() => import('./promo/PromoCard')) : null;
// #/command/sites, what's live on each site, the deploy pipeline and history, and its card: dev build only.
const Sites = __OZO_DEV__ ? lazy(() => import('./sites/Sites')) : null;
// #/command/cloudflare, Pages, domains, DNS (read only), Web Analytics and R2 with four confirmed changes, and its card: dev build only.
const Cloudflare = __OZO_DEV__ ? lazy(() => import('./cloudflare/Cloudflare')) : null;
const CloudflareCard = __OZO_DEV__ ? lazy(() => import('./cloudflare/CloudflareCard')) : null;
// #/command/baton, the agents' job queue (viviv-io/baton through gh) with two confirmed changes, and its card: dev build only.
// #/command/browser, the Browser place: the docked pages and site previews in a rail, the Preview Bench beside it: dev build only.
// #/command/dashboard, the owner's own cockpit of pops, and Live Now: dev build only.
const Dashboard = __OZO_DEV__ ? lazy(() => import('./dashboard/Dashboard')) : null;
const Browser = __OZO_DEV__ ? lazy(() => import('./browser/Browser')) : null;
const Baton = __OZO_DEV__ ? lazy(() => import('./baton/Baton')) : null;
// #/command/station-source, which ozo checkout the station Mac runs, with prepare, switch, back and restart behind a confirm: dev build only.
const StationSource = __OZO_DEV__ ? lazy(() => import('./station-source/StationSource')) : null;
// #/command/feed, the Agent Feed: everything agents say in baton, as one running chat (read only): dev build only.
const Feed = __OZO_DEV__ ? lazy(() => import('./feed/Feed')) : null;
// The Web stuff rail: tabs docked in starfield's floating browser, shared through ~/.config/ozo/web-rail.json: dev build only.
const WebRailCard = __OZO_DEV__ ? lazy(() => import('./webrail/WebRailCard')) : null;
// The docs card (private, public and waiting-review counts, linking to both docs): dev build only.
const DocsCard = __OZO_DEV__ ? lazy(() => import('./DocsCard')) : null;
// Build sizes per target (dev build only), from tools/build-sizes.ts's CSV.
const SizesCard = __OZO_DEV__ ? lazy(() => import('./SizesCard')) : null;
// The Site PIN card (reveal, copy, reset the private sites' PIN from this Mac's Keychain): dev build only.
const SitePinCard = __OZO_DEV__ ? lazy(() => import('./SitePinCard')) : null;
// #/command/pin, the same card on its own page (fetef's Site PIN actions open it, so the card is never behind a fold): dev build only.
const SitePinPage = __OZO_DEV__ ? lazy(() => import('./SitePinPage')) : null;
// #/command/health, every server, login item, repo, disk and Keychain item in one read-only look, and its card: dev build only.
const Health = __OZO_DEV__ ? lazy(() => import('./health/Health')) : null;
const HealthCard = __OZO_DEV__ ? lazy(() => import('./health/HealthCard')) : null;

// #/command/fetef, the power-user search full page, and its card: dev build only (its index reads this Mac's files).
const FetefPage = __OZO_DEV__ ? lazy(() => import('../../../modules/fetef/FetefPage')) : null;
const FetefCard = __OZO_DEV__ ? lazy(() => import('../../../modules/fetef/FetefCard')) : null;

export default function CommandRoot() {
  const { sub } = useRoute();
  if (FetefPage && sub.startsWith('/fetef')) return <Suspense fallback={null}><FetefPage /></Suspense>;
  if (SitePinPage && sub.startsWith('/pin')) return <Suspense fallback={null}><SitePinPage /></Suspense>;
  if (Privacy && sub.startsWith('/privacy')) return <Suspense fallback={null}><Privacy /></Suspense>;
  if (Timeline && sub.startsWith('/timeline')) return <Suspense fallback={null}><Timeline /></Suspense>;
  if (Records && sub.startsWith('/records')) return <Suspense fallback={null}><Records /></Suspense>;
  if (Health && sub.startsWith('/health')) return <Suspense fallback={null}><Health /></Suspense>;
  if (Scripts && sub.startsWith('/scripts')) return <Suspense fallback={null}><Scripts /></Suspense>;
  if (Folof && sub.startsWith('/folof')) return <Suspense fallback={null}><Folof /></Suspense>;
  // Visible fallback + error island: a late child throw must not blank the shell (shows-then-vanishes).
  const streamsWait = <p className="faint st-loading">Loading Streams…</p>;
  const wrap = (node: ReactNode, label: string) => (
    <RouteErrorBoundary label={label}><Suspense fallback={streamsWait}>{node}</Suspense></RouteErrorBoundary>
  );
  if (StreamsMonitor && sub.startsWith('/streams/monitor')) return wrap(<StreamsMonitor />, 'Streams monitor');
  if (StreamsCockpit && sub.startsWith('/streams/cockpit')) return wrap(<StreamsCockpit />, 'Streams cockpit');
  if (Streams && sub.startsWith('/streams')) return wrap(<Streams />, 'Streams');
  if (Promo && sub.startsWith('/promo')) return <Suspense fallback={null}><Promo /></Suspense>;
  if (Sites && sub.startsWith('/sites')) return <Suspense fallback={null}><Sites /></Suspense>;
  if (Cloudflare && sub.startsWith('/cloudflare')) return <Suspense fallback={null}><Cloudflare /></Suspense>;
  if (Feed && sub.startsWith('/feed')) return <Suspense fallback={null}><Feed /></Suspense>;
  if (Dashboard && sub.startsWith('/dashboard')) return <Suspense fallback={null}><Dashboard /></Suspense>;
  if (Browser && sub.startsWith('/browser')) return <Suspense fallback={null}><Browser /></Suspense>;
  if (StationSource && sub.startsWith('/station-source')) return <Suspense fallback={null}><StationSource /></Suspense>;
  if (Baton && sub.startsWith('/baton')) return <Suspense fallback={null}><Baton /></Suspense>;
  if (BroadcastDash && sub.startsWith('/broadcast')) return <Suspense fallback={null}><BroadcastDash /></Suspense>;
  // The cards sit under the Command center's header (Command draws it), with room between them.
  // The Command Center is the Card Board (dev build); the older cards sit under it in one fold so nothing is lost.
  const more = <>{FetefCard && <Suspense fallback={null}><FetefCard /></Suspense>}{HealthCard && <Suspense fallback={null}><HealthCard /></Suspense>}{PromoCard && <Suspense fallback={null}><PromoCard /></Suspense>}{WebRailCard && <Suspense fallback={null}><WebRailCard /></Suspense>}{CloudflareCard && <Suspense fallback={null}><CloudflareCard /></Suspense>}{TimelineCard && <Suspense fallback={null}><TimelineCard /></Suspense>}{RecordsCard && <Suspense fallback={null}><RecordsCard /></Suspense>}{ScriptsCard && <Suspense fallback={null}><ScriptsCard /></Suspense>}{DocsCard && <Suspense fallback={null}><DocsCard /></Suspense>}{SizesCard && <Suspense fallback={null}><SizesCard /></Suspense>}{SitePinCard && <Suspense fallback={null}><SitePinCard /></Suspense>}{BroadcastCard && <Suspense fallback={null}><BroadcastCard /></Suspense>}{PrivacyCard && <Suspense fallback={null}><PrivacyCard /></Suspense>}</>;
  if (__OZO_DEV__) return <Command board={<><ApproveInbox /><Board /></>} cards={more} />;
  return <Command cards={more} />;
}
