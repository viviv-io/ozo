// starfield sky: the director's pure parts. What's waiting (GET /api/attention, ranked most important first) becomes,
// now and then, one calm sky event that points at one item. Scheduling, the target, the mood, the snooze and where an
// item opens all live here, with no DOM, so they are tested on their own (director.test.ts).

/** Where an item opens (the API's shape, modules/station/attention.ts). */
export type Open = { kind: 'pass'; pass: string } | { kind: 'page'; port: number; path: string };
export interface AttentionItem { id: string; source: string; title: string; detail?: string; ageDays: number; weight: number; open: Open }
export interface Attention { count: number; bySource: Record<string, number>; items: AttentionItem[] }

/** Where the items come from. The API already merges its sources server-side (OZO_ATTENTION_FILES adds lists); a
 *  page can plug in another (a fixture, a test, a different server) with `setAttentionSource`. */
export type AttentionSource = () => Promise<Attention>;
export const apiSource = (url = '/api/attention'): AttentionSource => async () => {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`attention ${r.status}`);
  return normalize(await r.json());
};
/** Tolerant reading of the API's answer: anything malformed becomes "nothing waiting". */
export function normalize(raw: unknown): Attention {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Attention>;
  const items = Array.isArray(o.items) ? o.items.filter((i): i is AttentionItem => !!i && typeof i.id === 'string' && typeof i.title === 'string' && !!i.open) : [];
  return { count: typeof o.count === 'number' ? o.count : items.length, bySource: o.bySource ?? {}, items };
}

/** A stable 32-bit hash of a string (FNV-1a), for seeds. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export type Frequency = 'calm' | 'normal' | 'lively';
export const FREQ_FACTOR: Record<Frequency, number> = { calm: 0.5, normal: 1, lively: 2 };

/** Milliseconds until the next event, or null when nothing waits (calm: no events). More waiting and older waits
 *  come sooner; jitter (rand 0..1) makes the interval irregular. Clamped to 1.5..20 minutes before jitter. */
export function eventGapMs(count: number, oldestAgeDays: number, freq: Frequency, rand: number): number | null {
  if (count <= 0) return null;
  const busy = 1 + Math.log2(1 + count) * 0.6;
  const old = 1 + Math.log2(1 + Math.max(0, oldestAgeDays)) * 0.25;
  const minutes = Math.min(20, Math.max(1.5, 12 / busy / old / FREQ_FACTOR[freq]));
  return Math.round(minutes * (0.65 + 0.7 * Math.min(1, Math.max(0, rand))) * 60_000);
}

/** The item an event points at: drawn from the ranked list with weights that fall off with rank, so the most
 *  important comes up most often, skipping the ones shown recently (unless nothing else is left). */
export function pickTarget(items: readonly AttentionItem[], recent: readonly string[], rand: number): AttentionItem | null {
  if (!items.length) return null;
  const fresh = items.filter((i) => !recent.includes(i.id));
  const pool = (fresh.length ? fresh : items).slice(0, 12);
  const w = pool.map((_, i) => 1 / (1 + i) ** 1.4);
  let x = Math.min(0.999999, Math.max(0, rand)) * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { x -= w[i]!; if (x < 0) return pool[i]!; }
  return pool[pool.length - 1]!;
}

export type EventKind = 'comet' | 'flare' | 'wormhole';
export const EVENT_KINDS: readonly EventKind[] = ['comet', 'flare', 'wormhole'];
/** One of the three kinds, seeded by the item and how many events came before, so it rotates. */
export const kindFor = (id: string, n: number): EventKind => EVENT_KINDS[(hash(id) + n) % 3]!;

/** Where on screen (0..1, y down) an event settles: the upper left, clear of the edges and out of the middle where the
 *  page's own content sits (the owner, 7 Dec 2026: "can these waiting for me things go off to the left"), seeded by the item. */
export function placeFor(id: string, n = 0): { x: number; y: number } {
  const h = hash(`${id}:${n}`);
  return { x: 0.1 + ((h & 0xffff) / 0xffff) * 0.18, y: 0.2 + ((h >>> 16) / 0xffff) * 0.32 };
}

/** A title short enough to read from across the room. */
export function shortTitle(t: string, n = 34): string {
  const s = t.replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1); const sp = cut.lastIndexOf(' ');
  return `${(sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:…-]+$/, '')}…`;
}

export type SkyMood = 'idle' | 'waiting' | 'listening' | 'done';
/** One mood at a time: listening while he types or picks, done for a few seconds after an item clears, waiting
 *  while anything waits, idle when nothing does. */
export function moodFor(s: { count: number; typingUntil: number; doneUntil: number; now: number }): SkyMood {
  if (s.now < s.typingUntil) return 'listening';
  if (s.now < s.doneUntil) return 'done';
  return s.count > 0 ? 'waiting' : 'idle';
}
/** An item cleared when the count drops (not on the first fetch). */
export const cleared = (prev: number | null, next: number) => prev !== null && next < prev;

// ---------------------------------------------------------------- settings and snooze (localStorage)
export interface EventSettings { enabled: boolean; frequency: Frequency; snoozeUntil: number }
export const DEFAULT_EVENTS: EventSettings = { enabled: true, frequency: 'normal', snoozeUntil: 0 };
export const EVENTS_KEY = 'starfield.sky.events.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'> | null;
const store = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadEvents(s: Store = store()): EventSettings {
  try {
    const o = JSON.parse(s?.getItem(EVENTS_KEY) ?? 'null') as Partial<EventSettings> | null;
    if (!o) return { ...DEFAULT_EVENTS };
    return { enabled: o.enabled !== false, frequency: o.frequency && o.frequency in FREQ_FACTOR ? o.frequency : 'normal', snoozeUntil: Number(o.snoozeUntil) || 0 };
  } catch { return { ...DEFAULT_EVENTS }; }
}
export function saveEvents(e: EventSettings, s: Store = store()) { try { s?.setItem(EVENTS_KEY, JSON.stringify(e)); } catch { /* private mode */ } }

/** When a snooze ends: an hour from now, or tomorrow at 07:00 local time. */
export function snoozeEnd(kind: 'hour' | 'tomorrow', now: Date): number {
  if (kind === 'hour') return now.getTime() + 3_600_000;
  const t = new Date(now); t.setDate(t.getDate() + 1); t.setHours(7, 0, 0, 0);
  return t.getTime();
}
export const snoozed = (e: EventSettings, now: number) => now < e.snoozeUntil;
/** Events run when switched on and not snoozed. */
export const eventsActive = (e: EventSettings, now: number) => e.enabled && !snoozed(e, now);

// ---------------------------------------------------------------- where an item opens
const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/;
/** A pass opens the Designs inbox (:4377/p/<pass>/); a page opens at :<port><path>. Same host as this page: loopback
 *  on the Mac (http), the https tailnet name otherwise. */
export function openUrl(open: Open, loc: { protocol: string; hostname: string } = location): string {
  const local = LOOPBACK.test(loc.hostname);
  const base = local ? `http://127.0.0.1` : `https://${loc.hostname}`;
  if (open.kind === 'pass') return `${base}:4377/p/${encodeURIComponent(open.pass)}/`;
  const path = open.path.startsWith('/') ? open.path : `/${open.path}`;
  return `${base}:${open.port}${path}`;
}
