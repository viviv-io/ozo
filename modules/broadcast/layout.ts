// The overlay layout: shared by the server (kept in the station catalog) and the page. No Node imports here.
export type Corner = 'tl' | 'tr' | 'bl' | 'br';
/** The six overlay systems from the stream-overlays design pass (6 Dec 2026). D launches, F is next. */
export type ThemeId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export const THEMES: readonly { id: ThemeId; name: string; note: string }[] = [
  { id: 'A', name: 'Glass', note: 'soft glass panels, ecto accents, calm on any background' },
  { id: 'B', name: 'Minimal mono', note: 'no boxes: thin type and hairlines over a bottom scrim' },
  { id: 'C', name: 'Tape deck', note: 'cassette labels, spectrum stripes, LED VU' },
  { id: 'D', name: 'Terminal / scope', note: 'phosphor monospace, scanlines, a live scope trace' },
  { id: 'E', name: 'Broadcast TV', note: 'bold lower third, tabs, a ticker that always carries the credit' },
  { id: 'F', name: 'Spectrum rail', note: 'crisp glass on one timeline rail: past, now, up next' },
];
export const THEME_DEFAULT: ThemeId = 'D';
/** The maker credit lockups. L3 is the default; L4 (marks only) suits small or busy spots. */
export type LockId = 'L1' | 'L2' | 'L3' | 'L4';
export const LOCKS: readonly { id: LockId; name: string }[] = [
  { id: 'L1', name: 'powered by ozo · viviv streams' },
  { id: 'L2', name: 'ozo — a viviv stream' },
  { id: 'L3', name: 'streamed with ozo by viviv' },
  { id: 'L4', name: 'ozo | viviv, marks only' },
];
/** The pieces a theme places in a corner. */
export type OverlaySlot = 'ident' | 'nowPlaying' | 'credit' | 'poll';
/** The owner's changes to one theme: accent colour (#rrggbb), panel opacity (0.3-1), corner per piece. */
export interface ThemeCustom { accent?: string; opacity?: number; corners?: Partial<Record<OverlaySlot, Corner>> }

