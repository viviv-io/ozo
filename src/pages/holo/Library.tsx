// Library: every look in Holo's library as a live thumbnail. One WebGL context draws them all, a few per frame, and
// only the ones on screen (the rest are freed); with Reduce Motion they redraw twice a second.
// Hover (or keyboard focus) plays a card at full rate, easing up and back down; after a short hover the background
// behind ozo melds to that look too, and melds back when you leave. Previews never touch the history: only clicks do.
// Search, family and favourites live in the address (#/holo/library?q=&fam=&fav=1), replaced as you type, so Back
// from a look comes back to the same grid; the scroll position is kept for the visit.
import { useEffect, useReducer, useRef, useState } from 'react';
import { Badge, BrandMark, Chip, ChipRow, EmptyState, IconButton, PillButton, SearchField, Segmented, StarIcon, Toggle } from 'maia-ui';
import { FeatureBus, FAMILIES, MARK_SVG, Thumbs, creditLine, isOurs, list, originOf, type VisualiserDef } from 'holo-arsenal';
import { toast } from '../../api';
import { replaceRoute } from '../../router';
import { motionQuery } from '../../ui/comfort';
import { OzoFeed, arsenal, holoSource, loseContext, plainText, prefs, previewHoloSource, savedSource, setHoloSource } from '../../ui/arsenal';

const FAMILY_LABEL: Record<string, string> = { all: 'All', holo: 'Holo', classic: 'Classics', genre: 'Genre', quark: 'Quark', module: 'WASM/JS', 'shader-lab': 'Shader Lab', iris: 'Iris' };
const FAMILY_OPTIONS = ['all', ...FAMILIES].map((f) => ({ value: f, label: FAMILY_LABEL[f] ?? f }));
/** Thumbnails drawn per frame, however many are on screen. */
const PER_FRAME = 4;
/** Hover this long before the background follows; leave a card this long (not onto another) before it melds back. */
const HOVER_MS = 250, LEAVE_MS = 350;
const SCROLL_KEY = 'ozo.holo.libraryScroll';

const MARK_URL = `data:image/svg+xml,${encodeURIComponent(MARK_SVG)}`;

/** An original look: the viviv wordmark and "original" in an outline pill, in viviv's ecto blue. */
export function OursBadge() {
  return <Badge variant="outline" color="var(--viviv-ecto)" title="Original, viviv"><BrandMark src={MARK_URL} label="viviv" size="1em" aspect={39 / 14.5} />original</Badge>;
}

export function LicenceBadge({ def }: { def: Pick<VisualiserDef, 'id' | 'name' | 'origin'> }) {
  const o = originOf(def);
  if (!o) return <Badge tone="warn">no credit</Badge>;
  return isOurs(o) ? <OursBadge /> : <Badge title={`${o.status}, ${o.licence}`}>{o.licence} · {o.status}</Badge>;
}

/** The background side of a hover preview: melds within the library runtime, or brings it up over the Holo engine. */
const background = {
  show(id: string) {
    if (savedSource().kind === 'iris' && holoSource().kind === 'iris') previewHoloSource({ kind: 'look', id });
    else arsenal()?.previewLook(id);
  },
  end() {
    if (savedSource().kind === 'iris') { if (holoSource().kind !== 'iris') previewHoloSource(null); }
    else arsenal()?.endPreview();
  },
};

