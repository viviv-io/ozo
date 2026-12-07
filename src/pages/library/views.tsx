// The library's views. Each is small and plain; more can be added here without touching the page.
import { useMemo, useState } from 'react';
import { Play, TagChip, secs } from '../../ui/bits';
import { soundProps } from '../../ui/soundMenu';
import { Groups, SoundTile, Wave, groupBy } from './parts';
import type { LibraryView, Sound, ViewProps } from './types';
import { EmptyState, PillButton } from 'maia-ui';

const tile = (p: ViewProps) => (s: Sound) => <SoundTile key={s.id} s={s} onTag={p.onTag} selected={p.selected.has(s.path)} onSelect={p.onSelect} />;

function ListView({ sounds, onTag, selected, onSelect, rights }: ViewProps) {
  const [sort, setSort] = useState<{ k: keyof Sound; d: 1 | -1 }>({ k: 'name', d: 1 });
  const [n, setN] = useState(300);
  const rows = useMemo(() => [...sounds].sort((a, b) => {
    const x = a[sort.k] ?? '', y = b[sort.k] ?? '';
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.d;
  }), [sounds, sort]);
  const th = (k: keyof Sound, label: string) => <th onClick={() => setSort({ k, d: sort.k === k ? (sort.d === 1 ? -1 : 1) : 1 })}>{label}{sort.k === k ? (sort.d === 1 ? ' ↑' : ' ↓') : ''}</th>;
  return (
    <div className="scroll" onScroll={(e) => { const t = e.currentTarget; if (t.scrollTop + t.clientHeight > t.scrollHeight - 400) setN((x) => x + 300); }}>
      <table className="table">
        <thead><tr><th />{th('name', 'Name')}{th('pool', 'Pool')}{th('source', 'Source')}{th('kind', 'Kind')}{th('bpm', 'BPM')}{th('key', 'Key')}{th('seconds', 'Length')}<th>Tags</th>{th('status', 'Status')}<th>Rights</th></tr></thead>
        <tbody>{rows.slice(0, n).map((s) => (
          <tr key={s.id} className={selected.has(s.path) ? 'sel' : ''} {...soundProps(s)} onClick={(e) => (e.metaKey || e.shiftKey) && onSelect(s)}>
            <td><Play path={s.path} title={s.name} /></td>
            <td className="name" title={s.path}>{s.name}</td><td className="dim">{s.pool}</td><td className="dim name">{s.source}</td><td className="dim kind" title={s.kind}>{s.kind}</td>
            <td>{s.bpm ?? ''}</td><td>{s.key}</td><td className="dim">{secs(s.seconds)}</td>
            <td><div className="tags">{s.tags.slice(0, 3).map((t) => <TagChip key={t} tag={t} compact={false} onClick={() => onTag(t)} />)}</div></td>
            <td className="dim">{s.status}</td><td className="dim">{rights[s.path] ?? ''}</td>
          </tr>
        ))}</tbody>
      </table>
      {rows.length > n && <EmptyState compact>Scroll for more ({rows.length - n} left).</EmptyState>}
    </div>
  );
}

const grouped = (key: (s: Sound) => string | string[], order?: (a: string, b: string) => number) => (p: ViewProps) => <Groups groups={groupBy(p.sounds, key, order)} render={tile(p)} />;
const bpmBand = (b: number | null) => (b == null ? 'no tempo' : `${Math.floor(b / 10) * 10}–${Math.floor(b / 10) * 10 + 9} bpm`);

function WaveView({ sounds }: ViewProps) {
  const [n, setN] = useState(60);
  return (
    <div className="card">
      {sounds.slice(0, n).map((s) => (
        <div key={s.id} className="wave-row" {...soundProps(s)}><Play path={s.path} title={s.name} /><span className="name" title={s.path} style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span><Wave path={s.path} /></div>
      ))}
      {sounds.length > n && <PillButton size="sm" onClick={() => setN(n + 60)}>More ({sounds.length - n} left)</PillButton>}
    </div>
  );
}

export const VIEWS: LibraryView[] = [
  { id: 'list', label: 'List', View: ListView },
  { id: 'grid', label: 'Grid', View: (p) => <div className="tiles">{p.sounds.slice(0, 400).map(tile(p))}</div> },
  { id: 'pool', label: 'By pool', View: grouped((s) => s.pool) },
  { id: 'source', label: 'By pack or source', View: grouped((s) => s.source || 'unknown') },
  { id: 'rights', label: 'By rights', needsRights: true, View: (p) => <Groups groups={groupBy(p.sounds, (s) => p.rights[s.path] ?? 'not checked yet')} render={tile(p)} /> },
  { id: 'tag', label: 'By tag', View: grouped((s) => (s.tags.length ? s.tags.slice(0, 6) : ['untagged'])) },
  { id: 'keytempo', label: 'By key and tempo', View: (p) => <Groups groups={groupBy(p.sounds, (s) => `${s.key || 'no key'} · ${bpmBand(s.bpm)}`, (a, b) => a.localeCompare(b, undefined, { numeric: true }))} render={tile(p)} /> },
  { id: 'timeline', label: 'By date', View: grouped((s) => (s.added ? s.added.slice(0, 7) : 'undated'), (a, b) => b.localeCompare(a)) },
  { id: 'wave', label: 'Waveforms', View: WaveView },
];
