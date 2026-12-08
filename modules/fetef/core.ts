// fetef, the power-user command center: the portable core. Pure (no React, no DOM, no ozo imports), so any app can
// search the same way and the tests need no browser.
//
// One index of entries from many sources (commands, pages, engines and presets, sounds, captures, kept moments, fm
// playlists, loves, design passes, docs, servers). A query may start with a scope (a typed prefix like "~" or a word
// like "sound:"); every remaining word must match. A match in the title beats one in the details; a habit (picked
// often, lately) lifts a match a little but never lets a weak match beat a strong one. Pins and recent picks fill the
// empty view. Macros chain picks.

/** The overlay's keys: ⌘K (it took over the old palette's key) and ⌘⇧Space. Neither is reserved by a browser or the
 *  system, and no other ozo command uses them (fetef.test.ts and the shortcuts tests check). */
export const FETEF_KEYS = ['Mod+k', 'Mod+Shift+Space'] as const;

/** What kind of thing an entry is. Each kind has a scope and its own actions. */
export type Kind = 'command' | 'page' | 'engine' | 'preset' | 'sound' | 'capture' | 'moment' | 'playlist' | 'love' | 'pass' | 'doc' | 'server' | 'macro' | 'sheet'
  /** starfield only (modules/fetef/starfield.ts): a place, one of its actions, a baton job. */
  | 'place' | 'action' | 'job';

export interface Entry {
  /** Unique across the index: `<kind>:<own id>`. */
  id: string;
  kind: Kind;
  title: string;
  sub?: string;
  /** Where it comes from (a group in the list when no scope is set). */
  area: string;
  /** Extra words matched weakly (tags, key, tempo, file name). */
  words?: string;
  /** An ozo route (#/…) it opens. */
  route?: string;
  /** A plain link it opens (a docs page, a server, a design pass). */
  url?: string;
  /** Audio it can preview (a /api/audio URL). */
  audio?: string;
  /** A project path, for Reveal. */
  path?: string;
  /** Small facts for the preview pane, in order. */
  facts?: [string, string][];
  /** A key chord it already has (shortcut registry commands). */
  chord?: string;
  /** Live state for servers: up or down. */
  up?: boolean;
  /** What Enter does, in words (starfield actions: "Show", "Open, confirm shows"). */
  verb?: string;
  /** Its own glyph (a src/ui/glyphs name) instead of its kind's: a pop's command shows the pop's icon. */
  glyph?: string;
}

export interface Scope { id: string; label: string; prefix: string; words: readonly string[]; kinds: readonly Kind[] }

/** Typed prefixes and words. Chosen to be easy to reach and not to clash with plain search text. */
export const SCOPES: readonly Scope[] = [
  { id: 'commands', label: 'Commands', prefix: '>', words: ['cmd', 'run'], kinds: ['command', 'macro', 'sheet'] },
  { id: 'pages', label: 'Pages', prefix: '/', words: ['page', 'go'], kinds: ['page'] },
  { id: 'engines', label: 'Engines', prefix: '#', words: ['engine', 'synth', 'preset'], kinds: ['engine', 'preset'] },
  { id: 'sounds', label: 'Sounds', prefix: '~', words: ['sound', 'lib'], kinds: ['sound'] },
  { id: 'captures', label: 'Captures', prefix: '^', words: ['capture', 'take'], kinds: ['capture'] },
  { id: 'fm', label: 'fm', prefix: '*', words: ['fm', 'moment', 'playlist'], kinds: ['moment', 'playlist'] },
  { id: 'loves', label: 'Loves', prefix: '+', words: ['love', 'taste'], kinds: ['love'] },
  { id: 'passes', label: 'Passes', prefix: '!', words: ['pass', 'design'], kinds: ['pass'] },
  { id: 'docs', label: 'Docs', prefix: '?', words: ['doc', 'docs'], kinds: ['doc'] },
  { id: 'servers', label: 'Servers', prefix: '@', words: ['server', 'health'], kinds: ['server'] },
  // starfield's own groups (modules/fetef/starfield.ts); ozo's index never holds these kinds.
  { id: 'places', label: 'Places', prefix: '=', words: ['place', 'places'], kinds: ['place'] },
  { id: 'actions', label: 'Actions', prefix: '&', words: ['action', 'actions'], kinds: ['action'] },
  { id: 'jobs', label: 'Jobs', prefix: '$', words: ['job', 'jobs', 'baton'], kinds: ['job'] },
];

export interface Parsed { scope: Scope | null; text: string; terms: string[] }

