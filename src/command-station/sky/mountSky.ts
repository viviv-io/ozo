// starfield sky: mountSky(el, {layer}). One entry for the plain browser (command.html, layer 'both') and the native
// shell's two pages (sky.html: 'sky', the background; sky-events.html: 'events', the transparent overlay that directs).
//
// - 'sky'    draws iris and the starfield; takes events, moods and looks from native (window.starfieldSky).
// - 'events' is the director: fetches /api/attention every 60 s, schedules one calm event at a time, draws the label
//            and helper, and posts {type:'event'|'count'|'hit'|'open'} to native.
// - 'both'   does all of it in one page, and adds the Look panel.
import { subscribeComfort, comfortState } from 'maia-ui';
import { apiSource, cleared, eventGapMs, eventsActive, kindFor, loadEvents, moodFor, openUrl, pickTarget, placeFor, saveEvents, shortTitle, type Attention, type AttentionSource, type EventSettings, type SkyMood } from './director';
import { HOLD, isOver, type SkyEvent } from './events';
import { DEFAULT_LOOK, emotionState, parseSkyState, readLook, type SkyLook, type SkyState } from './look';
import { expose, native, post, readEventMessage } from './bridge';
import { SkyLayer } from './skyLayer';
import { DEFAULT_STATE, FILE_STATES } from './library';
import { EventsLayer } from './eventsLayer';
import './sky.css';

export type Layer = 'sky' | 'events' | 'both';
export interface MountOptions { layer: Layer; source?: AttentionSource; panel?: boolean }
export interface SkyHandle {
  readonly layer: Layer;
  look(): SkyLook; state(): SkyState; events(): EventSettings; attention(): Attention | null; current(): SkyEvent | null; mood(): SkyMood;
  setLook(json: unknown): void; setState(s: SkyState): void; setEvents(e: EventSettings): void;
  event(e: unknown): void;
  /** Fire an event now (the Look panel's "Show one now"). */
  fireNow(): void;
  subscribe(f: () => void): () => void;
  dispose(): void;
}

const LOOK_KEY = 'starfield.sky.look.v1';
const STATE_KEY = 'starfield.sky.state.v1';
const FETCH_MS = 60_000;
function load<T>(key: string, read: (v: unknown) => T, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? read(JSON.parse(raw)) : fallback; } catch { return fallback; }
}
function save(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } }

