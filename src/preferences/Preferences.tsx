// ozo Preferences (7 Dec 2026): one place for how ozo looks and behaves on this machine. Sections come from
// ./sections.ts (Look and feel first; Audio and MIDI reserved for its own agent). #/preferences/<section>.
import { Suspense, useSyncExternalStore } from 'react';
import { EmptyState, PickList } from 'maia-ui';
import { Page } from '../ui/bits';
import { navigate, useRoute } from '../router';
import { DEFAULT_SECTION, preferencesSections, subscribePreferences } from './sections';
import './preferences.css';

let snap = preferencesSections();
const sub = (f: () => void) => subscribePreferences(() => { snap = preferencesSections(); f(); });

export default function Preferences() {
  const sections = useSyncExternalStore(sub, () => snap, () => snap);
  const { sub: rest } = useRoute();
  const want = rest.replace(/^\//, '').split('/')[0] || DEFAULT_SECTION;
  const cur = sections.find((s) => s.id === want) ?? sections[0];
  const Body = cur?.page;
  return (
    <Page title="Preferences" line="How ozo looks and behaves on this machine. ⌘, opens this page in the ozo app (⌥⌘, in a browser).">
      <div className="prefs">
        <nav className="card prefs-nav" aria-label="Preferences sections">
          <PickList label="Preferences sections" value={cur?.id} onPick={(id) => navigate(`/preferences/${id}`)}
            items={sections.map((s) => ({ id: s.id, label: s.title, meta: s.page ? undefined : 'soon' }))} />
        </nav>
        <section className="prefs-body" aria-label={cur?.title}>
          {cur && <header className="prefs-head"><h2>{cur.title}</h2><p className="dim">{cur.line}</p></header>}
          {Body ? <Suspense fallback={<EmptyState compact>Loading…</EmptyState>}><Body /></Suspense>
            : <EmptyState compact>{cur?.soon ?? 'Nothing here yet.'}</EmptyState>}
        </section>
      </div>
    </Page>
  );
}