/** Splits a query into its scope (a prefix like "~", or a word like "sound:") and the words to match. */
export function parseQuery(q: string, forced: string | null = null): Parsed {
  let text = q.trimStart();
  let scope = forced ? SCOPES.find((s) => s.id === forced) ?? null : null;
  if (!scope) {
    const byPrefix = SCOPES.find((s) => text.startsWith(s.prefix));
    const word = /^([a-z]+):\s*/i.exec(text);
    const byWord = word ? SCOPES.find((s) => s.words.includes(word[1].toLowerCase()) || s.id === word[1].toLowerCase()) : undefined;
    if (byWord) { scope = byWord; text = text.slice(word![0].length); }
    else if (byPrefix) { scope = byPrefix; text = text.slice(byPrefix.prefix.length); }
  }
  text = text.trim();
  return { scope, text, terms: text.toLowerCase().split(/\s+/).filter(Boolean) };
}

/** Kinds rank in this order when scores tie: things you do first, then places, then things you have. */
export const KIND_WEIGHT: Record<Kind, number> = {
  command: 9, macro: 9, page: 8, engine: 7, preset: 6, sheet: 6, playlist: 6, server: 5, sound: 4, capture: 4, moment: 4, pass: 3, love: 3, doc: 2,
  action: 9, place: 8, job: 4,
};

