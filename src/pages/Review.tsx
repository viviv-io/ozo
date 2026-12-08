import { useEffect, useState } from 'react';
import '../flavour';
import { bus } from '../../modules/audio';
import { audioUrl, get, post } from '../api';
import { Empty, Play, TagChip, secs, setLooks } from '../ui/bits';
import { nudge } from '../ui/HoloLayer';
import { soundProps } from '../ui/soundMenu';
import { PillButton, toast, PageFrame, useLoad } from 'maia-ui';

interface Item { file: string; path: string; recipe?: string; seconds?: number; bpm?: number; key?: string; tags?: string[]; words?: string[]; listened: boolean; suggest?: { verdict: string; reason: string; by: string } }
interface Batch { section: string; batch: string; items: Item[] }
const full = (p: string) => `Staging/Glitch Review/${p}`;

/** Review: the same queue as review_server.py. Keep, Discard and Longer run the project's own logic. */
export default function Review() {
  const { data, loading, reload } = useLoad(() => get<Batch[]>('/api/review'));
  const [batch, setBatch] = useState(0), [busy, setBusy] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set());
  useEffect(() => { get('/api/tags').then((t) => setLooks(t.looks ?? {})).catch(() => {}); }, []);
  const b = data?.[batch];
  const act = async (it: Item, what: 'keep' | 'discard' | 'longer') => {
    setBusy(it.path);
    try { await post(`/api/review/${what}`, { path: it.path }); nudge(what); toast(`${what === 'keep' ? 'Kept' : what === 'discard' ? 'Discarded' : 'Made longer'}: ${it.file}`); if (what !== 'longer') setGone((g) => new Set([...g, it.path])); else reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
    setBusy('');
  };
  const play = (it: Item) => { bus.play(audioUrl(full(it.path)), it.file).catch(() => {}); post('/api/listened', { path: it.path }).catch(() => {}); };
  const items = (b?.items ?? []).filter((i) => !gone.has(i.path));
  return (
    <PageFrame title="Review" line="Resampled sounds waiting for your ear. Keep stages it, Discard moves it to _discarded (logged), Longer makes a 4–8 bar version.">
      {loading && <Empty>Loading…</Empty>}
      {data && !data.length && <Empty>Nothing waiting. Make some with the resample lab in Tools.</Empty>}
      {data && data.length > 0 && <div className="cols" style={{ gridTemplateColumns: '260px minmax(0,1fr)' }}>
        <div className="card stack" style={{ maxHeight: 'calc(100vh - 200px)', overflowY: 'auto' }}>
          {data.map((x, i) => (
            <PillButton key={x.section + x.batch} size="sm" pressed={i === batch} style={{ justifyContent: 'space-between' }} onClick={() => setBatch(i)}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.batch}</span><span className="faint">{x.items.length}{__OZO_AI__ && x.items.some((y) => y.suggest) ? ' ·' : ''}</span>
            </PillButton>
          ))}
        </div>
        <div className="stack">
          {items.map((it) => (
            <div key={it.path} className="card" {...soundProps({ id: `review:${it.path}`, path: full(it.path), name: it.file, tags: it.tags })} style={{ opacity: busy === it.path ? 0.5 : 1 }}>
              <div className="row">
                <Play path={full(it.path)} title={it.file} />
                <button type="button" className="link" onClick={() => play(it)} style={{ fontWeight: it.listened ? 400 : 600, color: 'var(--ink)' }}>{it.file}</button>
                <span className="faint">{[it.recipe, secs(it.seconds ?? null), it.bpm && `${it.bpm} bpm`, it.key].filter(Boolean).join(' · ')}</span>
                <span style={{ marginLeft: 'auto' }} className="row">
                  <PillButton size="sm" disabled={!!busy} onClick={() => act(it, 'keep')}>Keep</PillButton>
                  <PillButton size="sm" disabled={!!busy} onClick={() => act(it, 'longer')}>Longer</PillButton>
                  <PillButton size="sm" danger disabled={!!busy} onClick={() => act(it, 'discard')}>Discard</PillButton>
                </span>
              </div>
              <div className="tags" style={{ marginTop: 8 }}>{[...new Set([...(it.tags ?? []), ...(__OZO_AI__ ? it.words ?? [] : [])])].map((t) => <TagChip key={t} tag={t} />)}</div>
              {__OZO_AI__ && it.suggest && <p className="dim" style={{ margin: '8px 0 0', fontSize: 12.5 }}><b>Suggests {it.suggest.verdict}</b> ({it.suggest.by}): {it.suggest.reason}</p>}
            </div>
          ))}
          {b && !items.length && <Empty>This batch is done.</Empty>}
        </div>
      </div>}
    </PageFrame>
  );
}
