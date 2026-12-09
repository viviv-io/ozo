// A stream card's Picture tab, made visual (8 Dec 2026, the owner: "thumbnails and previews would be great"). The
// rule: preview here, apply there. Hovering or picking a theme, lockup, look, genre, mood or folof preset only changes
// a LOCAL preview (a pane with the look playing and the overlay theme and lockup drawn over it); the stream changes on
// Apply (or Enter) alone, all picks in one request, and Cancel (or Escape) drops them. Nothing on hover reaches the
// stream.
//   Looks are live thumbnails from holo-arsenal's Thumbs (one shared WebGL2 context; 2 thumbnails drawn per turn, the
//   turns at most 12 a second, the hovered one at full rate), alive only while the look grid is open or a preview
//   shows, then disposed and its context let go, so the Mac encoding the stream isn't loaded for nothing.
//   Themes and lockups are drawn by the stream's own overlay renderer (src/pages/broadcast/overlay.ts) onto small
//   canvases, once. Moods and folof presets are chips with their one-line description.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Badge, Chip, ChipRow, Collapsible, PillButton, PrimaryButton, Select, ThumbCard, Toggle, type Option } from 'maia-ui';
import { FeatureBus, Thumbs } from 'holo-arsenal';
import { LOCKS, OVERLAY_DEFAULTS, THEMES, type LockId, type ThemeId } from '../../../../modules/broadcast/layout';
import { MOODS } from '../../../../modules/moods/model';
import { PRESETS as FOLOF_PRESETS, presetById, presetGraph } from '../../../../modules/folof/presets';
import { FolofPlayer } from '../../../../modules/folof/player';
import { demoSource, DEMO_BPM, postDemoEvents } from '../../../../modules/folof/demo';
import { drawOverlay, H, NO_OWNER, W, type OverlayState } from '../../broadcast/overlay';
import { pendingPicks, previewLine, type PictureDraft, type PictureKey } from './cockpit';
import { filterByQuery } from './filterQuery';
import { PickerFilter } from './PickerFilter';

const AUTO = '';
/** The look grid's height, dragged from the bar under it (saved on this machine). */
const LOOK_H_KEY = 'ozo.streams.picture.lookHeight';
const LOOK_H_MIN = 180;
const LOOK_H_MAX = 1400;
function readLookH(): number {
  try {
    const n = Number(localStorage.getItem(LOOK_H_KEY));
    return Number.isFinite(n) ? Math.min(LOOK_H_MAX, Math.max(LOOK_H_MIN, Math.round(n))) : 360;
  } catch { return 360; }
}
const loseContext = (gl: WebGL2RenderingContext | null | undefined) => { try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already gone */ } };
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One Thumbs while `active`; null otherwise (disposed, its WebGL context released). */
function useThumbs(active: boolean): Thumbs | null {
  const [t, setT] = useState<Thumbs | null>(null);
  useEffect(() => {
    if (!active) return;
    let th: Thumbs;
    try { th = new Thumbs(320, 180); } catch { return; } // no WebGL2: the cards show names only
    th.perFrame = 2;
    const fb = new FeatureBus();
    fb.setCalm(1);
    let raf = 0, last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const turn = now - last >= (reduced() ? 500 : 83); // the grid at 12 a second at most (2 a second under Reduce Motion)
      if (turn) last = now;
      fb.setReduce(reduced());
      fb.update(now);
      th.frame(fb.features, turn);
    };
    raf = requestAnimationFrame(loop);
    setT(th);
    return () => { cancelAnimationFrame(raf); const gl = th.gl; th.dispose(); loseContext(gl); setT(null); };
  }, [active]);
  return t;
}

/** A canvas that plays one look in the shared Thumbs (focused: at full rate). */
function LookCanvas({ thumbs, id, focus = false, label }: { thumbs: Thumbs | null; id: string; focus?: boolean; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!thumbs || !cv || !id) return;
    thumbs.add(cv, id);
    return () => thumbs.remove(cv);
  }, [thumbs, id]);
  useEffect(() => { if (thumbs && ref.current && focus) { thumbs.focus(ref.current); return () => thumbs.focus(null); } }, [thumbs, focus]);
  return <canvas ref={ref} className="pp-look" width={320} height={180} aria-label={label} role="img" />;
}