export function Library({ qs, onWatch }: { qs: URLSearchParams; onWatch: (id: string) => void }) {
  const [q, setQ] = useState(() => qs.get('q') ?? '');
  const [family, setFamily] = useState<string>(() => qs.get('fam') ?? prefs.get('ozo.family', 'all'));
  const [favOnly, setFavOnly] = useState<boolean>(() => (qs.has('fav') ? qs.get('fav') === '1' : prefs.get('ozo.favOnly', false)));
  const [hoverOn, setHoverOn] = useState<boolean>(() => prefs.get('ozo.hoverPreview', true));
  const [reduce, setReduce] = useState(() => motionQuery().matches);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [thumbs, setThumbs] = useState<Thumbs | null>(null);
  const [failed, setFailed] = useState('');
  const focusRef = useRef<HTMLCanvasElement | null>(null);

  // the address follows the filters without new history entries
  useEffect(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (family !== 'all') p.set('fam', family);
    if (favOnly) p.set('fav', '1');
    const s = p.toString();
    replaceRoute(`/holo/library${s ? '?' + s : ''}`);
  }, [q, family, favOnly]);

  useEffect(() => {
    let t: Thumbs;
    try { t = new Thumbs(320, 180); } catch (e) { setFailed(String(e)); return; }
    t.perFrame = PER_FRAME;
    const fb = new FeatureBus(), feed = new OzoFeed(fb);
    const mq = motionQuery();
    const onMq = () => setReduce(mq.matches);
    mq.addEventListener('change', onMq);
    fb.setCalm(1);
    let raf = 0, last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      fb.setReduce(mq.matches);
      const turn = !mq.matches || now - last >= 500; // Reduce Motion: the grid at 2 a second, a hovered card still live
      if (!turn && !focusRef.current) return;
      if (turn) last = now;
      feed.step(); fb.update(now); t.frame(fb.features, turn);
    };
    raf = requestAnimationFrame(loop);
    setThumbs(t);
    return () => { cancelAnimationFrame(raf); mq.removeEventListener('change', onMq); const gl = t.gl; t.dispose(); loseContext(gl); setThumbs(null); };
  }, []);

  // keep the scroll for this visit; put it back once the grid is drawn
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.main-scroll > .scroll-view'); // the page's scroller (a maia-ui ScrollArea)
    if (!main || !thumbs) return;
    const saved = Number(sessionStorage.getItem(SCROLL_KEY) ?? 0);
    requestAnimationFrame(() => { main.scrollTop = saved; });
    const onScroll = () => sessionStorage.setItem(SCROLL_KEY, String(main.scrollTop));
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, [thumbs]);

  // ---------- hover preview: one pending at a time ----------
  const timers = useRef({ hover: 0, leave: 0, active: false });
  const bgAllowed = hoverOn && !reduce;
  const enter = (cv: HTMLCanvasElement | null, id: string) => {
    if (!hoverOn) return;
    focusRef.current = cv; thumbs?.focus(cv);
    const tm = timers.current;
    clearTimeout(tm.leave); clearTimeout(tm.hover);
    if (!bgAllowed) return;
    tm.hover = window.setTimeout(() => { tm.active = true; background.show(id); }, HOVER_MS);
  };
  const leave = (cv: HTMLCanvasElement | null) => {
    if (focusRef.current === cv) { focusRef.current = null; thumbs?.focus(null); }
    const tm = timers.current;
    clearTimeout(tm.hover);
    if (tm.active) { clearTimeout(tm.leave); tm.leave = window.setTimeout(() => { tm.active = false; background.end(); }, LEAVE_MS); }
  };
  const leaveGrid = () => {
    const tm = timers.current;
    clearTimeout(tm.hover); clearTimeout(tm.leave);
    focusRef.current = null; thumbs?.focus(null);
    if (tm.active) { tm.active = false; background.end(); }
  };
  useEffect(() => leaveGrid, []); // leaving the tab restores the background fully
  useEffect(() => { if (!bgAllowed) leaveGrid(); }, [bgAllowed]);

  const needle = q.trim().toLowerCase();
  const shown = list().filter((d) =>
    (family === 'all' || d.family === family) && (!favOnly || prefs.isFavourite(d.id)) &&
    (!needle || [d.name, d.id, d.family, d.blurb, ...d.tags, originOf(d)?.author ?? '', originOf(d)?.licence ?? ''].join(' ').toLowerCase().includes(needle)));

  const star = (d: VisualiserDef) => { const on = prefs.toggleFavourite(d.id); bump(); toast(on ? `★ ${d.name}` : `Unstarred ${d.name}`); };
  const pickFamily = (f: string) => { setFamily(f); prefs.set('ozo.family', f); };
  const watch = (id: string) => { leaveGrid(); onWatch(id); };
  const canvases = useRef(new Map<string, HTMLCanvasElement>());

  return (
    <section aria-label="Library" className="holo-stack">
      <div className="holo-tools">
        <SearchField value={q} onChange={setQ} placeholder="Search looks, makers, licences" label="Search the library" />
        <Segmented label="Family" value={family} options={FAMILY_OPTIONS} onChange={pickFamily} />
        <div className="holo-toggles">
          <Toggle label={`★ Favourites only${prefs.favourites.size ? ` (${prefs.favourites.size})` : ''}`} checked={favOnly} onChange={(v) => { setFavOnly(v); prefs.set('ozo.favOnly', v); }} />
          <Toggle label="Preview on hover" description={reduce ? 'Reduce Motion: in the card only' : 'In the card, then behind ozo'} checked={hoverOn} onChange={(v) => { setHoverOn(v); prefs.set('ozo.hoverPreview', v); }} />
        </div>
        <span className="holo-note">{shown.length} of {list().length} looks</span>
      </div>
      {failed && <EmptyState compact>Thumbnails need WebGL2: {failed}</EmptyState>}
      {!shown.length && <EmptyState compact>{favOnly ? 'No favourites here yet: star a look.' : 'Nothing matches.'}</EmptyState>}
      <div className="holo-grid" onPointerLeave={leaveGrid}>
        {thumbs && shown.map((d) => (
          <article key={d.id} className="holo-card" tabIndex={0} aria-label={`${d.name}: ${d.blurb}`}
            onPointerEnter={() => enter(canvases.current.get(d.id) ?? null, d.id)} onPointerLeave={() => leave(canvases.current.get(d.id) ?? null)}
            onFocus={() => enter(canvases.current.get(d.id) ?? null, d.id)}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave(canvases.current.get(d.id) ?? null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) watch(d.id); }}>
            <canvas aria-hidden title="Watch it in the player" onClick={() => watch(d.id)}
              ref={(cv) => { if (!cv) return; thumbs.add(cv, d.id); canvases.current.set(d.id, cv); return () => { thumbs.remove(cv); if (canvases.current.get(d.id) === cv) canvases.current.delete(d.id); }; }} />
            <div className="holo-card-body">
              <div className="row holo-card-head">
                <strong>{d.name}</strong>
                <IconButton onClick={() => star(d)} pressed={prefs.isFavourite(d.id)} aria-label={`Favourite ${d.name}`}><StarIcon filled={prefs.isFavourite(d.id)} /></IconButton>
              </div>
              <p className="faint holo-blurb">{d.blurb}</p>
              <p className="holo-credit">{plainText(creditLine(d))}</p>
              <div className="row holo-card-foot"><LicenceBadge def={d} /></div>
              <ChipRow>
                <Chip label={FAMILY_LABEL[d.family] ?? d.family} active={family === d.family} onClick={() => pickFamily(family === d.family ? 'all' : d.family)} />
                {d.kind === 'module' && <Chip label={d.engine ?? 'js'} />}
                {d.tags.filter((t) => t !== d.family).slice(0, 3).map((t) => <Chip key={t} label={t} active={needle === t} onClick={() => setQ(needle === t ? '' : t)} />)}
              </ChipRow>
              <div className="row holo-card-foot">
                <PillButton onClick={() => watch(d.id)}>Watch</PillButton>
                <PillButton onClick={() => { leaveGrid(); setHoloSource({ kind: 'look', id: d.id }); toast(`Background: ${d.name}`); }}>Use as background</PillButton>
              </div>
            </div>
          </article>
        ))}
      </div>
      <footer className="holo-foot">Live thumbnails: {PER_FRAME} drawn a frame on one WebGL context; cards off screen are freed.</footer>
    </section>
  );
}
