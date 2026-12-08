import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { bus } from '../../modules/audio';
import { CaptureMount } from '../../modules/capture/Mount';
import { get, post } from '../api';
import { useRoute } from '../router';
import { Empty, setLooks } from '../ui/bits';
import { clearSelection, onSelection, onSoundChanged, selection, setVocab, toggleSelect } from '../ui/soundMenu';
import { VIEWS } from './library/views';
import { TierSelect } from '../ui/tier';
import type { Sound } from './library/types';
import { PillButton, SearchField, TabPanel, Tabs, PageFrame, useLoad } from 'maia-ui';

/** bilib, the library builder (modules/library-builder): loaded only when opened. */
const StarterLibrary = lazy(() => import('../../modules/library-builder/StarterLibrary'));

/** The library: every sound from the sources you pick, one data model, many views. */
export default function Library() {
  const { qs } = useRoute();
  const [src, setSrc] = useState<string[]>(() => JSON.parse(localStorage.getItem('ozo.lib.src') ?? '["pool","staging","review","longform"]'));
  const [view, setView] = useState(() => localStorage.getItem('ozo.lib.view') ?? 'list');
  const [q, setQ] = useState(qs.get('q') ?? ''), [tag, setTag] = useState(qs.get('tag') ?? '');
  const [rights, setRights] = useState<Record<string, string>>({});
  const [, setSelN] = useState(0);
  const [build, setBuild] = useState(() => localStorage.getItem('ozo.lib.build') === '1');
  const { data, error, loading, reload } = useLoad(() => get<{ sources: { id: string; label: string }[]; sounds: Sound[] }>(`/api/sounds?sources=${src.join(',')}`), [src.join(',')]);
  useEffect(() => { localStorage.setItem('ozo.lib.src', JSON.stringify(src)); localStorage.setItem('ozo.lib.view', view); }, [src, view]);
  useEffect(() => { onSoundChanged(reload); get('/api/tags').then((t) => { setLooks(t.looks ?? {}); setVocab((t.census?.tags ?? []).map((x: { tag: string }) => x.tag)); }).catch(() => {}); return onSelection(() => setSelN((n) => n + 1)); }, []);
  const shown = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (data?.sounds ?? []).filter((s) => (!tag || s.tags.includes(tag)) && terms.every((t) => `${s.name} ${s.source} ${s.kind} ${s.tags.join(' ')} ${s.key}`.toLowerCase().includes(t)));
  }, [data, q, tag]);
  const v = VIEWS.find((x) => x.id === view) ?? VIEWS[0];
  // Rights only for what's on screen (credits.py per file is not free): the first 300.
  useEffect(() => {
    if (!v.needsRights && view !== 'list') return;
    const need = shown.slice(0, 300).map((s) => s.path).filter((p) => !(p in rights) && !p.startsWith('root:'));
    if (!need.length) return;
    post<Record<string, { rights: string }>>('/api/credits', { paths: need }).then((r) => setRights((x) => ({ ...x, ...Object.fromEntries(Object.entries(r).map(([k, c]) => [k, c.rights])) }))).catch(() => {});
  }, [shown, view]);
  const sel = new Set(selection().map((s) => s.path));
  // An empty library opens the builder by itself: a new user starts there.
  const showBuild = build || (!!data && !loading && data.sounds.length === 0);
  const toggleBuild = () => { localStorage.setItem('ozo.lib.build', showBuild ? '0' : '1'); setBuild(!showBuild); };
  return (
    <PageFrame title="Library" line="Every sound in one list. Right-click a sound for credit, rights, tags, smear, meld and staging. ⌘-click to select up to four for a meld."
      actions={<><PillButton size="sm" pressed={showBuild} onClick={toggleBuild}>Build a library</PillButton>{sel.size > 0 && <><span className="dim">{sel.size} selected</span><a className="outline-pill btn-md" href={`#/meld?${selection().map((s) => `f=${encodeURIComponent(s.path)}`).join('&')}`}>Meld</a><PillButton size="sm" onClick={clearSelection}>Clear</PillButton></>}</>}>
      {showBuild && <Suspense fallback={<Empty>Loading the builder…</Empty>}><StarterLibrary /></Suspense>}
      <div className="card stack" style={{ marginBottom: 14 }}>
        <div className="row">{data?.sources.map((s) => (
          <PillButton key={s.id} size="sm" pressed={src.includes(s.id)} onClick={() => setSrc(src.includes(s.id) ? src.filter((x) => x !== s.id) : [...src, s.id])}>{s.label}</PillButton>
        ))}</div>
        <div className="row">
          <span style={{ flex: '1 1 260px', maxWidth: 340 }}><SearchField value={q} onChange={setQ} placeholder="Search names, packs, tags, keys" label="Search the library" /></span>
          {tag && <PillButton size="sm" pressed onClick={() => setTag('')}>tag: {tag} ✕</PillButton>}
          <Tabs id="library-view" label="View" value={view} onChange={setView} tabs={VIEWS.map((x) => ({ value: x.id, label: x.label }))} />
          <TierSelect /><span className="faint">{loading ? 'Loading…' : `${shown.length} of ${data?.sounds.length ?? 0}`}</span>
        </div>
      </div>
      {error && <Empty>{error}</Empty>}
      {data && <TabPanel id="library-view" value={v.id}>{shown.length ? <v.View sounds={shown} rights={rights} onTag={setTag} selected={sel} onSelect={(s) => toggleSelect(s)} /> : <Empty>Nothing matches. Add a source above or clear the search.</Empty>}</TabPanel>}
      <CaptureMount tool="player" name="Player" nodes={() => bus.analyserNode} />
    </PageFrame>
  );
}