const sampleState = (look: string | null, theme: ThemeId): OverlayState => ({
  now: { title: 'Night Bus · D minor', kind: 'generate', progress: 0.42, label: 'ozo live', by: 'genre' },
  look: look ? { name: look, original: true, credit: null } : null,
  poll: null, steering: null, upNext: 'Broken glass', card: null, bug: 1, clock: '21:04', viewers: { total: 12, sim: true }, twitch: null,
  level: 0.5, wave: null, theme, t: 0, owner: NO_OWNER,
});

/** The stream's overlay for a theme and lockup, drawn once by the stream's own renderer at `scale` of 1080p. */
function OverlayCanvas({ theme, lockup, look = null, width = 320, label }: { theme: string; lockup: string; look?: string | null; width?: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = Math.round((width * H) / W);
  useEffect(() => {
    const g = ref.current?.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, h);
    g.scale(width / W, h / H);
    try { drawOverlay(g, sampleState(look, theme as ThemeId), { ...OVERLAY_DEFAULTS, bursts: { on: false }, poll: { ...OVERLAY_DEFAULTS.poll, on: false }, theme: theme as ThemeId, lockup: lockup as LockId }); } catch { /* a theme it can't draw shows blank */ }
  }, [theme, lockup, look, width, h]);
  return <canvas ref={ref} className="pp-overlay" width={width} height={h} aria-label={label} role="img" />;
}

/** The stream's folof layer in the preview (8 Dec 2026, the owner: "the preview on the right doesn't match"): folof draws
 *  over the Holo look on the stream, so the preview draws it over the look too, moved by folof's demo loop (no sound
 *  needed). One WebGL runner while a folof is picked, disposed when it changes or the picker closes. */
function FolofCanvas({ preset }: { preset: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // a canvas of its own per run: a context let go can't be had again from the same canvas (React runs effects twice
    // in development, and a reused canvas came back with a lost context: a white box)
    const host = box.current, g = presetGraph(preset);
    if (!host || !g) return;
    const cv = document.createElement('canvas');
    cv.className = 'pp-folof'; cv.width = 640; cv.height = 360; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', `Preview of the folof layer ${preset}`);
    host.appendChild(cv);
    const clock = () => performance.now() / 1000;
    let player: FolofPlayer;
    try { player = new FolofPlayer(cv, { graph: g, strength: presetById(preset)?.strength ?? 0.7, scale: 1, preserve: true, source: demoSource(clock), clock }); } catch { cv.remove(); return; } // no WebGL2: the look alone
    player.start();
    const len = (60 / DEMO_BPM) * 32, t0 = clock() + 0.1; let n = 0;
    const feed = () => { while (t0 + n * len < clock() + len) { postDemoEvents(t0 + n * len); n++; } };
    feed(); const t = setInterval(feed, 1000);
    return () => { clearInterval(t); const gl = cv.getContext('webgl2') as WebGL2RenderingContext | null; player.dispose(); loseContext(gl); cv.remove(); };
  }, [preset]);
  return <div ref={box} className="pp-folof-box" />;
}

/** Hover or focus inside: a local preview only. */
function Hover({ on, off, children }: { on: () => void; off: () => void; children: ReactNode }) {
  return <div className="pp-hover" onPointerEnter={on} onPointerLeave={off} onFocus={on} onBlur={off}>{children}</div>;
}

const INSTANT_KEY = 'ozo.streams.picture:instant';

export interface PictureSpec { theme: string; lockup: string; look: string | null; genre: string | null; mood: string | null; folof: string | null }

// The picks waiting for Apply and the one hovered, per stream, shared by the Queued pane (the preview and Apply) and the
// controls pane (the pickers), so a pick on one side shows on the other at once.
type Shared = { draft: PictureDraft; hover: PictureDraft; subs: Set<() => void> };
const SHARED = ((globalThis as unknown as { __ozoPicture?: Map<string, Shared> }).__ozoPicture ??= new Map());
const shared = (id: string): Shared => { let x = SHARED.get(id); if (!x) { x = { draft: {}, hover: {}, subs: new Set() }; SHARED.set(id, x); } return x; };
function useShared(id: string, key: 'draft' | 'hover'): [PictureDraft, (f: PictureDraft | ((d: PictureDraft) => PictureDraft)) => void] {
  const x = shared(id);
  const v = useSyncExternalStore((f) => { x.subs.add(f); return () => { x.subs.delete(f); }; }, () => x[key], () => x[key]);
  const set = useCallback((f: PictureDraft | ((d: PictureDraft) => PictureDraft)) => { x[key] = typeof f === 'function' ? f(x[key]) : f; for (const s of x.subs) s(); }, [x, key]);
  return [v, set];
}