/** Which overlays show, the theme and lockup, and each theme's customisations. The credit watermark has no switch. */
export interface OverlayLayout {
  nowPlaying: { on: boolean; pos: Corner }; badge: { on: boolean; pos: Corner }; poll: { on: boolean; pos: Corner }; steering: { on: boolean; pos: Corner };
  bursts: { on: boolean }; credit: { pos: Corner }; viewers: { on: boolean };
  /** The Control spotlight (the keys you jam on air): allowed on this stream (absent: allowed). It shows only while the
   *  cockpit turns it on and jam is armed and played (src/pages/broadcast/controlSpot.ts). */
  control?: { on: boolean };
  /** The "in active development" watermark, top centre (8 Dec 2026: the owner asked for one while the stream is built). */
  devMark: { on: boolean };
  theme: ThemeId; lockup: LockId; custom: Partial<Record<ThemeId, ThemeCustom>>;
  /** How cards come and go (optional; vapour when unset): vapour in and out, vapour out only, or a plain fade. Comfort
   *  (Reduce Motion, Calm visuals, Performance mode) always fades. From the viviv-media design pass, 6 Dec 2026. */
  cardMotion?: CardMotion;
}
export type CardMotion = 'vapor' | 'vapor-out' | 'fade';
export const CARD_MOTIONS: readonly CardMotion[] = ['vapor', 'vapor-out', 'fade'];
export const OVERLAY_DEFAULTS: OverlayLayout = {
  nowPlaying: { on: true, pos: 'bl' }, badge: { on: true, pos: 'tr' }, poll: { on: true, pos: 'tl' }, steering: { on: true, pos: 'tl' }, bursts: { on: true }, credit: { pos: 'br' }, viewers: { on: true }, control: { on: true }, devMark: { on: true },
  theme: THEME_DEFAULT, lockup: 'L3', custom: {},
};
const CORNERS: readonly Corner[] = ['tl', 'tr', 'bl', 'br'];
const isTheme = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v);
const isLock = (v: unknown): v is LockId => LOCKS.some((l) => l.id === v);
/** One theme's customisation, cleaned: a #rrggbb accent, an opacity in 0.3-1, known corners only. */
export function cleanCustom(v: unknown): ThemeCustom {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, out: ThemeCustom = {};
  if (typeof o.accent === 'string' && /^#[0-9a-f]{6}$/i.test(o.accent)) out.accent = o.accent.toLowerCase();
  if (typeof o.opacity === 'number' && isFinite(o.opacity)) out.opacity = Math.max(0.3, Math.min(1, o.opacity));
  if (o.corners && typeof o.corners === 'object') {
    const c: Partial<Record<OverlaySlot, Corner>> = {};
    for (const k of ['ident', 'nowPlaying', 'credit', 'poll'] as const) { const x = (o.corners as Record<string, unknown>)[k]; if (CORNERS.includes(x as Corner)) c[k] = x as Corner; }
    if (Object.keys(c).length) out.corners = c;
  }
  return out;
}
/** A saved layout (or a patch to one) merged over a base, field by field, with anything unknown dropped. */
export function mergeLayout(base: OverlayLayout, patch: unknown): OverlayLayout {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>, out = structuredClone(base);
  out.devMark ??= { ...OVERLAY_DEFAULTS.devMark }; // layouts saved before the watermark existed
  for (const k of ['nowPlaying', 'badge', 'poll', 'steering', 'bursts', 'viewers', 'credit', 'devMark', 'control'] as const) {
    const v = p[k] as Record<string, unknown> | undefined; if (!v || typeof v !== 'object') continue;
    if (k === 'control') out.control ??= { on: true };
    const cur = out[k] as Record<string, unknown>;
    if (typeof v.on === 'boolean' && k !== 'credit') cur.on = v.on;
    if (CORNERS.includes(v.pos as Corner) && 'pos' in cur) cur.pos = v.pos;
  }
  if (isTheme(p.theme)) out.theme = p.theme;
  if (isLock(p.lockup)) out.lockup = p.lockup;
  if (CARD_MOTIONS.includes(p.cardMotion as CardMotion)) out.cardMotion = p.cardMotion as CardMotion;
  if (p.custom && typeof p.custom === 'object') for (const [id, c] of Object.entries(p.custom as Record<string, unknown>)) {
    if (!isTheme(id)) continue;
    if (c === null) { delete out.custom[id]; continue; }
    out.custom[id] = { ...out.custom[id], ...cleanCustom(c), ...(c && typeof c === 'object' && 'corners' in c ? { corners: { ...out.custom[id]?.corners, ...cleanCustom(c).corners } } : {}) };
  }
  return out;
}

/** The full-frame cards: starting soon, be right back, and ending. The music keeps playing under them. */
export type ScreenCard = 'starting' | 'brb' | 'ending';
export const CARDS: Record<ScreenCard, { title: string; line: string }> = {
  starting: { title: 'starting soon', line: 'the visuals are warming up' },
  brb: { title: 'be right back', line: 'the music keeps playing' },
  ending: { title: 'thanks for listening', line: 'back soon, same frequency' },
};
/** What the output page needs from the station besides the feed: the card on screen and the title coming up next. */
export interface ScreenState {
  card: ScreenCard | null; upNext: string | null;
  /** "Hear it here" on the output page: null until the page reports it. monitorSeq bumps on every change, so the
   *  page applies a dashboard change once and never undoes its own. */
  monitor: boolean | null; monitorSeq: number;
  /** Live viewers for the overlay (null: show nothing). sim is always false (legacy field). */
  viewers: { total: number | null; sim: boolean };
  /** The Twitch channel, for the cards (twitch.tv/<channel>). */
  twitch: string | null;
  /** The output device the dashboard picked for the stream mix (null: the page's own choice); sinkSeq bumps on each pick. */
  sink: StreamOutPick | null; sinkSeq: number;
}
/** An audio output device as the page names it (deviceId is per site, never a machine name). */
export interface StreamOutPick { id: string; label: string }
/** Where the stream mix plays out (for the capture: BlackHole 2ch), as the output page reports it. */
export interface StreamOut {
  /** The device the mix is playing to now, or null (not playing out: nothing found, or not allowed yet). */
  device: StreamOutPick | null;
  /** The browser hides device names until audio devices are allowed once. */
  needsPermission: boolean;
  /** Whether a BlackHole device is there at all. */
  blackhole: boolean;
  devices: StreamOutPick[];
  error: string | null;
}
/** The stream mix's device: a saved pick that is still there (by id, then by name), else BlackHole, else none. */
export function pickStreamOut(devices: readonly StreamOutPick[], saved: StreamOutPick | null): StreamOutPick | null {
  if (saved) { const hit = devices.find((d) => d.id === saved.id) ?? devices.find((d) => d.label === saved.label); if (hit) return hit; }
  return devices.find((d) => /blackhole\s*2ch/i.test(d.label)) ?? devices.find((d) => /blackhole/i.test(d.label)) ?? null;
}
export const STREAM_OUT_KEY = 'ozo.broadcast:streamOut';
