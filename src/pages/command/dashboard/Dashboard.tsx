// The Dashboard place (#/command/dashboard), design pass starfield-dashboard, A: Cockpit Grid. The owner assembles pops into
// their own cockpit so they need not dive into every page: every pop is the same shape (a count, three lines, Show More),
// drags to a new place (Alt+Arrow from the keyboard, maia-ui ReorderList), and is added from the pop gallery. Live Now
// floats over the page whenever anything is streaming or broadcasting. Nothing here changes anything; every number comes
// from a place that already reads it, and a source that cannot be read says so.
import { useEffect, useMemo, useState } from 'react';
import { Badge, GlyphMark, IconButton, PillButton, ReorderList, type GlyphPart } from 'maia-ui';
import { get } from '../../../api';
import { Page } from '../../../ui/bits';
import type { Overview as SitesOverview } from '../../../../modules/sites';
import type { Overview as BatonOverview } from '../../../../modules/baton';
import type { Counts } from '../../../../modules/voice-queue/model';
import type { StationStatus } from '../../../../modules/broadcast/types';
import type { Item as PreviewItem } from '../../../../modules/previews';
import { liveNowOf, parseCockpit, popsOf, STORE_KEY, type Feeds, type PopData, type PopId } from './cockpit';
import '../../command.css';
import './dashboard.css';

const P = (el: GlyphPart['el'], a: GlyphPart['a']): GlyphPart => ({ el, a });
const GLYPHS: Record<PopId | 'air' | 'x' | 'plus', GlyphPart[]> = {
  attention: [P('path', { d: 'M24 8 A10 10 0 0 1 34 18 V26 L38 33 H10 L14 26 V18 A10 10 0 0 1 24 8 Z' }), P('path', { d: 'M20 40 H28' })],
  deploys: [P('path', { d: 'M24 38 V12' }), P('path', { d: 'M14 22 L24 12 L34 22' }), P('path', { d: 'M12 41 H36' })],
  voice: [P('path', { d: 'M24 7 A5 5 0 0 1 29 12 V23 A5 5 0 0 1 19 23 V12 A5 5 0 0 1 24 7 Z' }), P('path', { d: 'M13 23 A11 11 0 0 0 35 23' }), P('path', { d: 'M24 34 V41' })],
  baton: [P('path', { d: 'M10 38 L38 10' }), P('circle', { cx: 14, cy: 34, r: 4 }), P('circle', { cx: 34, cy: 14, r: 4 })],
  agents: [P('circle', { cx: 24, cy: 17, r: 6 }), P('path', { d: 'M11 40 A13 11 0 0 1 37 40' })],
  health: [P('path', { d: 'M5 26 H15 L20 13 L27 37 L32 24 H43' })],
  previews: [P('path', { d: 'M5 24 C12 13 36 13 43 24 C36 35 12 35 5 24 Z' }), P('circle', { cx: 24, cy: 24, r: 5 })],
  broadcast: [P('circle', { cx: 24, cy: 24, r: 4 }), P('path', { d: 'M14 14 A14 14 0 0 0 14 34' }), P('path', { d: 'M34 14 A14 14 0 0 1 34 34' })],
  air: [P('circle', { cx: 24, cy: 24, r: 4 }), P('path', { d: 'M14 14 A14 14 0 0 0 14 34' }), P('path', { d: 'M34 14 A14 14 0 0 1 34 34' })],
  x: [P('path', { d: 'M13 13 L35 35 M35 13 L13 35' })],
  plus: [P('path', { d: 'M24 11 V37 M11 24 H37' })],
};
const g = (k: keyof typeof GLYPHS, size = 17, tint = 'currentColor') => <GlyphMark parts={GLYPHS[k]} size={size} tint={tint} look="line" />;
const TONE = { bad: 'error', warn: 'warn', ok: 'live', none: 'neutral' } as const;

function Pop({ p, open, onOpen, onRemove }: { p: PopData; open: boolean; onOpen: () => void; onRemove?: () => void }) {
  const lines = open ? [...p.lines, ...p.more] : p.lines;
  return (
    <section className="db-pop" aria-label={p.title}>
      <header className="db-row">
        {g(p.id, 17, 'var(--live, #7cf3ff)')}<h2><a href={p.href}>{p.title}</a></h2>
        {p.count !== null && <Badge tone={TONE[p.tone]} dot>{p.count.toLocaleString('en')}</Badge>}
        {onRemove && <IconButton aria-label={`Remove ${p.title}`} size="sm" onClick={onRemove}>{g('x', 13)}</IconButton>}
      </header>
      <ul className="db-lines">{lines.map((l, i) => <li key={`${i}-${l}`}>{l}</li>)}</ul>
      {p.more.length > 0 && <PillButton size="sm" className="db-more" onClick={onOpen}>{open ? 'Show Less' : `Show ${p.more.length} More`}</PillButton>}
    </section>
  );
}