/** `part`: 'preview' (the preview and Apply: the Queued pane), 'pickers' (the controls), or 'all' (both, one column). */
export function PicturePicker({ id, s, running, looks, genres, apply, part = 'all' }: { id: string; s: PictureSpec; running: boolean; looks: Option<string>[]; genres: Option<string>[]; apply: (picks: PictureDraft) => Promise<boolean>; part?: 'all' | 'preview' | 'pickers' }) {
  const [draft, setDraft] = useShared(id, 'draft');
  const [hover, setHover] = useShared(id, 'hover');
  const [lookOpen, setLookOpen] = useState(false);
  const [lookH, setLookH] = useState(readLookH);
  const resizeLook = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY, startH = lookH;
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setLookH(Math.round(Math.min(LOOK_H_MAX, Math.max(LOOK_H_MIN, startH + ev.clientY - startY))));
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setLookH((v) => { try { localStorage.setItem(LOOK_H_KEY, String(v)); } catch { /* private mode */ } return v; });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  const [lookQ, setLookQ] = useState('');
  const [moodQ, setMoodQ] = useState('');
  const [folofQ, setFolofQ] = useState('');
  const current: Record<PictureKey, string> = { theme: s.theme, lockup: s.lockup, look: s.look ?? AUTO, genre: s.genre ?? AUTO, mood: s.mood ?? AUTO, folof: s.folof ?? AUTO };
  const pending = pendingPicks(draft, current);
  const shown = { ...current, ...draft, ...hover };
  const previewing = Object.keys(pending).length > 0 || Object.keys(hover).length > 0;
  // live looks only while the grid is open or a look is being previewed
  const thumbs = useThumbs(lookOpen || (previewing && shown.look !== current.look));
  // "Send picks at once" (8 Dec 2026, the owner: "I still dont know how to get this to apply to the stream"): every
  // pick goes straight to the stream, no preview step. Off by default (a pick on air is seen at once); saved here.
  const [instant, setInstant] = useState(() => { try { return localStorage.getItem(INSTANT_KEY) === '1'; } catch { return false; } });
  const setInstantSaved = (on: boolean) => { setInstant(on); try { localStorage.setItem(INSTANT_KEY, on ? '1' : '0'); } catch { /* private mode */ } };
  const pick = (k: PictureKey, v: string) => {
    if (instant) { if (v !== current[k]) void apply({ [k]: v } as PictureDraft); setHover({}); return; }
    setDraft((d) => ({ ...d, [k]: v }));
  };
  const peek = (k: PictureKey, v: string) => () => setHover({ [k]: v });
  const unpeek = () => setHover({});
  const lookName = (v: string) => (v ? looks.find((o) => o.value === v)?.label ?? v : 'Rotation');
  const nameOf = (k: PictureKey, v: string): string => {
    if (k === 'theme') return `${v} · ${THEMES.find((t) => t.id === v)?.name ?? ''}`;
    if (k === 'lockup') return LOCKS.find((l) => l.id === v)?.name ?? v;
    if (k === 'look') return lookName(v);
    if (k === 'genre') return genres.find((o) => o.value === v)?.label ?? (v || 'Rotation');
    if (k === 'mood') return v ? MOODS[v]?.name ?? v : "genre's own";
    return v ? FOLOF_PRESETS.find((p) => p.id === v)?.name ?? v : 'Holo (no folof)';
  };
  const line = previewLine(pending, nameOf);
  const doApply = async () => { if (!Object.keys(pending).length) return; if (await apply(pending)) { setDraft({}); setHover({}); } };
  const cancel = () => { setDraft({}); setHover({}); };
  const lookChoices = useMemo(() => looks.filter((o) => o.value), [looks]);
  const lookList = useMemo(() => filterByQuery(lookChoices, lookQ, (o) => `${o.label} ${o.value}`), [lookChoices, lookQ]);
  const moods = Object.values(MOODS);
  const moodList = useMemo(() => filterByQuery(Object.values(MOODS), moodQ, (m) => `${m.name} ${m.id} ${m.line}`), [moodQ]);
  const folofs = useMemo(() => FOLOF_PRESETS.filter((p) => !p.experimental), []);
  const folofList = useMemo(() => filterByQuery(folofs, folofQ, (p) => `${p.name} ${p.id} ${p.line} ${p.from}`), [folofs, folofQ]);
  const hoverLine = hover.mood !== undefined ? (hover.mood ? MOODS[hover.mood]?.line : "Each genre's own mood.") : hover.folof !== undefined ? (hover.folof ? FOLOF_PRESETS.find((p) => p.id === hover.folof)?.line : 'Holo alone, no folof meld.') : null;
  return (
    <div className="pp" onKeyDown={(e) => {
      if (e.key === 'Enter' && line && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); void doApply(); }
      else if (e.key === 'Escape' && line) { e.preventDefault(); cancel(); }
    }}>
      {part !== 'pickers' && <>
      {/* always in place, so a hover never moves what is under the pointer */}
      <figure className="pp-preview" data-on={previewing || undefined} aria-label="Local preview: not on the stream">
        <div className="pp-preview-stage">
          {shown.look && thumbs ? <LookCanvas thumbs={thumbs} id={shown.look} focus label={`Preview of the look ${lookName(shown.look)}`} /> : <div className="pp-rotation">{shown.look ? lookName(shown.look) : 'Looks rotate'}</div>}
          {shown.folof ? <FolofCanvas key={shown.folof} preset={shown.folof} /> : null}
          <OverlayCanvas theme={shown.theme} lockup={shown.lockup} look={shown.look ? lookName(shown.look) : null} width={640} label={`Preview of theme ${shown.theme} with ${nameOf('lockup', shown.lockup)}`} />
        </div>
        <figcaption className="dim">{previewing ? 'Preview here only · the stream keeps playing what it has' : 'Hover or pick below to preview here; nothing changes on the stream until Apply'}</figcaption>
      </figure>
      {/* sticky: it stays in view while the pickers below scroll, so Apply is always where the eye is */}
      <div className="pp-bar" role="status" data-on={line ? '' : undefined}>
        {line ? <>
          <div className="pp-bar-text"><b>Ready to send to {id}</b><span className="pp-bar-line">{line}</span></div>
          <div className="pp-bar-actions">
            <PrimaryButton onClick={() => void doApply()}>Apply to {id}</PrimaryButton>
            <PillButton onClick={cancel}>Cancel</PillButton>
          </div>
          <span className="pp-bar-keys dim">Enter applies · Escape cancels</span>
        </> : <>
          <div className="pp-bar-text">
            <b>{instant ? `Picks go straight to ${id}` : 'Pick below, check the preview, then Apply'}</b>
            <span className="pp-bar-line dim">{instant ? 'Every pick below changes the stream at once.' : `Nothing changes on ${id} until you press Apply here.`}</span>
          </div>
          <Toggle label="Send picks at once" checked={instant} onChange={setInstantSaved} />
        </>}
      </div>

      </>}
      {part !== 'preview' && <>
      <Collapsible title="Theme" meta={nameOf('theme', shown.theme)} storageKey={`ozo.streams.picture.theme`}>
        <div className="pp-grid pp-grid-wide">
          {THEMES.map((t) => (
            <Hover key={t.id} on={peek('theme', t.id)} off={unpeek}>
              <ThumbCard thumb={<span className="pp-thumb"><OverlayCanvas theme={t.id} lockup={shown.lockup} width={192} label={`Theme ${t.id}`} /></span>}
                title={`${t.id} · ${t.name}`} meta={t.note} selected={(draft.theme ?? s.theme) === t.id} badge={s.theme === t.id ? <Badge tone="live">on air</Badge> : undefined} onClick={() => pick('theme', t.id)} />
            </Hover>
          ))}
        </div>
      </Collapsible>
      <Collapsible title="Lockup" meta={nameOf('lockup', shown.lockup)} storageKey={`ozo.streams.picture.lockup`}>
        <div className="pp-grid pp-grid-wide">
          {LOCKS.map((l) => (
            <Hover key={l.id} on={peek('lockup', l.id)} off={unpeek}>
              <ThumbCard thumb={<span className="pp-thumb"><OverlayCanvas theme={shown.theme} lockup={l.id} width={192} label={`Lockup ${l.id}`} /></span>}
                title={l.id} meta={l.name} selected={(draft.lockup ?? s.lockup) === l.id} badge={s.lockup === l.id ? <Badge tone="live">on air</Badge> : undefined} onClick={() => pick('lockup', l.id)} />
            </Hover>
          ))}
        </div>
      </Collapsible>
      <Collapsible title="Look" meta={nameOf('look', shown.look)} open={lookOpen} onOpenChange={setLookOpen}>
        <div className="pp-look-tools">
          <PickerFilter label="Find a look" placeholder={`Find a look (${lookChoices.length})`} value={lookQ} onChange={setLookQ} shown={lookList.length} total={lookChoices.length} noun="look" />
          <Hover on={peek('look', AUTO)} off={unpeek}><Chip label="Rotation" active={(draft.look ?? current.look) === AUTO} onClick={() => pick('look', AUTO)} /></Hover>
        </div>
        <div className="pp-look-box" style={{ height: lookH }}>
          <div className="pp-grid">
            {lookList.map((o) => (
              <Hover key={o.value} on={peek('look', o.value)} off={unpeek}>
                <ThumbCard thumb={<span className="pp-thumb">{thumbs ? <LookCanvas thumbs={thumbs} id={o.value} focus={hover.look === o.value} label={o.label} /> : null}</span>}
                  title={o.label} selected={(draft.look ?? current.look) === o.value} badge={current.look === o.value ? <Badge tone="live">on air</Badge> : undefined} onClick={() => pick('look', o.value)} />
              </Hover>
            ))}
          </div>
        </div>
        <div
          className="pp-look-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-valuemin={LOOK_H_MIN}
          aria-valuemax={LOOK_H_MAX}
          aria-valuenow={lookH}
          aria-label="Drag to show more looks"
          title="Drag to show more looks"
          tabIndex={0}
          onPointerDown={resizeLook}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const step = e.shiftKey ? 80 : 24;
            setLookH((v) => {
              const n = Math.min(LOOK_H_MAX, Math.max(LOOK_H_MIN, v + (e.key === 'ArrowDown' ? step : -step)));
              try { localStorage.setItem(LOOK_H_KEY, String(n)); } catch { /* private mode */ }
              return n;
            });
          }}
        >
          <span />
        </div>
      </Collapsible>
      <div className="pp-row">
        <Select label="Genre" layout="stack" value={draft.genre ?? current.genre} options={genres} onChange={(v) => pick('genre', v)} />
      </div>
      <fieldset className="pp-chips">
        <legend>Mood <span className="pp-pick">· {nameOf('mood', draft.mood ?? current.mood)}</span></legend>
        <PickerFilter label="Find a mood" placeholder={`Find a mood (${moods.length})`} value={moodQ} onChange={setMoodQ} shown={moodList.length} total={moods.length} noun="mood" />
        <ChipRow>
          <Hover on={peek('mood', AUTO)} off={unpeek}><Chip label="Genre's own" active={(draft.mood ?? current.mood) === AUTO} onClick={() => pick('mood', AUTO)} /></Hover>
          {moodList.map((m) => <Hover key={m.id} on={peek('mood', m.id)} off={unpeek}><Chip label={m.name} active={(draft.mood ?? current.mood) === m.id} onClick={() => pick('mood', m.id)} /></Hover>)}
        </ChipRow>
        <p className="dim pp-desc">{hover.mood !== undefined && hoverLine ? hoverLine : (MOODS[draft.mood ?? current.mood]?.line ?? "Each genre's own mood.")}</p>
      </fieldset>
      <fieldset className="pp-chips">
        <legend>folof <span className="pp-pick">· {nameOf('folof', draft.folof ?? current.folof)}</span></legend>
        <PickerFilter label="Find a folof look" placeholder={`Find a folof look (${folofs.length})`} value={folofQ} onChange={setFolofQ} shown={folofList.length} total={folofs.length} noun="folof look" />
        <ChipRow>
          <Hover on={peek('folof', AUTO)} off={unpeek}><Chip label="Holo (no folof)" active={(draft.folof ?? current.folof) === AUTO} onClick={() => pick('folof', AUTO)} /></Hover>
          {folofList.map((p) => <Hover key={p.id} on={peek('folof', p.id)} off={unpeek}><Chip label={p.name} active={(draft.folof ?? current.folof) === p.id} onClick={() => pick('folof', p.id)} /></Hover>)}
        </ChipRow>
        <p className="dim pp-desc">{hover.folof !== undefined && hoverLine ? hoverLine : (FOLOF_PRESETS.find((p) => p.id === (draft.folof ?? current.folof))?.line ?? 'Holo alone, no folof meld.')}</p>
      </fieldset>
      <p className="dim st-note">Picks are previewed here; Apply sends them to {id} ({running ? 'it changes at once' : 'used at the next start'}). Enter applies, Escape cancels.</p>
      </>}
    </div>
  );
}
