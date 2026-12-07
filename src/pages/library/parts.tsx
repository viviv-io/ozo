import { useEffect, useRef, useState } from 'react';
import { Play, TagChip, secs } from '../../ui/bits';
import { soundProps } from '../../ui/soundMenu';
import type { Sound } from './types';

export function SoundTile({ s, onTag, selected, onSelect }: { s: Sound; onTag: (t: string) => void; selected: boolean; onSelect: (s: Sound) => void }) {
  return (
    <div className="tile" {...soundProps(s)} style={selected ? { borderColor: '#8fb3ff' } : undefined} onClick={(e) => (e.metaKey || e.shiftKey) && onSelect(s)}>
      <div className="row"><Play path={s.path} title={s.name} /><span className="name" title={s.name}>{s.name}</span></div>
      <small className="faint">{[s.source, s.kind, s.bpm && `${s.bpm} bpm`, s.key, secs(s.seconds)].filter(Boolean).join(' · ')}</small>
      <div className="tags">{s.tags.slice(0, 5).map((t) => <TagChip key={t} tag={t} onClick={() => onTag(t)} />)}</div>
    </div>
  );
}

/** Groups with a heading each; the first 60 per group, then a "show all". */
export function Groups({ groups, render }: { groups: [string, Sound[]][]; render: (s: Sound) => React.ReactNode }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  return <>{groups.map(([g, list]) => (
    <div key={g}>
      <div className="group-head"><b>{g || 'none'}</b><span className="faint">{list.length}</span>
        {list.length > 60 && <button type="button" className="link" onClick={() => setOpen((o) => new Set(o.has(g) ? [...o].filter((x) => x !== g) : [...o, g]))}>{open.has(g) ? 'fewer' : 'show all'}</button>}</div>
      <div className="tiles">{(open.has(g) ? list : list.slice(0, 60)).map(render)}</div>
    </div>
  ))}</>;
}
export function groupBy(sounds: Sound[], key: (s: Sound) => string | string[], order?: (a: string, b: string) => number): [string, Sound[]][] {
  const m = new Map<string, Sound[]>();
  for (const s of sounds) for (const k of ([] as string[]).concat(key(s))) { if (!m.has(k)) m.set(k, []); m.get(k)!.push(s); }
  return [...m.entries()].sort(order ? (a, b) => order(a[0], b[0]) : (a, b) => b[1].length - a[1].length);
}

/** Waveform from /api/peaks, drawn when it scrolls into view. */
export function Wave({ path }: { path: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'wait' | 'ok' | 'none'>('wait');
  useEffect(() => {
    const c = ref.current!; let done = false;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting || done) return; done = true; io.disconnect();
      try {
        const r = await fetch(`/api/peaks?n=300&p=${encodeURIComponent(path)}`); if (!r.ok) throw 0;
        const { min, max } = await r.json() as { min: number[]; max: number[] };
        const w = (c.width = c.clientWidth * devicePixelRatio), h = (c.height = c.clientHeight * devicePixelRatio), g = c.getContext('2d')!;
        g.fillStyle = getComputedStyle(c).color; const n = max.length;
        for (let i = 0; i < n; i++) { const x = (i / n) * w, y0 = (1 - (max[i] + 1) / 2) * h, y1 = (1 - (min[i] + 1) / 2) * h; g.fillRect(x, y0, Math.max(1, w / n - 0.5), Math.max(1, y1 - y0)); }
        setState('ok');
      } catch { setState('none'); }
    });
    io.observe(c); return () => io.disconnect();
  }, [path]);
  return <canvas ref={ref} className="wave" title={state === 'none' ? 'no waveform for this format' : undefined} />;
}
