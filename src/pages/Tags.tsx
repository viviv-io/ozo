import { useMemo, useState } from 'react';
import { get, go, post, toast } from '../api';
import { Empty, Page, TagChip, confirm, promptText, setLooks, useLoad } from '../ui/bits';
import { contextProps } from '../ui/contextMenu';
import { GLYPH_NAMES } from '../ui/glyphs';
import { PillButton, SearchField, Tabs } from 'maia-ui';

interface TagRow { tag: string; raw: number; applied: number; sources: Record<string, number>; to: string | null; banned: boolean }
interface Fam { id: string; label: string; color: string }
interface Stat { tag: string; kept: number; dropped: number; score: number }

/** Tags and taste: the vocabulary with colour and glyph by family, reshaping through tags.py, and what you keep. */
export default function Tags() {
  const { data, reload, error } = useLoad(async () => { const t = await get('/api/tags'); setLooks(t.looks ?? {}); return t; });
  const taste = useLoad(() => get<{ decisions: { kept: number; dropped: number; said: number }; loves: Stat[]; avoids: Stat[]; all: Stat[] }>('/api/taste'));
  const [q, setQ] = useState(''), [tab, setTab] = useState<'list' | 'map' | 'taste' | 'fix'>('list');
  const tags: TagRow[] = data?.census?.tags ?? [];
  const fams: Fam[] = data?.families ?? [];
  const looks: Record<string, { color: string; glyph: string; family: string }> = data?.looks ?? {};
  const score = useMemo(() => Object.fromEntries((taste.data?.all ?? []).map((s) => [s.tag, s.score])), [taste.data]);
  const shown = tags.filter((t) => !q || t.tag.includes(q.toLowerCase()));
  const run = async (path: string, body: object, ok: string) => { try { await post(path, body); toast(ok); reload(); } catch (e) { toast((e as Error).message, 'error'); } };
  const menu = (t: string) => contextProps(() => [
    { items: [
      { id: 'filter', label: 'Show in Library', run: () => go(`/library?tag=${encodeURIComponent(t)}`) },
      { id: 'family', label: 'Set Family…', run: async () => { const f = await promptText({ title: `Family for ${t}`, input: { list: fams.map((x) => x.id), placeholder: fams.map((x) => x.id).join(', ') } }); if (f) run('/api/tags/look', { tag: t, look: { family: f } }, `${t} is ${f}`); } },
      { id: 'glyph', label: 'Set Glyph…', run: async () => { const g = await promptText({ title: `Glyph for ${t}`, input: { list: GLYPH_NAMES, placeholder: 'moon, saw, noise…' } }); if (g) run('/api/tags/look', { tag: t, look: { glyph: g } }, `Glyph set`); } },
      { id: 'color', label: 'Set Colour…', run: async () => { const c = await promptText({ title: `Colour for ${t}`, input: { placeholder: '#8fb3ff' } }); if (c) run('/api/tags/look', { tag: t, look: { color: c } }, 'Colour set'); } },
      { id: 'parent', label: 'Set Parent…', run: async () => { const p = await promptText({ title: `Parent of ${t}`, input: { list: tags.map((x) => x.tag) } }); if (p) run('/api/tags/look', { tag: t, look: { parent: p } }, `${t} under ${p}`); } },
    ] },
    { title: 'Reshape', items: [
      { id: 'merge', label: 'Merge Into…', run: async () => { const to = await promptText({ title: `Merge ${t} into`, input: { list: tags.map((x) => x.tag) } }); if (to && await confirm({ title: `Merge “${t}” into “${to}”?`, body: 'Every item tagged with it shows the other tag instead. Undo puts it back.', ok: 'Merge' })) run('/api/tags/merge', { tag: t, to, confirmed: true }, `Merged ${t} → ${to}`); } },
      { id: 'ban', label: 'Ban', danger: true, run: async () => { if (await confirm({ title: `Ban “${t}”?`, body: 'It disappears from every item and no model may suggest it. Undo puts it back.', ok: 'Ban', danger: true })) run('/api/tags/ban', { tag: t, confirmed: true }, `Banned ${t}`); } },
    ] },
  ], t);
  const chip = (t: string) => <span key={t} {...menu(t)} style={{ opacity: score[t] == null ? 0.85 : 0.45 + score[t] * 0.55, filter: score[t] > 0.6 ? 'drop-shadow(0 0 6px var(--tag))' : undefined }}><TagChip tag={t} onClick={() => go(`/library?tag=${encodeURIComponent(t)}`)} /></span>;
  return (
    <Page title="Tags and taste" line="Right-click a tag to filter, colour, glyph, merge or ban it. Every change goes into Staging/tags.json, is logged, and can be undone."
      actions={<><Tabs label="Tags view" value={tab} onChange={setTab} tabs={(['list', 'map', 'taste', 'fix'] as const).map((x) => ({ value: x, label: x === 'fix' ? 'Fixes' : x[0].toUpperCase() + x.slice(1) }))} />
        <PillButton onClick={() => run('/api/tags/undo', {}, 'Undone')}>Undo last</PillButton></>}>
      {error && <Empty>{error}</Empty>}
      {!data && !error && <Empty>Counting tags…</Empty>}
      {data && <div className="grid" style={{ marginBottom: 14 }}>
        <div className="card"><div className="stat">{data.census.applied.distinct}<small>tags on {data.census.tagged_items} of {data.census.items} items</small></div></div>
        <div className="card"><div className="stat">{data.overlay.bans.length} · {Object.keys(data.overlay.merges).length}<small>bans · merges</small></div></div>
        {taste.data && <div className="card"><div className="stat">{taste.data.decisions.kept} · {taste.data.decisions.dropped}<small>kept · thrown away (what the taste profile learns from), {taste.data.decisions.said} things said</small></div></div>}
      </div>}
      {data && tab === 'list' && <>
        <div style={{ maxWidth: 320, marginBottom: 'var(--form-gap)' }}><SearchField value={q} onChange={setQ} placeholder="Find a tag" label="Find a tag" /></div>
        <div className="scroll"><table className="table"><thead><tr><th>Tag</th><th>Items</th><th>Family</th><th>Sources</th><th>Taste</th></tr></thead><tbody>
          {shown.slice(0, 400).map((t) => (
            <tr key={t.tag} {...menu(t.tag)}><td><TagChip tag={t.tag} onClick={() => go(`/library?tag=${encodeURIComponent(t.tag)}`)} />{t.to && <span className="faint"> → {t.to}</span>}{t.banned && <span className="faint"> banned</span>}</td>
              <td>{t.applied}</td><td className="dim">{looks[t.tag]?.family ?? ''}</td><td className="dim">{Object.entries(t.sources).map(([k, v]) => `${k} ${v}`).join(', ')}</td>
              <td className="dim">{score[t.tag] != null ? `${Math.round(score[t.tag] * 100)}%` : ''}</td></tr>
          ))}</tbody></table></div>
      </>}
      {data && tab === 'map' && <div className="stack">
        <p className="dim" style={{ margin: 0 }}>Tags by family. Brighter and glowing: you tend to keep sounds with it.</p>
        {[...fams, { id: 'other', label: 'Other', color: '' }].map((f) => {
          const list = tags.filter((t) => (looks[t.tag]?.family ?? familyGuess(t.tag, fams, data.families)) === f.id).slice(0, 80);
          return list.length ? <div key={f.id} className="card"><h3>{f.label} <span className="faint">{list.length}</span></h3><div className="tags">{list.map((t) => chip(t.tag))}</div></div> : null;
        })}
      </div>}
      {tab === 'taste' && taste.data && <div className="cols">
        <div className="card"><h3>You keep</h3><div className="tags">{taste.data.loves.map((s) => <span key={s.tag} title={`kept ${s.kept}, thrown ${s.dropped}`}>{chip(s.tag)}</span>)}</div></div>
        <div className="card"><h3>You throw away</h3><div className="tags">{taste.data.avoids.map((s) => <span key={s.tag} title={`kept ${s.kept}, thrown ${s.dropped}`}>{chip(s.tag)}</span>)}</div></div>
      </div>}
      {data && tab === 'fix' && <div className="cols">
        <div className="card"><h3>Near duplicates</h3>{data.census.near_duplicates.slice(0, 40).map((d: { keep: string; fold: string; why: string; fold_count: number }) => (
          <div key={d.fold} className="row" style={{ marginBottom: 4 }}><TagChip tag={d.fold} /> → <TagChip tag={d.keep} /><span className="faint">{d.why}, {d.fold_count}</span>
            <PillButton size="sm" onClick={async () => { if (await confirm({ title: `Merge “${d.fold}” into “${d.keep}”?`, ok: 'Merge' })) run('/api/tags/merge', { tag: d.fold, to: d.keep, confirmed: true }, 'Merged'); }}>Merge</PillButton></div>))}</div>
        <div className="card"><h3>Too common to help</h3>{data.census.worst_offenders.map((w: { tag: string; scope: string; count: number; of: number }) => (
          <div key={w.tag + w.scope} className="row" style={{ marginBottom: 4 }}><TagChip tag={w.tag} /><span className="faint">{w.count} of {w.of} in {w.scope}</span></div>))}</div>
      </div>}
    </Page>
  );
}
function familyGuess(tag: string, fams: Fam[], all: { id: string; words: string[] }[]) { return all.find((f) => f.words.includes(tag))?.id ?? (fams.length ? 'other' : 'other'); }
