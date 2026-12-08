// ozo's Command route (#/command): ozo's own cheat sheet, plus the stream station's views that the station build
// carries: #/command/broadcast (the station's dashboard) and its card, and #/command/streams (the virtual streams).
// Everything else that used to live here (the Card Board, Approve inbox, Sites, Cloudflare, baton, the browser, the
// dashboard and the rest) is starfield's now, in viviv-io/starfield (web/). starfield imports these station views
// through ozo's package exports, so they live here once.
import { lazy, Suspense } from 'react';
import { EmptyState } from 'maia-ui';
import { useRoute } from '../../router';
import Command from '../Command';

// The station's dashboard and its card, and the virtual streams page: dev server and the station build only.
const BroadcastDash = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./BroadcastDash')) : null;
const BroadcastCard = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./BroadcastCard')) : null;
const Streams = __OZO_DEV__ || __OZO_STATION__ ? lazy(() => import('./streams/Streams')) : null;

export default function CommandRoot() {
  const { sub } = useRoute();
  if (Streams && sub.startsWith('/streams')) return <Suspense fallback={null}><Streams /></Suspense>;
  if (BroadcastDash && sub.startsWith('/broadcast')) return <Suspense fallback={null}><BroadcastDash /></Suspense>;
  const moved = __OZO_DEV__ ? <EmptyState title="The command center is starfield now">Its board, Approve inbox, Sites and the rest live in the starfield app.</EmptyState> : null;
  return <Command cards={<>{moved}{BroadcastCard && <Suspense fallback={null}><BroadcastCard /></Suspense>}</>} />;
}