function LiveNow({ station }: { station: StationStatus | null }) {
  const air = liveNowOf(station);
  const on = air.filter((a) => a.onAir);
  const [open, setOpen] = useState(() => on.length > 0 || (typeof matchMedia === 'function' && matchMedia('(min-width: 761px)').matches));
  if (!station) return null;
  return (
    <aside className="db-live" data-air={on.length ? '' : undefined} aria-label="Live Now">
      <button type="button" className="db-live-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        {g('air', 17, on.length ? 'var(--danger, #ff8fd6)' : 'currentColor')}<b>Live Now</b><Badge tone={on.length ? 'error' : 'neutral'} dot>{on.length ? `${on.length} on air` : 'nothing on air'}</Badge>
      </button>
      {open && (
        <>
          <ul className="db-air" aria-label="Streaming or broadcasting now">
            {air.length === 0 && <li className="faint db-none">No destination is set up.</li>}
            {air.map((a) => <li key={a.id}><span className="db-dot" data-on={a.onAir ? '' : undefined} /><b>{a.id}</b><span className="faint db-air-what">{a.what}</span><Badge tone={a.onAir ? 'error' : 'neutral'}>{a.onAir ? 'On Air' : 'Off'}</Badge></li>)}
          </ul>
          <p className="faint db-small">A screen share cannot be seen from this page, so it is not listed. This pop floats above the page while anything is on air.</p>
        </>
      )}
    </aside>
  );
}

export default function Dashboard() {
  const [f, setF] = useState<Feeds>({});
  const [ids, setIds] = useState<PopId[]>(() => parseCockpit(typeof localStorage === 'undefined' ? null : localStorage.getItem(STORE_KEY)));
  const [edit, setEdit] = useState(false), [open, setOpen] = useState<PopId | null>(null);
  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify(ids)); } catch { /* private mode */ } }, [ids]);
  useEffect(() => {
    let alive = true;
    const one = <K extends keyof Feeds>(k: K, p: Promise<Feeds[K]>) => p.then((v) => alive && setF((x) => ({ ...x, [k]: v })), () => alive && setF((x) => ({ ...x, [k]: null })));
    const read = () => {
      void one('sites', get<SitesOverview>('/api/sites'));
      void one('voice', get<Counts>('/api/voice-queue'));
      void one('baton', get<BatonOverview>('/api/baton'));
      void one('station', get<StationStatus>('/api/broadcast/status'));
      void one('previews', get<{ previews: PreviewItem[] }>('/api/previews').then((x) => x.previews));
    };
    read(); const t = setInterval(read, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const pops = useMemo(() => popsOf(f), [f]);
  const left = (Object.keys(pops) as PopId[]).filter((id) => !ids.includes(id));
  return (
    <div className="cc-page">
      <Page title="Dashboard" line={<>Your own cockpit: put the pops you want in one place, so you need not open every page. <a href="#/command">Back to the Command Center</a>.</>}
        actions={<PillButton size="sm" pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit Cockpit'}</PillButton>}>
        <div className="db-wrap" data-edit={edit ? '' : undefined}>
          {ids.length === 0 ? <p className="faint">The cockpit is empty. Press Edit Cockpit and add a pop.</p> : (
            <ReorderList label="Your cockpit" ids={ids} onReorder={(x) => setIds(x as PopId[])} nameOf={(id) => pops[id as PopId].title} className="db-cockpit"
              render={(id) => <Pop p={pops[id as PopId]} open={open === id} onOpen={() => setOpen(open === id ? null : (id as PopId))} onRemove={edit ? () => setIds(ids.filter((x) => x !== id)) : undefined} />} />
          )}
          {edit && (
            <section className="db-gallery" aria-label="Pop gallery">
              <h2 className="db-gh">Pop Gallery <span className="faint">{left.length} to add</span></h2>
              {left.length === 0 && <p className="faint db-small">Every pop is on your cockpit.</p>}
              {left.map((id) => <button key={id} type="button" className="db-gi" aria-label={`Add ${pops[id].title}`} onClick={() => setIds([...ids, id])}>{g(id, 16, 'var(--live, #7cf3ff)')}<span>{pops[id].title}</span><span className="db-plus">{g('plus', 13)}</span></button>)}
            </section>
          )}
        </div>
        <LiveNow station={f.station ?? null} />
      </Page>
    </div>
  );
}
