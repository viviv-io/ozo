// The Streams loupe's overlay: maia-ui's SearchDeck (sections, a detail pane with the actions, Enter runs the first,
// ⌘Enter the second) over the zone's own items, with live Holo thumbnails for the looks and a larger live preview of
// the highlighted look in the detail pane. ⌘K inside the loupe opens the action list (Raycast's way); Esc closes.
//
// Previews are local only: highlighting or hovering a result draws it here, on one small WebGL2 context that lives only
// while the loupe is open (holo-arsenal's Thumbs, two thumbnails a frame: the Mac is encoding a stream). Nothing is
// sent to a stream until an action runs. Loaded on first use (StreamsLoupe.tsx), so the page stays light.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Badge, Kbd, SearchDeck, isMacLike, type DeckAction, type DeckItem, type DeckScope } from 'maia-ui';
import { FeatureBus, Thumbs, list as arsenalList } from 'holo-arsenal';
import { get, post, toast } from '../../../../api';
import { Glyph } from '../../../../ui/glyphs';
import { GENRES_ON_AIR } from '../../../../../modules/broadcast/chat/owner';
import { FM_GENRES } from '../../../../../modules/broadcast/fmGenres';
import { LOCKS, THEMES } from '../../../../../modules/broadcast/layout';
import type { LookRow } from '../../../../../modules/broadcast/looks';
import { GENERATE_PARTS, MIX_LAYERS, readSound, type StreamSound } from '../../../../../modules/broadcast/sound';
import type { BlendView } from '../../../../../modules/broadcast/blend';
import { PRESETS as FOLOF_PRESETS } from '../../../../../modules/folof/presets';
import { MOODS } from '../../../../../modules/moods/model';
import { STATIONS } from '../../../../../modules/ozo-fm/stations';
import { PRESETS as MURUM_PRESETS } from '../../../../../modules/synths/nature/params';
import type { Streams as StreamsData } from '../model';
import { PANELS, SECTIONS, buildItems, index, readMemory, remember, search, streamOrder, togglePin, type Action, type Item, type Kind, type Memory, type Sources, type StreamRef } from './core';
import './loupe.css';

const MEMORY_KEY = 'ozo.streams-loupe.v1';
const PER_FRAME = 2;
const GLYPH: Record<Kind, string> = { look: 'holo', station: 'radio', genre: 'song', picture: 'eye', sound: 'mixer', panel: 'panel' };
const KIND: Record<Kind, string> = { look: 'look', station: 'station', genre: 'genre', picture: 'picture', sound: 'sound', panel: 'section' };

// ---------- data: what the page already reads, cached between openings ----------

type Live = Pick<Sources, 'streams' | 'looks' | 'tuned' | 'blend' | 'sound'> & { soundMissing: boolean };
let cache: Live | null = null;

const DEFS = new Map(arsenalList().map((d) => [d.id, d]));
const STATIC = {
  stations: STATIONS.map((s) => ({ id: s.id, title: s.title, line: s.line, tunable: s.kind === 'synced' || s.id === 'ozo-live' })),
  genres: [
    ...GENRES_ON_AIR.map((g) => ({ id: g.id, name: g.name, aliases: g.aliases, engine: 'generate' as const })),
    ...FM_GENRES.map((g) => ({ id: g.id, name: g.name, engine: 'fm' as const, family: g.family })),
  ],
  themes: THEMES.map((t) => ({ id: t.id, name: t.name, note: t.note })),
  locks: LOCKS.map((l) => ({ id: l.id, name: l.name })),
  moods: Object.values(MOODS).map((m) => ({ id: m.id, name: m.name, note: m.line })),
  folofs: FOLOF_PRESETS.filter((p) => !p.experimental).map((p) => ({ id: p.id, name: p.name, note: p.line })),
  mixLayers: [...MIX_LAYERS],
  generateParts: [...GENERATE_PARTS],
  murumScenes: MURUM_PRESETS.map((p) => p.name),
  panels: PANELS,
};