export function mountSky(el: HTMLElement, opts: MountOptions): SkyHandle {
  const { layer } = opts;
  const source = opts.source ?? apiSource();
  const host = document.createElement('div');
  host.className = `sky-host sky-${layer}`;
  el.append(host);
  document.documentElement.classList.add(`sky-on-${layer}`);

  // The first sky is Nebula Glass (the state the owner loved: Violet Hour with its sky and glass); a saved one wins.
  const first = FILE_STATES.find((s) => s.name === DEFAULT_STATE) ?? FILE_STATES.find((s) => s.name === 'Violet Hour');
  let look = load(LOOK_KEY, (v) => readLook(v), readLook(first?.sky ?? {}, DEFAULT_LOOK));
  let state = load(STATE_KEY, parseSkyState, first ?? emotionState('idle'));
  let evs = loadEvents();
  let att: Attention | null = null;
  let event: SkyEvent | null = null;
  let mood: SkyMood = 'idle';
  let typingUntil = 0, doneUntil = 0, prevCount: number | null = null;
  let shown = 0; const recent: string[] = [];
  let nextAt = 0;
  const subs = new Set<() => void>();
  const changed = () => subs.forEach((f) => f());

  const sky = layer !== 'events' ? new SkyLayer(host, look, state) : null;
  const overlay = layer !== 'sky' ? new EventsLayer(host, (e) => openItem(e)) : null;
  const directs = layer !== 'sky';

  // ---------------------------------------------------------------- comfort
  const comfort = () => {
    const c = comfortState(), html = document.documentElement;
    const perf = look.performance || c.performance || html.dataset.performance === 'on';
    const still = c.reduceMotion || c.calm || html.dataset.motion === 'reduce';
    sky?.setComfort(still, perf);
    overlay?.setStill(still || perf);
  };
  const unComfort = subscribeComfort(comfort);
  const mo = new MutationObserver(comfort);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-performance', 'data-motion'] });
  comfort();

  // ---------------------------------------------------------------- glass (the plain browser only; native styles its own)
  const glass = () => {
    if (layer !== 'both') return;
    const s = document.documentElement.style, t = Math.max(0.35, Math.min(0.95, look.tint));
    s.setProperty('--glass', `rgba(10,10,18,${t.toFixed(2)})`);
    s.setProperty('--glass-strong', `rgba(8,8,14,${Math.min(0.98, t + 0.15).toFixed(2)})`);
    s.setProperty('--blur-glass', `blur(${Math.round(look.blur)}px) saturate(1.5)`);
  };
  glass();

  // ---------------------------------------------------------------- moods and events
  const setMood = (m: SkyMood) => {
    if (m === mood) return;
    mood = m; sky?.setMood(m);
    if (directs) post({ type: 'event', event, mood });
    changed();
  };
  const setEvent = (e: SkyEvent | null) => {
    event = e; sky?.setEvent(e); overlay?.setEvent(e);
    if (directs) post({ type: 'event', event: e, mood });
    changed();
  };
  const openItem = (e: SkyEvent) => {
    if (native()) post({ type: 'open', url: e.url });
    else window.open(e.url, '_blank', 'noopener');
  };
  const schedule = (now = Date.now()) => {
    const items = att?.items ?? [];
    const oldest = items.reduce((m, i) => Math.max(m, i.ageDays), 0);
    const gap = eventGapMs(att?.count ?? 0, oldest, evs.frequency, Math.random());
    nextAt = gap === null ? 0 : now + gap;
  };
  const fire = (now = Date.now()) => {
    const item = pickTarget(att?.items ?? [], recent, Math.random());
    if (!item) return;
    recent.unshift(item.id); recent.length = Math.min(recent.length, 3);
    const p = placeFor(item.id, shown);
    setEvent({ id: `${item.id}@${now}`, itemId: item.id, kind: kindFor(item.id, shown++), title: shortTitle(item.title), url: openUrl(item.open), x: p.x, y: p.y, start: now, hold: HOLD });
  };
  const refresh = async () => {
    if (!directs) return;
    let next: Attention;
    try { next = await source(); } catch { return; }
    const was = prevCount; att = next; prevCount = next.count;
    if (was !== next.count) post({ type: 'count', count: next.count });
    if (cleared(was, next.count)) {
      doneUntil = Date.now() + 4500;
      // The item an event points at went away: its helper celebrates, then the event leaves.
      if (event && !next.items.some((i) => i.id === event!.itemId)) setEvent({ ...event, clearedAt: Date.now() });
    }
    if (!nextAt || next.count === 0) schedule();
    changed();
  };
  const markTyping = (ev: Event) => {
    const t = ev.target as HTMLElement | null;
    if (ev.type === 'keydown' || t?.closest?.('input, textarea, select, [contenteditable="true"], [role="option"], [role="menuitem"], [role="listbox"]')) typingUntil = Date.now() + 5000;
  };
  if (directs) {
    document.addEventListener('keydown', markTyping, true);
    document.addEventListener('focusin', markTyping, true);
    document.addEventListener('pointerdown', markTyping, true);
  }
  const tick = () => {
    const now = Date.now();
    if (event && isOver(event, now)) setEvent(null);
    if (!directs) return;
    setMood(moodFor({ count: att?.count ?? 0, typingUntil, doneUntil, now }));
    if (!eventsActive(evs, now) || !att?.count) { if (event && !event.clearedAt && !eventsActive(evs, now)) setEvent(null); return; }
    if (!event && nextAt && now >= nextAt && !document.hidden) { fire(now); schedule(now); }
  };
  const tickId = setInterval(tick, 1000);
  const fetchId = directs ? setInterval(refresh, FETCH_MS) : 0;
  if (directs) void refresh();

  // ---------------------------------------------------------------- native in
  const api = {
    event(raw: unknown) {
      const m = readEventMessage(raw);
      if (m.mood) { mood = m.mood; sky?.setMood(m.mood); }
      event = m.event; sky?.setEvent(m.event); if (layer === 'both') overlay?.setEvent(m.event);
      changed();
    },
    setLook(json: unknown) {
      const o = typeof json === 'string' ? (() => { try { return JSON.parse(json); } catch { return null; } })() : json;
      if (!o || typeof o !== 'object') return;
      if ((o as { version?: unknown }).version === 1) { try { handle.setState(parseSkyState(o)); } catch { /* bad state */ } }
      handle.setLook({ ...look, ...(o as object), ...((o as { sky?: object }).sky ?? {}) });
    },
  };
  const unexpose = expose(api);

  const handle: SkyHandle = {
    layer,
    look: () => look, state: () => state, events: () => evs, attention: () => att, current: () => event, mood: () => mood,
    setLook(json) { look = readLook(json, look); save(LOOK_KEY, look); sky?.setLook(look); glass(); comfort(); changed(); },
    setState(s) { state = s; save(STATE_KEY, s); sky?.setState(s); changed(); },
    setEvents(e) { evs = e; saveEvents(e); if (!eventsActive(e, Date.now()) && event) setEvent(null); schedule(); changed(); },
    event: api.event,
    fireNow() { if (directs) fire(); },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    dispose() {
      clearInterval(tickId); if (fetchId) clearInterval(fetchId);
      document.removeEventListener('keydown', markTyping, true); document.removeEventListener('focusin', markTyping, true); document.removeEventListener('pointerdown', markTyping, true);
      unComfort(); mo.disconnect(); unexpose(); sky?.dispose(); overlay?.dispose(); host.remove();
      document.documentElement.classList.remove(`sky-on-${layer}`);
    },
  };
  return handle;
}
