import { routeIndex } from '../routeIndex';
import { useRoute } from '../router';
import { Page } from '../ui/bits';

/** A route and nav slot kept for a tool that isn't built yet. */
export default function Soon() {
  const { path } = useRoute();
  const r = routeIndex.list.find((x) => x.path === path);
  return (
    <Page title={r?.title ?? 'Coming'} line={r?.line}>
      <div className="card">
        <p className="dim" style={{ margin: 0 }}>{path === '/generate'
          ? 'Generate will play on endlessly from a set of sources you choose, and only from sources whose rights allow it (yours, licensed for use, shareable). The slot is here; the page comes later.'
          : 'This page isn’t available yet.'}</p>
      </div>
    </Page>
  );
}
