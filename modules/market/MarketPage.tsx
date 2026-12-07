// The Marketplace page (#/market): every plugin in the generated first-party catalog (catalog.gen.json, written by
// `bun run market` from the code's own descriptors), with search, filters by kind, family and tag, and a detail panel.
// No network: the catalog ships inside the page. No install flow, accounts or payments yet (the plan Parcel
// `plugin-marketplace` lists what waits on the owner). maia-ui controls only; dark only; Reduce Motion respected.
import { useMemo } from 'react';
import { Chip, ChipRow, Eyebrow, Note, SearchField, Segmented, Select, TileGrid } from 'maia-ui';
import { navigate, replaceRoute, useRoute } from '../../src/router';
import { openPop } from '../pops/registry';
import raw from './catalog.gen.json';
import { DEFAULT_LOOK, MarketCard, MarketDetail, cardLabel } from './MarketCard';
import type { Catalog, Kind } from './manifest';
import { facets, filterCatalog } from './search';
import './market.css';

const CATALOG = raw as unknown as Catalog;
const KIND_OPTIONS: { value: Kind | 'all'; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'engine', label: 'Engines' }, { value: 'effect', label: 'Effects' }, { value: 'pop', label: 'Pops' },
];
const TOP_TAGS = 14;

export default function MarketPage() {
  const { sub, qs } = useRoute();
  const q = qs.get('q') ?? '';
  const kind = (qs.get('kind') as Kind | 'all' | null) ?? 'all';
  const family = qs.get('family') ?? '';
  const tag = qs.get('tag') ?? '';
  const picked = sub.replace(/^\//, '') || null;

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(qs);
    for (const [k, v] of Object.entries(patch)) { if (v && v !== 'all') next.set(k, v); else next.delete(k); }
    const s = next.toString();
    replaceRoute(`/market${picked ? `/${picked}` : ''}${s ? `?${s}` : ''}`);
    dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const pick = (id: string) => { const s = qs.toString(); replaceRoute(`/market/${id}${s ? `?${s}` : ''}`); dispatchEvent(new HashChangeEvent('hashchange')); };

  const byKind = useMemo(() => filterCatalog(CATALOG.items, { kind }), [kind]);
  const f = useMemo(() => facets(byKind), [byKind]);
  const shown = useMemo(() => filterCatalog(CATALOG.items, { q, kind, family: family || undefined, tag: tag || undefined }), [q, kind, family, tag]);
  const current = CATALOG.items.find((m) => m.id === picked) ?? shown[0] ?? null;

  return (
    <div className="market" data-look={DEFAULT_LOOK}>
      <header className="market-head">
        <Eyebrow>sukus · ozo plugins</Eyebrow>
        <h1>Marketplace</h1>
        <p className="market-lead">Every engine, effect and pop in ozo, described by one manifest each: its params, presets, ports, credits and what it may use. All of them are built in. Plugins from others come later.</p>
      </header>
      <div className="market-bar">
        <SearchField value={q} onChange={(v) => set({ q: v })} placeholder="Search names, tags, presets" label="Search plugins" />
        <Segmented label="Kind" value={kind} options={KIND_OPTIONS} onChange={(v) => set({ kind: v, family: '', tag: '' })} />
        <Select label="Family" value={family} onChange={(v) => set({ family: v })}
          options={[{ value: '', label: 'Every family' }, ...f.families.map((x) => ({ value: x.value, label: `${x.value} (${x.count})` }))]} />
      </div>
      <ChipRow>
        {f.tags.slice(0, TOP_TAGS).map((t) => <Chip key={t.value} label={t.value} count={t.count} active={tag === t.value} onClick={() => set({ tag: tag === t.value ? '' : t.value })} />)}
      </ChipRow>
      <p className="market-count" aria-live="polite">{shown.length} of {CATALOG.items.length} plugins</p>
      <div className="market-body">
        <TileGrid label="Plugins" items={shown} itemKey={(m) => m.id} itemLabel={cardLabel} value={current?.id ?? null} onPick={pick}
          minWidth={DEFAULT_LOOK === 'a' ? 420 : DEFAULT_LOOK === 'c' ? 190 : 240} className="market-grid"
          render={(m) => <MarketCard m={m} />} empty="No plugins match. Clear the search or a filter." />
        <aside className="market-side">
          {current ? <MarketDetail m={current} onOpenPop={openPop} onOpenRoute={(r) => navigate(r.replace(/^#/, ''))} /> : <Note>Pick a plugin to see its details.</Note>}
        </aside>
      </div>
    </div>
  );
}
