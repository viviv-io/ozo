// A virtual stream: the output page opened by the virtual station (station-virtual/) in a headless browser, one per
// stream. The page's address says which stream it is, where its chunks go (a loopback port the runner listens on) and
// its own look: theme, lockup and genre. Such a page never touches the main station: no "Hear it here", no output
// device, no preview frames, no chat effects, and its chunks never reach the station's ingest. Pure (tested).
import { findGenre } from '../../../modules/broadcast/chat/owner';
import { LOCKS, THEMES, type LockId, type ThemeId } from '../../../modules/broadcast/layout';
import { parseHide, type OverlayPiece } from '../../../modules/broadcast/overlayPick';
import { parseCapture, type CaptureSource } from '../../../modules/broadcast/dashboardCapture';
import { driftFirst, driftSpecFrom, driftSpecParams } from '../../../modules/folof/drift';

export interface VirtualOpts {
  /** The stream's id from the runner's config (a-z, 0-9 and -, up to 24). */
  id: string;
  /** The loopback port the runner's ingest listens on. */
  port: number;
  theme: ThemeId | null;
  lockup: LockId | null;
  /** A genre id from GENRES_ON_AIR. */
  genre: string | null;
  /** A Holo look id to hold (null: the station's rotation). */
  look: string | null;
  /** A mood id for the voices layer (null: the genre's own). */
  mood: string | null;
  /** Step through every look on air, a few seconds each, so the runner can check each one draws (run.ts scan). */
  scan: boolean;
  /** The runner's one-off ingest token (hex), so only the page it opened can feed its encoder. */
  token: string | null;
  /** Overlay pieces this stream hides (?hide=poll,bursts; picked on the Streams page). */
  hide: OverlayPiece[];
  /** A folof preset as the picture (?folof=voxel-shell; null: Holo). Checked against folof's presets when it loads. */
  folof: string | null;
  /** The folof layer follows folof's control channel (default on; ?control=0 keeps it deaf). */
  folofControl: boolean;
  /** folof's drift in one line (`voxel-shell:3,prism-drift:1 hold=90 meld=4`; the page takes the overlay's own options
   *  ?drift=…&hold=…), or null. A drift alone starts folof on its first look. */
  drift: string | null;
  /** Canvas capture region (`starfield-dashboard`); null = off. */
  capture: CaptureSource | null;
}

/** ?folof=<preset id>&control=0|1, plus the overlay's drift options (?drift=a:3,b:1&hold=90…), from a broadcast
 *  page's query (the main station's too). Ids are only shape-checked here; the folof layer drops ones that aren't
 *  presets. A drift without ?folof starts on the drift's first look. */
export function parseFolof(q: URLSearchParams): { folof: string | null; folofControl: boolean; drift: string | null } {
  const f = q.get('folof'), drift = driftSpecFrom(q);
  const folof = f && /^[a-z0-9-]{1,48}$/.test(f) ? f : drift ? driftFirst(drift) : null;
  return { folof, folofControl: q.get('control') !== '0', drift };
}

/** From the hash's query (after "?"): null unless it names a virtual stream with a valid port. */
export function parseVirtual(query: string): VirtualOpts | null {
  const q = new URLSearchParams(query);
  const id = q.get('virtual'), port = Number(q.get('ingest'));
  if (!id || !/^[a-z0-9-]{1,24}$/.test(id)) return null;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  const t = q.get('theme')?.toUpperCase() ?? '', l = q.get('lockup')?.toUpperCase() ?? '';
  const theme = THEMES.find((x) => x.id === t)?.id ?? null;
  const lockup = LOCKS.find((x) => x.id === l)?.id ?? null;
  const g = q.get('genre'); const genre = g ? findGenre(g)?.id ?? null : null;
  const lk = q.get('look'); const look = lk && /^[a-z0-9-]{1,48}$/.test(lk) ? lk : null;
  const md = q.get('mood'); const mood = md && /^[a-z-]{1,24}$/.test(md) ? md : null;
  const tk = q.get('t'); const token = tk && /^[0-9a-f]{16,64}$/.test(tk) ? tk : null;
  return { id, port, theme, lockup, genre, look, mood, scan: q.get('scan') === '1', token, hide: parseHide(q.get('hide')), capture: parseCapture(q.get('capture')), ...parseFolof(q) };
}

/** Where a virtual page sends its chunks: the runner's loopback port, never another host. */
export const ingestUrl = (v: VirtualOpts, page: string) => `ws://127.0.0.1:${v.port}/ingest?page=${encodeURIComponent(page)}&stream=${v.id}${v.token ? `&t=${v.token}` : ''}`;

/** A shuffle seed of the stream's own, so streams started together don't open on the same look. */
export const seedFor = (v: VirtualOpts | null, now: number) => ((v ? [...v.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), now >>> 0) : now) >>> 0) || 1;

/** The Holo layer isn't drawing: near black with almost no spread (overlays aside). Floors from looks seen working
 *  headless (a dim scope ring: luma 6+, spread 8+); dust on black measures under 3 and 4. */
export const DARK = { luma: 4, spread: 5 } as const;
export const dark = (luma: number | null, spread: number | null) => luma !== null && spread !== null && luma < DARK.luma && spread < DARK.spread;

/** A change from the stream manager (the Streams page's pickers), checked and applied to the stream's options; returns
 *  only the fields that changed. Unknown themes, lockups and genres are ignored; null puts the station's back. */
export function virtualSet(v: VirtualOpts, raw: Record<string, unknown>): Partial<Pick<VirtualOpts, 'theme' | 'lockup' | 'genre' | 'look' | 'mood' | 'hide' | 'folof' | 'drift' | 'capture'>> {
  const ch: Partial<Pick<VirtualOpts, 'theme' | 'lockup' | 'genre' | 'look' | 'mood' | 'hide' | 'folof' | 'drift' | 'capture'>> = {};
  const str = (k: string) => (typeof raw[k] === 'string' && raw[k] ? String(raw[k]) : null);
  if ('theme' in raw) { const t = THEMES.find((x) => x.id === str('theme')?.toUpperCase())?.id ?? null; if (t || raw.theme === null) ch.theme = t; }
  if ('lockup' in raw) { const l = LOCKS.find((x) => x.id === str('lockup')?.toUpperCase())?.id ?? null; if (l || raw.lockup === null) ch.lockup = l; }
  if ('genre' in raw) { const g = str('genre'); const id = g ? findGenre(g)?.id ?? null : null; if (id || raw.genre === null) ch.genre = id; }
  if ('look' in raw) { const k = str('look'); if (!k || /^[a-z0-9-]{1,48}$/.test(k)) ch.look = k; }
  if ('mood' in raw) { const m = str('mood'); if (!m || /^[a-z-]{1,24}$/.test(m)) ch.mood = m; }
  if ('folof' in raw) { const f = str('folof'); if (!f || /^[a-z0-9-]{1,48}$/.test(f)) ch.folof = f; }
  if ('drift' in raw) { const d = str('drift')?.trim() || null; if (!d || driftSpecParams(d)) ch.drift = d; }
  if ('hide' in raw) { const h = parseHide(typeof raw.hide === 'string' ? raw.hide : null); if (h.join(',') !== v.hide.join(',')) ch.hide = h; }
  if ('capture' in raw) { const c = parseCapture(typeof raw.capture === 'string' ? raw.capture : null); if (c !== v.capture) ch.capture = c; }
  for (const k of Object.keys(ch) as (keyof typeof ch)[]) if (v[k] === ch[k]) delete ch[k];
  Object.assign(v, ch);
  return ch;
}