async function loadLive(): Promise<Live> {
  const soft = <T,>(p: Promise<T>) => p.catch(() => null);
  const [streams, looks, blend, auto, soundRes] = await Promise.all([
    soft(get<StreamsData>('/api/streams')),
    soft(get<{ looks: LookRow[] }>('/api/broadcast/looks')),
    soft(get<BlendView>('/api/broadcast/blend')),
    soft(get<{ tuned: { id: string } | null }>('/api/broadcast/autopilot')),
    soft(fetch('/api/broadcast/sound')),
  ]);
  let sound: StreamSound | null = null;
  if (soundRes?.ok) { const j = await soundRes.json().catch(() => null); if (j) sound = readSound((j as { sound?: unknown }).sound ?? j); }
  const refs: StreamRef[] = (streams?.rows ?? []).map((r) => ({
    id: r.spec.id, live: r.status?.mode === 'live', running: Boolean(r.status), look: r.spec.look, genre: r.spec.genre,
    theme: r.spec.theme, lockup: r.spec.lockup, mood: r.spec.mood, folof: r.spec.folof ?? null,
  }));
  return {
    streams: refs,
    looks: (looks?.looks ?? []).filter((l) => l.cls !== 'none').map((l) => {
      const d = DEFS.get(l.id);
      return { id: l.id, name: l.name, family: l.family, onAir: l.onAir, author: l.author, licence: l.licence, credit: l.credit, tags: d?.tags ?? [], blurb: d?.blurb };
    }),
    tuned: auto?.tuned?.id ?? null,
    blend: blend ? { engine: blend.settings.engine, weights: blend.settings.weights, fmWeights: blend.settings.fmWeights } : null,
    sound,
    soundMissing: soundRes?.status === 404,
  };
}

const loadMemory = (): Memory => { try { return readMemory(JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}')); } catch { return { recent: [], pins: [] }; } };
const saveMemory = (m: Memory) => { try { localStorage.setItem(MEMORY_KEY, JSON.stringify(m)); } catch { /* private mode */ } };

/** Scroll the cockpit to a section and open it if it is folded (maia-ui Collapsible). */
function goToSection(id: string): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const head = el.querySelector<HTMLButtonElement>('.collapsible-head') ?? el.closest('.collapsible')?.querySelector<HTMLButtonElement>('.collapsible-head');
  if (head?.getAttribute('aria-expanded') === 'false') head.click();
  return true;
}

// ---------- Holo thumbnails: one context while open ----------

function useThumbs(open: boolean): Thumbs | null {
  const [t, setT] = useState<Thumbs | null>(null);
  useEffect(() => {
    if (!open) return;
    let th: Thumbs;
    try { th = new Thumbs(320, 180); } catch { return; } // no WebGL2: the loupe works without pictures
    th.perFrame = PER_FRAME;
    const fb = new FeatureBus();
    fb.setCalm(1);
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0, last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      fb.setReduce(mq.matches);
      const turn = now - last >= (mq.matches ? 500 : 66); // the list at ~15 a second, the focused preview at its own rate
      if (turn) last = now;
      fb.update(now); th.frame(fb.features, turn);
    };
    raf = requestAnimationFrame(loop);
    setT(th);
    return () => {
      cancelAnimationFrame(raf);
      const gl = th.gl;
      th.dispose();
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* already gone */ }
      setT(null);
    };
  }, [open]);
  return t;
}

function LookCanvas({ thumbs, id, big }: { thumbs: Thumbs | null; id: string; big?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!thumbs || !cv) return;
    thumbs.add(cv, id);
    if (big) thumbs.focus(cv);
    return () => { thumbs.remove(cv); };
  }, [thumbs, id, big]);
  return <canvas ref={ref} className={big ? 'sl-preview-canvas' : 'sl-thumb'} width={320} height={180} aria-hidden="true" />;
}

// ---------- the overlay ----------