function inOrder(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true;
  return false;
}
const boundary = (s: string, at: number) => at === 0 || /[\s\-_/:.·(]/.test(s[at - 1]!);

/**
 * How well one entry matches the words; 0 when any word misses. Per word: the title starts with it 100, a word of the
 * title starts with it 80, inside the title 55, its letters in order in the title (three or more) 30, in the details 22.
 * Then the average, plus 40 for an exact title, the kind's weight, less a little for long titles.
 */
export function score(e: Entry, terms: readonly string[]): number {
  if (!terms.length) return 0;
  const title = e.title.toLowerCase();
  const details = `${e.sub ?? ''} ${e.area} ${e.words ?? ''}`.toLowerCase();
  let sum = 0;
  for (const t of terms) {
    const at = title.indexOf(t);
    let s = 0;
    if (at === 0) s = 100;
    else if (at > 0) s = boundary(title, at) ? 80 : 55;
    else if (t.length >= 3 && inOrder(t, title)) s = 30;
    else if (details.includes(t)) s = 22;
    if (!s) return 0;
    sum += s;
  }
  return sum / terms.length + (title === terms.join(' ') ? 40 : 0) + KIND_WEIGHT[e.kind] - Math.min(title.length, 60) / 30;
}

/* Habits: picks are remembered with their last few times; each counts 1 today and half as much a week later. */

export interface Use { n: number; t: number; ts: number[] }
export const HALF_LIFE_DAYS = 7;
export const KEEP_TIMES = 8;
export const MAX_HABIT = 30;
const DAY = 86_400_000;

export function noteUse(prev: Use | undefined, now: number): Use {
  return { n: (prev?.n ?? 0) + 1, t: now, ts: [...(prev?.ts ?? []), now].slice(-KEEP_TIMES) };
}
export function habit(u: Use | undefined, now: number): number {
  if (!u?.n) return 0;
  const kept = u.ts.reduce((s, t) => s + 0.5 ** ((now - t) / (HALF_LIFE_DAYS * DAY)), 0);
  return kept * (Math.max(u.n, u.ts.length) / Math.max(1, u.ts.length));
}
/** What a habit adds to a match: quick at first, levelling off at MAX_HABIT (a plain match scores 22 to 140). */
export const habitBoost = (h: number) => (h > 0 ? Math.min(MAX_HABIT, Math.round(14 * Math.log2(1 + h) * 10) / 10) : 0);

export interface Found { entry: Entry; score: number; section: string }
export const TOP = 'Top hit';
export const PINNED = 'Pinned';
export const RECENT = 'Recent';

/** Section name for an entry when nothing narrows the search. */
export const sectionOf = (e: Entry) => SCOPES.find((s) => s.kinds.includes(e.kind))?.label ?? e.area;

export interface FindOpts { scope?: string | null; uses?: Record<string, Use>; pins?: readonly string[]; now?: number; perSection?: number; limit?: number }

/**
 * Finds and orders. With words: the best match first as the Top hit, then each section, strongest section first, so a
 * close match is never buried. Without words: pins, then recent picks, then (in a scope) the scope's entries.
 */
export function find(index: readonly Entry[], q: string, o: FindOpts = {}): Found[] {
  const { scope, terms } = parseQuery(q, o.scope ?? null);
  const now = o.now ?? Date.now();
  const uses = o.uses ?? {};
  const pins = o.pins ?? [];
  const pool = scope ? index.filter((e) => scope.kinds.includes(e.kind)) : index;
  const limit = o.limit ?? 80;
  if (!terms.length) {
    const byId = new Map(pool.map((e) => [e.id, e]));
    const pinned = pins.map((id) => byId.get(id)).filter((e): e is Entry => !!e).map((entry) => ({ entry, score: 0, section: PINNED }));
    const seen = new Set(pins);
    const recent = Object.entries(uses).filter(([id]) => !seen.has(id) && byId.has(id)).sort((a, b) => b[1].t - a[1].t).slice(0, 8)
      .map(([id]) => ({ entry: byId.get(id)!, score: 0, section: RECENT }));
    for (const r of recent) seen.add(r.entry.id);
    const rest = scope ? pool.filter((e) => !seen.has(e.id)).slice(0, limit).map((entry) => ({ entry, score: 0, section: scope.label })) : [];
    return [...pinned, ...recent, ...rest].slice(0, limit);
  }
  const hits: Found[] = [];
  for (const e of pool) {
    const s = score(e, terms);
    if (s > 0) hits.push({ entry: e, score: s + habitBoost(habit(uses[e.id], now)) + (pins.includes(e.id) ? 6 : 0), section: scope ? scope.label : sectionOf(e) });
  }
  if (!hits.length) return [];
  hits.sort((a, b) => b.score - a.score);
  if (scope) return hits.slice(0, limit);
  const [best, ...others] = hits;
  const per = o.perSection ?? 6;
  const groups = new Map<string, Found[]>();
  for (const h of others) { const g = groups.get(h.section) ?? []; if (g.length < per) g.push(h); groups.set(h.section, g); }
  const ordered = [...groups.values()].sort((a, b) => b[0]!.score - a[0]!.score).flat();
  return [{ ...best!, section: TOP }, ...ordered].slice(0, limit);
}

/* Macros: a named chain of picks, each an entry and one of its actions, run in order. */

export interface Step { entry: string; action: string; label: string }
export interface Macro { id: string; name: string; steps: Step[] }

export const macroEntry = (m: Macro): Entry => ({
  id: `macro:${m.id}`, kind: 'macro', title: m.name, area: 'Macros', sub: m.steps.map((s) => s.label).join(' → '),
  words: m.steps.map((s) => s.label).join(' '), facts: m.steps.map((s, i) => [`${i + 1}`, s.label]),
});

/** A macro's steps that still resolve in the index (an entry gone since leaves a gap, reported, never guessed). */
export function resolveMacro(m: Macro, index: readonly Entry[]): { ok: { step: Step; entry: Entry }[]; missing: Step[] } {
  const byId = new Map(index.map((e) => [e.id, e]));
  const ok: { step: Step; entry: Entry }[] = [], missing: Step[] = [];
  for (const s of m.steps) { const e = byId.get(s.entry); if (e) ok.push({ step: s, entry: e }); else missing.push(s); }
  return { ok, missing };
}

/* Safety: text shaped like a key or token never enters the index (an index can be served whole). */
const KEYISH = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_[A-Za-z0-9_]{20,}/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\blive_[A-Za-z0-9]{16,}/g, /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /(?<![A-Za-z0-9+_-])(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Z])(?=[A-Za-z0-9+_-]*[a-z])[A-Za-z0-9+_-]{40,}={0,2}/g,
];
export const scrub = (s: string): string => KEYISH.reduce((t, re) => t.replace(re, '[hidden]'), s);
export function clean(e: Entry): Entry {
  const out: Entry = { ...e, title: scrub(e.title) };
  if (e.sub !== undefined) out.sub = scrub(e.sub);
  if (e.words !== undefined) out.words = scrub(e.words);
  if (e.facts) out.facts = e.facts.map(([k, v]) => [k, scrub(v)]);
  return out;
}

/** A short fingerprint of an index (FNV-1a over its JSON, plus the count): a screen fetches again only when it changed. */
export function fingerprint(list: readonly Entry[]): string {
  let h = 0x811c9dc5;
  const s = JSON.stringify(list);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${list.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

/** The phone link for an ozo route: the tailnet name on the page's own port, over https (tailscale serve). */
export const tailnetLink = (host: string | null, port: string, route: string): string | null =>
  host ? `https://${host}${port ? `:${port}` : ''}/#${route.startsWith('/') ? route : `/${route}`}` : null;
