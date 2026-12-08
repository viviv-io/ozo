// The Streams loupe, the portable core: what the zone's ⌘K search lists, how it ranks and groups, and what each action
// does, as plain data (no React, no DOM, no fetch), so it is tested without a browser and any app can reuse it.
//
// Items come from the page's own sources (the stream list, Holo's looks, ozo fm stations, the genre blend, the
// stream's sound, the cockpit's sections). Each item has actions; an action is an Op: a POST to the same path the
// page's own control uses, a scroll to a cockpit section, or a local pin. The first action is Enter's.
//
// Never offered here: stopping, restarting, removing a stream or taking it live (too easy to fire on a live stream).
// `isSafeOp` is the rule and `buildItems` drops anything that breaks it; the tests check both.

export type Kind = 'look' | 'station' | 'genre' | 'picture' | 'sound' | 'panel';

export interface Section { kind: Kind; title: string; /** Words that mean "this section" ("shader" → Looks). */ aliases: readonly string[] }

/** Raycast-style sections, in the order they show when nothing is typed. */
export const SECTIONS: readonly Section[] = [
  { kind: 'look', title: 'Looks', aliases: ['look', 'looks', 'shader', 'shaders', 'holo', 'visual', 'visuals', 'background', 'glsl', 'scene'] },
  { kind: 'station', title: 'ozo fm stations', aliases: ['station', 'stations', 'fm', 'tune', 'radio', 'channel'] },
  { kind: 'genre', title: 'Genres', aliases: ['genre', 'genres', 'blend', 'style', 'lean'] },
  { kind: 'picture', title: 'Picture', aliases: ['picture', 'theme', 'themes', 'lockup', 'mood', 'moods', 'folof', 'overlay'] },
  { kind: 'sound', title: 'Sound', aliases: ['sound', 'layer', 'layers', 'mix', 'murum', 'nature', 'instrument', 'mute'] },
  { kind: 'panel', title: 'Panels', aliases: ['panel', 'panels', 'section', 'go', 'jump', 'cockpit', 'open'] },
];
export const sectionOf = (k: Kind) => SECTIONS.find((s) => s.kind === k)!;

export type Op =
  | { kind: 'post'; path: string; body: unknown; say: string }
  | { kind: 'scroll'; id: string }
  | { kind: 'pin' };

export interface Action { id: string; label: string; op: Op }

export interface Item {
  /** Unique: `<kind>:<own id>`. */
  id: string;
  kind: Kind;
  title: string;
  sub?: string;
  /** Extra words matched (tags, family, aliases). */
  words?: readonly string[];
  /** Small facts for the detail pane. */
  facts?: readonly [string, string][];
  /** For looks: the Holo look id (thumbnails); for others, unset. */
  look?: string;
  /** Shown as on / current (the look a stream shows, a layer that plays). */
  on?: boolean;
  actions: Action[];
}

// ---------- the no-destructive-actions rule ----------