export default function LoupeOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mac = isMacLike();
  const [live, setLive] = useState<Live | null>(cache);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [mem, setMem] = useState<Memory>(loadMemory);
  const wrap = useRef<HTMLDivElement>(null);
  const thumbs = useThumbs(open);

  const refresh = useCallback(() => { void loadLive().then((l) => { cache = l; setLive(l); }); }, []);
  useEffect(() => { if (open) { setQ(''); setKind(null); refresh(); } }, [open, refresh]);

  const pins = useMemo(() => new Set(mem.pins), [mem.pins]);
  const items = useMemo(() => buildItems({ ...STATIC, streams: live?.streams ?? [], looks: live?.looks ?? [], tuned: live?.tuned ?? null, blend: live?.blend ?? null, sound: live?.sound ?? null, target }, pins), [live, target, pins]);
  const idx = useMemo(() => index(items), [items]);
  const hits = useMemo(() => search(idx, q, { recent: mem.recent, pins: mem.pins, kind: kind as Kind | null }), [idx, q, mem, kind]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const order = streamOrder(live?.streams ?? [], target);
  const [active, setActive] = useState<Item | null>(null);

  const deckItems: DeckItem[] = useMemo(() => hits.map((h) => ({
    id: h.item.id, label: h.item.title, sub: h.item.sub, section: h.section, kind: KIND[h.item.kind], pinned: pins.has(h.item.id),
    icon: h.item.look ? <LookCanvas thumbs={thumbs} id={h.item.look} /> : <Glyph name={GLYPH[h.item.kind]} size={14} />,
    meta: h.item.on ? <Badge tone="ours" dot>on</Badge> : undefined,
  })), [hits, pins, thumbs]);
  const scopes: DeckScope[] = useMemo(() => SECTIONS.map((s) => ({ id: s.kind, label: s.title, count: items.filter((i) => i.kind === s.kind).length })), [items]);
  const actionsOf = useCallback((d: DeckItem): DeckAction[] => (byId.get(d.id)?.actions ?? []).map((a) => ({ id: a.id, label: a.label })), [byId]);

  const run = async (d: DeckItem, actionId?: string) => {
    const it = byId.get(d.id);
    const a: Action | undefined = it?.actions.find((x) => x.id === actionId) ?? it?.actions[0];
    if (!it || !a) return;
    if (a.op.kind === 'pin') { const m = togglePin(mem, it.id); setMem(m); saveMemory(m); return; }
    const m = remember(mem, it.id); setMem(m); saveMemory(m);
    onClose();
    if (a.op.kind === 'scroll') { if (!goToSection(a.op.id)) toast(`${it.title} isn't on this page yet`, 'warn'); return; }
    const op = a.op;
    try { const r = await post<{ say?: string }>(op.path, op.body); toast(r?.say ?? op.say); }
    catch (e) {
      const msg = (e as Error).message;
      if (op.path === '/api/broadcast/sound' && /404|not found/i.test(msg)) toast("The stream's sound settings aren't on this server yet", 'warn');
      else toast(msg, 'error');
    }
    refresh();
  };

  // ⌘K inside the loupe opens (or closes) the action list, as in Raycast: SearchDeck opens it on ⌘. and closes it on Esc.
  const onKeyCapture = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const mod = mac ? e.metaKey : e.ctrlKey;
    if (!(mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k')) return;
    e.preventDefault(); e.stopPropagation();
    const root = wrap.current, input = root?.querySelector<HTMLInputElement>('.deck-field input');
    if (!root || !input || !root.querySelector('.deck-actions')) return;
    const isOpen = Boolean(root.querySelector('.deck-actions[data-open]'));
    input.dispatchEvent(new KeyboardEvent('keydown', isOpen ? { key: 'Escape', bubbles: true } : { key: '.', code: 'Period', metaKey: mac, ctrlKey: !mac, bubbles: true }));
  };

  const cycleTarget = () => { if (order.length > 1) setTarget(order[1].id); };
  const primary = active?.actions[0];
  return (
    <div ref={wrap} className="sl-loupe" onKeyDownCapture={onKeyCapture}>
      <SearchDeck mode="overlay" open={open} onClose={onClose} label="Search the Streams zone" placeholder="Search looks, shaders, stations, genres, sound…"
        query={q} onQuery={setQ} items={deckItems} actions={actionsOf} onRun={(d, id) => void run(d, id)}
        scopes={scopes} scope={kind} onScope={setKind}
        onActive={(d) => setActive(d ? byId.get(d.id) ?? null : null)}
        empty={live ? 'Nothing here matches.' : 'Loading…'}
        tools={order.length ? (
          <button type="button" className="sl-target" onClick={cycleTarget} disabled={order.length < 2} title={order.length > 1 ? 'Which stream Enter sets; click for the next' : 'The stream Enter sets'}>
            → {order[0].id}{order[0].live ? <Badge tone="live" dot>live</Badge> : null}
          </button>
        ) : <small className="sl-target dim">no streams</small>}
        preview={(d) => <Detail item={byId.get(d.id)} thumbs={thumbs} soundMissing={live?.soundMissing ?? false} />}
        footer={<>
          <span className="sl-zone"><Glyph name="search" size={12} /> Streams</span>
          <span className="sl-spacer" />
          {primary && <span className="sl-primary">{primary.label} <Kbd chord="Enter" mac={mac} /></span>}
          <span>Actions <Kbd chord="Mod+k" mac={mac} /></span>
          <span><Kbd chord="Escape" mac={mac} /></span>
        </>} />
    </div>
  );
}

function Detail({ item, thumbs, soundMissing }: { item: Item | undefined; thumbs: Thumbs | null; soundMissing: boolean }) {
  if (!item) return null;
  return (
    <div className="sl-detail">
      {item.look && <div className="sl-preview"><LookCanvas thumbs={thumbs} id={item.look} big />{!thumbs && <span className="dim">No preview here (WebGL2 is off)</span>}</div>}
      <div className="sl-detail-head">
        <Glyph name={GLYPH[item.kind]} size={16} />
        <strong>{item.title}</strong>
        {item.on && <Badge tone="ours" dot>on</Badge>}
      </div>
      {item.sub && <p className="dim">{item.sub}</p>}
      {item.facts?.length ? <dl className="sl-facts">{item.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null}
      {item.look && <p className="sl-note dim">Preview only: the stream changes when you press Enter.</p>}
      {item.kind === 'sound' && soundMissing && <p className="sl-note dim">The sound settings aren't on this server yet.</p>}
    </div>
  );
}