/** Paths and words the loupe never sends: stop, restart, remove, delete, go live (and its prepare), duplicate, manager. */
const FORBIDDEN = /\/(stop|restart|remove|delete|live|duplicate|manager)(\/|$)|^\/api\/streams\/?$/;
const FORBIDDEN_LABEL = /\b(stop|restart|remove|delete|go live|kill|end stream)\b/i;
export function isSafeOp(op: Op, label = ''): boolean {
  if (FORBIDDEN_LABEL.test(label)) return false;
  if (op.kind !== 'post') return true;
  const path = op.path.split('?')[0];
  if (FORBIDDEN.test(path)) return false;
  // a stream's own path is only its `set`
  if (/^\/api\/streams\//.test(path) && !/^\/api\/streams\/[a-z0-9-]+\/set$/.test(path)) return false;
  return true;
}
/** Drops unsafe actions, then items left with none. */
export const safeItems = (items: readonly Item[]): Item[] =>
  items.map((it) => ({ ...it, actions: it.actions.filter((a) => isSafeOp(a.op, a.label)) })).filter((it) => it.actions.length > 0);

// ---------- the sources ----------

export interface StreamRef { id: string; live: boolean; running: boolean; look: string | null; genre: string | null; theme: string; lockup: string; mood: string | null; folof: string | null }
export interface LookRef { id: string; name: string; family: string; onAir: boolean; author?: string; licence?: string; credit?: string | null; tags?: readonly string[]; blurb?: string }
export interface StationRef { id: string; title: string; line: string; tunable: boolean }
export interface GenreRef { id: string; name: string; aliases?: readonly string[]; engine: 'generate' | 'fm'; family?: string }
export interface Named { id: string; name: string; note?: string }
export interface SoundRef { layers: Record<string, { on: boolean }>; generate: Record<string, boolean>; murum: { on: boolean; scene: string | null } }
export interface BlendRef { engine: 'generate' | 'fm'; weights: Record<string, number>; fmWeights: Record<string, number> }

export interface Sources {
  streams: readonly StreamRef[];
  /** The stream the primary action targets (default: the live one, see defaultStream). */
  target?: string | null;
  looks: readonly LookRef[];
  stations: readonly StationRef[];
  /** The station on the stream now (null: its own mix). */
  tuned?: string | null;
  genres: readonly GenreRef[];
  blend?: BlendRef | null;
  themes: readonly Named[];
  locks: readonly Named[];
  moods: readonly Named[];
  folofs: readonly Named[];
  mixLayers: readonly string[];
  generateParts: readonly string[];
  murumScenes: readonly string[];
  /** null: the sound API isn't on this server (404); the items still list, their state unknown. */
  sound?: SoundRef | null;
  panels: readonly Named[];
}

/** The cockpit's sections, scrolled to by id `cockpit-<id>` (the layout adds the ids; a collapsed one is opened). */
export const PANELS: readonly Named[] = [
  { id: 'stream', name: 'Stream', note: 'The stream cards: picture, health, log' },
  { id: 'sound', name: 'Sound', note: 'Layers, lead, Generate parts' },
  { id: 'mixer', name: 'Mixer', note: 'A strip per engine, Sounds good, liked mixes' },
  { id: 'eq', name: 'EQ', note: "beleb on the stream's master and each engine" },
  { id: 'automation', name: 'Automation', note: 'Risers, pumps, throws, rides' },
  { id: 'murum', name: 'Murum', note: 'The nature bed under the music' },
  { id: 'pops', name: 'Pops', note: 'Floating tools' },
  { id: 'visuals', name: 'Visuals', note: 'Auto-cut / stutter looks, Ozomatic link' },
  { id: 'autopilot', name: 'Autopilot', note: 'What plays when nobody touches it' },
  { id: 'genre-blend', name: 'Genre blend', note: 'Which genres the station drifts through' },
  { id: 'stations', name: 'Stations', note: 'ozo fm stations: tune in' },
  { id: 'viewer-commands', name: 'Viewer commands', note: "Chat's commands, the cheat sheet" },
  { id: 'add-stream', name: 'Add stream', note: 'A new virtual stream' },
];
export const panelId = (id: string) => `cockpit-${id}`;

/** The stream actions go to first: the live one, else the first running, else the first. */
export function defaultStream(streams: readonly StreamRef[]): StreamRef | null {
  return streams.find((s) => s.live) ?? streams.find((s) => s.running) ?? streams[0] ?? null;
}
/** Streams in action order: the target first, then the rest as listed. */
export function streamOrder(streams: readonly StreamRef[], target?: string | null): StreamRef[] {
  const first = streams.find((s) => s.id === target) ?? defaultStream(streams);
  return first ? [first, ...streams.filter((s) => s !== first)] : [];
}

const set = (s: StreamRef, field: string, value: string | null, what: string): Op =>
  ({ kind: 'post', path: `/api/streams/${s.id}/set`, body: { [field]: value }, say: `${s.id}: ${what}` });
const label = (verb: string, s: StreamRef, many: boolean) => (many ? `${verb} on ${s.id}${s.live ? ' (live)' : ''}` : verb);
const PIN: Action = { id: 'pin', label: 'Pin to the top', op: { kind: 'pin' } };
const UNPIN: Action = { id: 'pin', label: 'Unpin', op: { kind: 'pin' } };

/** Per-stream "set" actions: one per stream, the target first. */
function perStream(order: StreamRef[], verb: string, field: string, value: string | null, what: string): Action[] {
  return order.map((s) => ({ id: `set:${s.id}`, label: label(verb, s, order.length > 1), op: set(s, field, value, what) }));
}

export function buildItems(src: Sources, pins: ReadonlySet<string> = new Set()): Item[] {
  const order = streamOrder(src.streams, src.target);
  const first = order[0] ?? null;
  const out: Item[] = [];
  const add = (it: Item) => { out.push({ ...it, actions: [...it.actions, pins.has(it.id) ? UNPIN : PIN] }); };

  // Looks: the Look picker's list (on-air looks, plus Rotation); off-air ones list too, offered to put on air.
  if (order.length) add({ id: 'look:rotation', kind: 'look', title: 'Rotation', sub: 'Let the station pick looks', words: ['auto', 'any'], on: first?.look === null, actions: perStream(order, 'Set look', 'look', null, 'look → rotation') });
  for (const l of src.looks) {
    const facts: [string, string][] = [['Family', l.family]];
    if (l.author) facts.push(['By', l.author]);
    if (l.licence) facts.push(['Licence', l.licence]);
    if (l.credit) facts.push(['Credit', l.credit]);
    if (l.tags?.length) facts.push(['Tags', l.tags.join(', ')]);
    if (!l.onAir) facts.push(['On air', 'no: not in the rotation']);
    const onAirAct: Action = { id: 'onair', label: 'Put on air', op: { kind: 'post', path: '/api/broadcast/looks', body: { id: l.id, onAir: true }, say: `${l.name} is on air` } };
    add({
      id: `look:${l.id}`, kind: 'look', title: l.name, look: l.id,
      sub: `${l.family}${l.onAir ? '' : ' · off air'}${l.blurb ? ` · ${l.blurb}` : ''}`,
      words: [l.id, l.family, ...(l.tags ?? []), l.author ?? ''],
      facts, on: !!first && first.look === l.id,
      actions: l.onAir ? perStream(order, 'Set look', 'look', l.id, `look → ${l.name}`) : [onAirAct],
    });
  }

  // ozo fm stations: Tune in (the Stations card's call).
  for (const s of src.stations) {
    if (!s.tunable) continue;
    const current = (src.tuned ?? 'ozo-live') === s.id;
    add({ id: `station:${s.id}`, kind: 'station', title: s.title, sub: s.line, words: [s.id], on: current,
      actions: [{ id: 'tune', label: current ? 'Tune in (on now)' : 'Tune in', op: { kind: 'post', path: '/api/broadcast/station', body: { id: s.id === 'ozo-live' ? null : s.id }, say: `Tuning in ${s.title} on the next bar` } }] });
  }

  // Genres: Generate's on-air genres (the stream card's Genre field) and fm's genres (the blend's fm map).
  const blend = src.blend ?? null;
  if (order.length) add({ id: 'genre:rotation', kind: 'genre', title: 'Genre rotation', sub: "Back to the blend's own pick", words: ['auto'], on: first?.genre === null, actions: perStream(order, 'Set genre', 'genre', null, 'genre → rotation') });
  for (const g of src.genres) {
    const key = g.engine === 'fm' ? 'fmWeights' : 'weights';
    const w = blend ? (blend[key][g.id] ?? 0) : 0;
    const lean: Action = { id: 'lean', label: `Lean the blend toward ${g.name}`, op: { kind: 'post', path: '/api/broadcast/blend', body: { [key]: { [g.id]: Math.min(1, Math.round((w + 0.25) * 100) / 100) } }, say: `Blend leans toward ${g.name}` } };
    const out_: Action = { id: 'out', label: 'Take it out of the blend', op: { kind: 'post', path: '/api/broadcast/blend', body: { [key]: { [g.id]: 0 } }, say: `${g.name} is out of the blend` } };
    const acts: Action[] = g.engine === 'generate' ? [...perStream(order, 'Play', 'genre', g.id, `genre → ${g.name}`), lean] : [lean];
    if (w > 0) acts.push(out_);
    add({ id: `genre:${g.engine}:${g.id}`, kind: 'genre', title: g.name, sub: `${g.engine === 'fm' ? `fm genre${g.family ? ` · ${g.family}` : ''}` : 'Generate genre'}${w > 0 ? ` · in the blend ${Math.round(w * 100)}%` : ''}`,
      words: [g.id, ...(g.aliases ?? []), g.family ?? ''], on: g.engine === 'generate' && first?.genre === g.id, actions: acts });
  }

  // Picture: theme, lockup, mood, folof (the stream card's Picture tab).
  if (order.length) {
    const pic = (field: string, what: string, list: readonly Named[], none?: Named) => {
      for (const x of none ? [none, ...list] : list) {
        const value = x.id || null;
        const cur = (first as unknown as Record<string, string | null>)[field] ?? null;
        add({ id: `picture:${field}:${x.id || 'none'}`, kind: 'picture', title: `${what}: ${x.name}`, sub: x.note, words: [field, x.id], on: cur === value,
          actions: perStream(order, `Set ${what.toLowerCase()}`, field, value, `${what.toLowerCase()} → ${x.name}`) });
      }
    };
    pic('theme', 'Theme', src.themes.map((t) => ({ ...t, name: `${t.id} · ${t.name}` })));
    pic('lockup', 'Lockup', src.locks.map((t) => ({ ...t, name: `${t.id} · ${t.name}` })));
    pic('mood', 'Mood', src.moods, { id: '', name: "Genre's own" });
    pic('folof', 'folof', src.folofs, { id: '', name: 'Holo (no folof)' });
  }

  // Sound: each fm layer, Generate's parts, murum and its scenes (POST /api/broadcast/sound, partial patches).
  const snd = src.sound ?? null;
  const unknown = snd ? '' : ' · state unknown';
  const sound = (body: unknown, say: string): Op => ({ kind: 'post', path: '/api/broadcast/sound', body, say });
  for (const l of src.mixLayers) {
    const on = snd?.layers[l]?.on;
    add({ id: `sound:layer:${l}`, kind: 'sound', title: `${cap(l)} layer`, sub: `${on === undefined ? 'fm layer' : on ? 'plays' : 'off'}${unknown}`, words: [l, 'layer', on ? 'mute' : 'unmute'], on,
      actions: [{ id: 'toggle', label: on ? `Turn ${l} off` : `Turn ${l} on`, op: sound({ layers: { [l]: { on: !on } } }, `${cap(l)} ${on ? 'off' : 'on'}`) }] });
  }
  for (const p of src.generateParts) {
    const on = snd?.generate[p];
    add({ id: `sound:generate:${p}`, kind: 'sound', title: `Generate ${p}`, sub: `${on === undefined ? 'Generate part' : on ? 'plays' : 'off'}${unknown}`, words: [p, 'generate', 'part'], on,
      actions: [{ id: 'toggle', label: on ? `Turn ${p} off` : `Turn ${p} on`, op: sound({ generate: { [p]: !on } }, `Generate ${p} ${on ? 'off' : 'on'}`) }] });
  }
  const mOn = snd?.murum.on;
  add({ id: 'sound:murum', kind: 'sound', title: 'murum nature bed', sub: `${mOn === undefined ? 'Nature under the music' : mOn ? `on${snd!.murum.scene ? ` · ${snd!.murum.scene}` : ''}` : 'off'}${unknown}`, words: ['murum', 'nature', 'birds', 'water', 'rain'], on: mOn,
    actions: [{ id: 'toggle', label: mOn ? 'Turn murum off' : 'Turn murum on', op: sound({ murum: { on: !mOn } }, `murum ${mOn ? 'off' : 'on'}`) }] });
  for (const sc of src.murumScenes) {
    const cur = !!snd && snd.murum.on && snd.murum.scene === sc;
    add({ id: `sound:murum:${sc}`, kind: 'sound', title: `murum: ${sc}`, sub: `Nature scene${cur ? ' · on now' : ''}`, words: ['murum', 'scene', 'nature'], on: cur,
      actions: [{ id: 'scene', label: 'Play this scene under the music', op: sound({ murum: { on: true, scene: sc } }, `murum: ${sc}`) }] });
  }

  // Panels: scroll the cockpit to a section.
  for (const p of src.panels) add({ id: `panel:${p.id}`, kind: 'panel', title: p.name, sub: p.note, words: [p.id], actions: [{ id: 'go', label: 'Go to section', op: { kind: 'scroll', id: panelId(p.id) } }] });

  return safeItems(out);
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- matching and ranking ----------

/** Lower case, accents off, "&" as "and". */
export const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ');

export interface Indexed { item: Item; title: string; words: string; starts: string[]; aliases: readonly string[] }
/** Precompute once per item list; searching then only scans strings. */
export function index(items: readonly Item[]): Indexed[] {
  return items.map((item) => {
    const title = fold(item.title);
    return { item, title, words: fold([item.sub ?? '', ...(item.words ?? [])].join(' ')), starts: title.split(/[^a-z0-9]+/).filter(Boolean), aliases: sectionOf(item.kind).aliases };
  });
}

/** How well one term matches (lower is better), or -1. Tiers: exact title, title prefix, word start, section alias,
 *  title substring, other words (start, then substring), then a loose in-order match of the title. */
export function termScore(x: Indexed, t: string): number {
  if (x.title === t) return 0;
  if (x.title.startsWith(t)) return 1;
  if (x.starts.some((w) => w.startsWith(t))) return 2;
  if (x.aliases.some((a) => a === t || (t.length >= 3 && a.startsWith(t)))) return 3;
  if (x.title.includes(t)) return 4;
  if (x.words.split(/[^a-z0-9]+/).some((w) => w.startsWith(t))) return 5;
  if (x.words.includes(t)) return 6;
  if (t.length >= 2) {
    let j = 0, first = -1, last = -1;
    for (let i = 0; i < x.title.length && j < t.length; i++) if (x.title[i] === t[j]) { if (first < 0) first = i; last = i; j++; }
    if (j === t.length) { const gap = last - first + 1 - t.length; if (gap <= t.length * 2) return 7 + gap / 8; }
  }
  return -1;
}

export interface Hit { item: Item; score: number; section: string }
export interface SearchOpts { recent?: readonly string[]; pins?: readonly string[]; kind?: Kind | null; limit?: number; perSection?: number }

/** Search. Empty query: Pinned, Recent, then each section's first few. Otherwise every term must match; hits are ranked
 *  and grouped, sections ordered by their best hit. A recent pick lifts a match a little, never past a better tier. */
export function search(idx: readonly Indexed[], q: string, o: SearchOpts = {}): Hit[] {
  const pins = o.pins ?? [], recent = o.recent ?? [];
  const pool = o.kind ? idx.filter((x) => x.item.kind === o.kind) : idx;
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (!terms.length) {
    const byId = new Map(pool.map((x) => [x.item.id, x.item]));
    const out: Hit[] = [];
    const seen = new Set<string>();
    for (const id of pins) { const it = byId.get(id); if (it && !seen.has(id)) { seen.add(id); out.push({ item: it, score: 0, section: 'Pinned' }); } }
    for (const id of recent) { const it = byId.get(id); if (it && !seen.has(id) && out.length < 8 + pins.length) { seen.add(id); out.push({ item: it, score: 0, section: 'Recent' }); } }
    const per = o.kind ? (o.limit ?? 200) : (o.perSection ?? 5);
    for (const s of SECTIONS) {
      let n = 0;
      for (const x of pool) if (x.item.kind === s.kind && !seen.has(x.item.id) && n < per) { n++; out.push({ item: x.item, score: 1, section: s.title }); }
    }
    return out;
  }
  const hits: { x: Indexed; score: number }[] = [];
  for (const x of pool) {
    let sum = 0, ok = true, aliasOnly = true;
    for (const t of terms) { const s = termScore(x, t); if (s < 0) { ok = false; break; } sum += s; if (s !== 3) aliasOnly = false; }
    if (!ok) continue;
    // "shader" alone lists every look: keep them in their own order (on air first), not ranked against each other
    const r = recent.indexOf(x.item.id);
    const lift = r < 0 ? 0 : 0.5 - r / (2 * Math.max(1, recent.length));
    hits.push({ x, score: sum / terms.length - lift + (aliasOnly && x.item.sub?.includes('off air') ? 0.4 : 0) + (pins.includes(x.item.id) ? -0.3 : 0) });
  }
  hits.sort((a, b) => a.score - b.score);
  const limited = hits.slice(0, o.limit ?? 60);
  // group, sections in the order of their best hit (stable within a section)
  const best = new Map<Kind, number>();
  for (const h of limited) if (!best.has(h.x.item.kind)) best.set(h.x.item.kind, best.size);
  return limited
    .map((h, i) => ({ h, i }))
    .sort((a, b) => best.get(a.h.x.item.kind)! - best.get(b.h.x.item.kind)! || a.i - b.i)
    .map(({ h }) => ({ item: h.x.item, score: h.score, section: sectionOf(h.x.item.kind).title }));
}

// ---------- recent and pins ----------

export interface Memory { recent: string[]; pins: string[] }
export const RECENT_MAX = 12;
/** A pick goes to the front of Recent (once). */
export const remember = (m: Memory, id: string): Memory => ({ ...m, recent: [id, ...m.recent.filter((x) => x !== id)].slice(0, RECENT_MAX) });
export const togglePin = (m: Memory, id: string): Memory => ({ ...m, pins: m.pins.includes(id) ? m.pins.filter((x) => x !== id) : [...m.pins, id] });
export function readMemory(raw: unknown): Memory {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : []);
  return { recent: ids(r.recent).slice(0, RECENT_MAX), pins: ids(r.pins) };
}

// ---------- the key ----------

/** The loupe's scope in the shortcut registry: live while a Streams loupe is mounted. */
export const LOUPE_SCOPE = 'zone:streams';
/** ⌘K (Ctrl+K off the Mac): narrower than fetef's global ⌘K, so it wins while the zone is showing. ⌘⇧Space stays fetef. */
export const LOUPE_KEYS = ['Mod+k'] as const;
/** The routes the loupe belongs to (the Streams page and its cockpit breakout). */
export const isStreamsRoute = (hash: string) => /^#?\/command\/streams(\/cockpit)?\/?(\?.*)?$/.test(hash);
