// The overlays, drawn into the output frame itself (a 2D canvas pass over Holo's picture), so they are in the video
// and not only on screen. Six themes from the stream-overlays design pass (6 Dec 2026), all drawn by this one
// renderer from the data in themes.ts: A Glass, B Minimal mono, C Tape deck, D Terminal / scope (the launch theme),
// E Broadcast TV, F Spectrum rail. The maker credit is a lockup (L3 "streamed with ozo by viviv" by default, L1, L2,
// L4), always with the spectrum underline so the viviv tie holds, in the theme's own ink (phosphor in D). Pieces: the
// station ident (lockup bug at 62%, full bright on scene changes, live, clock, viewers), now playing, up next, the chat
// steering line, the poll, reaction bursts, the viviv badge on original looks, the licence credit on every third-party
// look (always, no switch), full-frame cards (starting soon, be right back, ending) with ozo.viviv.io, and the owner's
// fun: a toast, blackout, spotlight, the keygen intro, hyperspace, emoji rain and confetti.
// Every size is in 1080p pixels; title-safe margins are 96 × 54.
import { MARK } from '../../brand';
import { takesSpectrum, VIVIV_SHEEN, VIVIV_WORD_ASPECT, vivivWordSvg } from '../../brand/viviv';
import { vaporCalm, vaporGlyphs, vaporPose } from '../../brand/vapor';
import { CARDS, type CardMotion, type Corner, type LockId, type OverlayLayout, type ScreenCard, type ThemeId } from '../../../modules/broadcast/layout';
import type { PollView } from '../../../modules/broadcast/chat/poll';
import type { GlyphPart } from 'maia-ui';
import { AMBER, colour, ECTO, MONO, PINK, SANS, themed, VIO, withAlpha, type ThemeSpec } from './themes';
import { drawKeysSpot, placeSpot, SPOT_H, SPOT_W, type ControlSpotView, type Rect } from './controlSpot';
import { DOIN_IT_LIVE, type LiveFunView } from './liveFun';

export { ECTO };
export const W = 1920, H = 1080;
export const MX = 96, MY = 54;
/** F's rail: the bottom timeline every piece hangs from. */
export const RAIL = { x0: MX, x1: W - MX, y: H - 120 };
const ON_RAIL = H - 150;
const TICKER_H = 64;
/** The maker bug's resting opacity, and how long it stays bright after a scene change. */
export const BUG_DIM = 0.62, BUG_BRIGHT_S = 3.5, BUG_FADE_S = 0.6;

/** The owner's on-screen fun, as the engine works it out each frame. */
export interface OwnerVisuals {
  toast: string | null;
  /** 0 (none) .. 1 (black, only the credit). */
  blackout: number;
  spotlight: { name: string; line: string; t: number } | null;
  /** The keygen intro card's age in seconds (null: not showing). */
  keygen: number | null;
  /** The owner's !card: its lines, the big last line and its age in seconds (null: not showing). */
  term: { lines: string[]; big: string; age: number } | null;
  /** Hyperspace's age in seconds (null: not showing). */
  hyperspace: number | null;
  /** The genre list, while !genres shows it. */
  genres: string[] | null;
  /** The ozo mark's spin in turns (!rewind). */
  spin: number;
  frozen: boolean;
}
export const NO_OWNER: OwnerVisuals = { toast: null, blackout: 0, spotlight: null, keygen: null, term: null, hyperspace: null, genres: null, spin: 0, frozen: false };

export interface OverlayState {
  now: { title: string; kind: 'song' | 'generate'; progress: number;
    /** What is on air when it is made live: an ozo fm station (with its glyph) or the blend's genre. */
    label?: string; by?: 'station' | 'genre'; glyph?: OverlayGlyph | null } | null;
  /** A list card (!stations, !looks, !commands, or the cheat sheet cycling in). */
  list?: ListCard | null;
  look: { name: string; original: boolean; credit: string | null } | null;
  poll: PollView | null;
  steering: string | null;
  upNext: string | null;
  card: ScreenCard | null;
  /** The bug's opacity: BUG_DIM at rest, 1 just after a scene change (see bugAlpha). */
  bug: number;
  /** Local time as HH:MM. */
  clock: string;
  /** Live viewers (null: show nothing); sim marks the local test count. */
  viewers: { total: number | null; sim: boolean } | null;
  /** The Twitch channel, shown on the cards. */
  twitch: string | null;
  /** The output level 0..1 and the latest waveform, for A's equaliser, C's VU and D's scope. */
  level: number;
  wave: Float32Array | null;
  /** A theme chat or the owner picked, until the saved setting catches up (null: the saved theme). */
  theme: ThemeId | null;
  /** The time in seconds, for the ticker's roll. */
  t: number;
  owner: OwnerVisuals;
  /** The Control spotlight (controlSpot.ts): a control the owner plays live, while it is in use (null: nothing). */
  control?: ControlSpotView | null;
  /** WE'RE DOIN IT LIVE micro overlays (liveFun.ts); drawn when layout.devMark is on. */
  liveFun?: LiveFunView | null;
}

/** A station glyph as data (ozo fm's glyphs.ts, drawn here on the canvas instead of by maia-ui's GlyphMark). */
export interface OverlayGlyph { parts: readonly GlyphPart[]; grid: number; tint: string; ink: string }
export interface ListCard { title: string; rows: { label: string; hint?: string; glyph?: OverlayGlyph | null }[]; foot?: string[] }

export function bugAlpha(sinceChange: number): number {
  if (sinceChange < BUG_BRIGHT_S) return 1;
  if (sinceChange < BUG_BRIGHT_S + BUG_FADE_S) return 1 - (1 - BUG_DIM) * ((sinceChange - BUG_BRIGHT_S) / BUG_FADE_S);
  return BUG_DIM;
}
export const railPoint = (progress: number) => ({ x: RAIL.x0 + (RAIL.x1 - RAIL.x0) * Math.max(0, Math.min(1, progress)), y: RAIL.y });

// ---------- marks ----------
const imgs = new Map<string, HTMLImageElement>();
function img(key: string, src: string) {
  let m = imgs.get(key);
  if (!m && typeof Image !== 'undefined') { m = new Image(); m.src = src; imgs.set(key, m); }
  return m && m.complete && m.naturalWidth ? m : null;
}
const svgData = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
/** The ozo mark from src/brand (MARK.small), recoloured to the ink: swapping the logo there swaps it here. */
let ozoSvg: string | null = null;
if (typeof fetch !== 'undefined' && typeof location !== 'undefined') void fetch(MARK.small).then((r) => r.text()).then((t) => { ozoSvg = t; }).catch(() => {});
const ozoMark = (ink: string) => (ozoSvg ? img(`ozo:${ink}`, svgData(ozoSvg.replaceAll('#ffffff', ink).replaceAll('#fff"', `${ink}"`))) : img('ozo', MARK.small));
/** viviv's Signal wordmark (src/brand/viviv.ts, as viviv.io draws it): the sheen wave with amber notes on light inks,
 *  one colour on phosphor or a light panel. */
const vivivMark = (ink: string) => (takesSpectrum(ink) ? img('viviv:spectrum', svgData(vivivWordSvg())) : img(`viviv:${ink}`, svgData(vivivWordSvg(ink))));
const VIVIV_ASPECT = VIVIV_WORD_ASPECT;

// ---------- drawing helpers ----------
type G = CanvasRenderingContext2D;
const track = (g: G, px: number) => { (g as unknown as { letterSpacing: string }).letterSpacing = `${px}px`; };
let FACE = SANS;
let SPIN = 0;
function font(g: G, size: number, weight = 600, tr = 0) { g.font = `${weight} ${size}px ${FACE}`; track(g, tr); }
function measure(g: G, s: string, size: number, weight = 600, tr = 0) { font(g, size, weight, tr); const w = g.measureText(s).width; track(g, 0); return w; }
let GLOW: string | null = null;
function text(g: G, s: string, x: number, y: number, size: number, weight = 600, color = '#f6f6f3', tr = 0) {
  font(g, size, weight, tr); g.fillStyle = color;
  if (GLOW) { g.shadowColor = GLOW; g.shadowBlur = 10; g.shadowOffsetY = 0; } else { g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 3; g.shadowOffsetY = 1; }
  g.fillText(s, Math.round(x), Math.round(y));
  g.shadowBlur = 0; g.shadowOffsetY = 0; track(g, 0);
}
const fit = (g: G, s: string, size: number, max: number, weight = 600, tr = 0) => { let t = s; while (t.length > 4 && measure(g, t, size, weight, tr) > max) t = t.slice(0, -2).trimEnd() + '…'; return t; };
function spec(g: G, x0: number, x1: number) {
  const gr = g.createLinearGradient(x0, 0, x1, 0);
  gr.addColorStop(0, ECTO); gr.addColorStop(1 / 3, VIO); gr.addColorStop(2 / 3, PINK); gr.addColorStop(1, AMBER);
  return gr;
}
/** viviv's mirror sheen (ecto, violet, pink, violet, ecto): the lockup underline, the same from both ends. */
function sheen(g: G, x0: number, x1: number) {
  const gr = g.createLinearGradient(x0, 0, x1, 0);
  for (const [o, c] of VIVIV_SHEEN) gr.addColorStop(o, c);
  return gr;
}
const fmt = (n: number) => n.toLocaleString('en-US');
const ease = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

/** A piece measured first, then drawn where the layout puts it. */
interface Box { w: number; h: number; draw: (x: number, y: number) => void }

// ---------- the themed painter ----------
class Painter {
  constructor(readonly g: G, readonly s: ThemeSpec, readonly lock: LockId) {}

  panel(x: number, y: number, w: number, h: number) {
    const { g, s } = this, p = s.panel; if (!p) return;
    const [r, gg, b, a] = p.fill;
    g.save();
    if (p.shadow) { g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowBlur = 36; g.shadowOffsetY = 16; }
    g.fillStyle = `rgba(${r},${gg},${b},${a})`; g.beginPath(); g.roundRect(x, y, w, h, p.radius); g.fill();
    g.restore();
    if (p.stroke) { g.save(); g.strokeStyle = colour(s, p.stroke); g.lineWidth = p.strokeW; g.beginPath(); g.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, p.radius); g.stroke(); g.restore(); }
    if (p.scan) { g.save(); g.beginPath(); g.roundRect(x, y, w, h, p.radius); g.clip(); g.fillStyle = withAlpha(s.accent, 0.05); for (let yy = y + 3; yy < y + h; yy += 4) g.fillRect(x, yy, w, 1); g.restore(); }
    g.save();
    if (p.edge === 'spectrum-top') { g.fillStyle = spec(g, x + 10, x + w - 10); g.beginPath(); g.roundRect(x + 10, y - 1, w - 20, 2, 1); g.fill(); }
    if (p.edge === 'stripes-left') { const c = [s.accent, VIO, PINK, AMBER], q = h / 4; c.forEach((k, i) => { g.fillStyle = k; g.fillRect(x, y + i * q, 14, q + 0.5); }); }
    if (p.edge === 'accent-left') { const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, s.accent); gr.addColorStop(0.33, VIO); gr.addColorStop(0.66, PINK); gr.addColorStop(1, AMBER); g.fillStyle = gr; g.fillRect(x, y, 12, h); }
    g.restore();
  }
  /** Light panels (C's tape label) take dark ink on their chips. */
  get light() { return this.s.panel?.fill[0] === 239; }
  /** The left padding inside a panel (past C's spine or E's bar). */
  get padL() { return this.s.panel?.edge === 'stripes-left' || this.s.panel?.edge === 'accent-left' ? 34 : this.s.panel ? 24 : 0; }
  get padR() { return this.s.panel ? 24 : 0; }
  get padY() { return this.s.panel ? 18 : 0; }

  /** A caption in the theme's style; returns [width, height]. word is the plain word ("now playing"). */
  cap(word: string, x: number, y: number, draw = true): [number, number] {
    const { s, g } = this;
    if (s.cap === 'prompt') { const t = `> ${word.replace(/\s+/g, '_')}`; if (draw) text(g, t, x, y + 18, 20, 600, s.ink2); return [measure(g, t, 20, 600), 26]; }
    if (s.cap === 'tab') { const t = word.toUpperCase(), w = measure(g, t, 18, 900, 18 * 0.16) + 28; if (draw) { g.fillStyle = s.accent; g.fillRect(x, y, w, 32); font(g, 18, 900, 18 * 0.16); g.fillStyle = '#05050a'; g.fillText(t, x + 14, y + 23); track(g, 0); } return [w, 40]; }
    if (s.cap === 'plain') { const w = measure(g, word, 18, 500, 18 * 0.3); if (draw) text(g, word, x, y + 16, 18, 500, s.ink2, 18 * 0.3); return [w, 26]; }
    const t = word.toUpperCase(), w = measure(g, t, 16, 700, 16 * 0.22);
    if (draw) text(g, t, x, y + 15, 16, 700, this.light ? s.ink : s.accent, 16 * 0.22);
    return [w, 22];
  }

  /** The maker lockup in this theme's ink; the spectrum underline (or bar) always. */
  lockup(size: number, ink = this.s.ink): Box {
    const { g } = this, small = size * 0.74, gap = size * 0.34, mark = size, vh = size * 0.78, vw = vh * VIVIV_ASPECT, row = size * 1.15;
    const wd = (t: string, sz: number, wt: number) => measure(g, t, sz, wt, sz * 0.02);
    const put = (t: string, x: number, base: number, sz: number, wt: number, a = 1) => { g.save(); g.globalAlpha *= a; text(g, t, x, base, sz, wt, ink, sz * 0.02); g.restore(); };
    const marks = (x: number, mid: number, sz: number) => {
      const o = ozoMark(ink); if (!o) return;
      if (!SPIN) { g.drawImage(o, x, mid - sz / 2, sz, sz); return; }
      g.save(); g.translate(x + sz / 2, mid); g.rotate(SPIN * Math.PI * 2); g.drawImage(o, -sz / 2, -sz / 2, sz, sz); g.restore();
    };
    const viviv = (x: number, mid: number, h: number) => { const v = vivivMark(ink); if (v) g.drawImage(v, x, mid - h / 2 + h * 0.05, h * VIVIV_ASPECT, h); };
    const underline = (x: number, y: number, w: number) => { g.fillStyle = sheen(g, x, x + w); g.beginPath(); g.roundRect(x, y, w, 2, 1); g.fill(); };
    switch (this.lock) {
      case 'L1': {
        const parts = [wd('powered by', small, 500), mark, wd('ozo', size, 700), wd('·', size, 500), vw, wd('streams', size, 500)], w = parts.reduce((a, b) => a + b, 0) + gap * 5;
        return { w, h: row + size * 0.25 + 2, draw: (x, y) => { const base = y + size * 0.92, mid = y + row / 2; let cx = x;
          put('powered by', cx, base, small, 500, 0.85); cx += parts[0] + gap; marks(cx, mid, mark); cx += mark + gap; put('ozo', cx, base, size, 700); cx += parts[2] + gap;
          put('·', cx, base, size, 500, 0.6); cx += parts[3] + gap; viviv(cx, mid, vh); cx += vw + gap; put('streams', cx, base, size, 500); underline(x, y + row + size * 0.25, w); } };
      }
      case 'L2': {
        const big = size * 1.6, line2 = [wd('a', small, 500), vw * 0.8, wd('stream', small, 500)], w2 = line2.reduce((a, b) => a + b, 0) + gap * 2, tw = Math.max(wd('ozo', size, 700), w2), w = big + gap + tw, h = Math.max(big, size * 2.3);
        return { w, h, draw: (x, y) => { marks(x, y + h / 2, big); const tx = x + big + gap;
          put('ozo', tx, y + size * 0.95, size, 700); underline(tx, y + size * 1.2, tw); let cx = tx; const b2 = y + size * 2.05, mid2 = b2 - small * 0.35;
          put('a', cx, b2, small, 500, 0.85); cx += line2[0] + gap; viviv(cx, mid2, vh * 0.8); cx += vw * 0.8 + gap; put('stream', cx, b2, small, 500, 0.85); } };
      }
      case 'L4': {
        const w = mark + gap + wd('ozo', size, 700) + gap + 3 + gap + vw;
        return { w, h: row, draw: (x, y) => { const base = y + size * 0.92, mid = y + row / 2; let cx = x; marks(cx, mid, mark); cx += mark + gap; put('ozo', cx, base, size, 700); cx += wd('ozo', size, 700) + gap;
          const gr = g.createLinearGradient(0, mid - size * 0.45, 0, mid + size * 0.45); gr.addColorStop(0, ECTO); gr.addColorStop(0.33, VIO); gr.addColorStop(0.66, PINK); gr.addColorStop(1, AMBER);
          g.fillStyle = gr; g.beginPath(); g.roundRect(cx, mid - size * 0.45, 3, size * 0.9, 1.5); g.fill(); cx += 3 + gap; viviv(cx, mid, vh); } };
      }
      default: {
        const a = wd('streamed with', small, 500), b = wd('ozo', size, 700), c = wd('by', small, 500), w = a + gap + mark + gap + b + gap + c + gap + vw;
        return { w, h: row + size * 0.25 + 2, draw: (x, y) => { const base = y + size * 0.92, mid = y + row / 2; let cx = x;
          put('streamed with', cx, base, small, 500, 0.85); cx += a + gap; marks(cx, mid, mark); cx += mark + gap; put('ozo', cx, base, size, 700); cx += b + gap;
          put('by', cx, base, small, 500, 0.85); cx += c + gap; viviv(cx, mid, vh); underline(x, y + row + size * 0.25, w); } };
      }
    }
  }
  /** A filled pill or panel (A's steering and up next are pills). */
  pillOrPanel(x: number, y: number, w: number, h: number) {
    const { g, s } = this;
    if (s.pill && s.panel) { const [r, gg, b, a] = s.panel.fill; g.fillStyle = `rgba(${r},${gg},${b},${a})`; g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill(); if (s.panel.stroke) { g.strokeStyle = colour(s, s.panel.stroke); g.lineWidth = s.panel.strokeW; g.stroke(); } }
    else this.panel(x, y, w, h);
  }
}

// ---------- the pieces ----------
function ident(p: Painter, st: OverlayState, viewersOn: boolean): Box {
  const { g, s } = p, lock = p.lockup(24), live = 'LIVE', lw = measure(g, live, 20, 700, 20 * 0.16), cw = measure(g, st.clock, 26, 600);
  const v = viewersOn && st.viewers && st.viewers.total !== null ? st.viewers : null;
  const vt = v ? `${fmt(v.total!)} ${s.font === 'mono' ? 'viewers' : 'watching'}` : '', vtw = v ? measure(g, vt, 22, 600) : 0, simw = v?.sim ? measure(g, 'SIM', 14, 800, 1.5) + 14 : 0;
  const right = 22 + lw + 18 + cw + (v ? 22 + 24 + vtw + (simw ? 10 + simw : 0) : 0);
  const h = Math.max(lock.h, 34) + p.padY * 2 - (s.panel ? 8 : 0), w = p.padL + lock.w + 26 + right + p.padR;
  return { w, h, draw: (x, y) => {
    p.panel(x, y, w, h);
    const mid = y + h / 2;
    g.save(); g.globalAlpha = st.bug; lock.draw(x + p.padL, mid - lock.h / 2); g.restore();
    let rx = x + p.padL + lock.w + 26;
    if (s.cap === 'tab') { g.fillStyle = s.live; g.fillRect(rx - 6, mid - 16, lw + 34, 32); g.fillStyle = '#05050a'; g.fillRect(rx, mid - 5, 10, 10); text(g, live, rx + 18, mid + 7, 20, 900, '#05050a', 20 * 0.16); }
    else { g.save(); g.shadowColor = s.live; g.shadowBlur = 12; g.fillStyle = s.live; g.beginPath(); if (s.font === 'mono') g.rect(rx, mid - 6, 12, 12); else g.arc(rx + 6, mid, 6, 0, Math.PI * 2); g.fill(); g.restore(); text(g, live, rx + 22, mid + 7, 20, 700, s.ink, 20 * 0.16); }
    rx += 22 + lw + 18;
    text(g, st.clock, rx, mid + 9, 26, 600, s.ink);
    if (v) {
      rx += cw + 22;
      // an eye: the number of people watching
      g.save(); g.strokeStyle = s.ink; g.lineWidth = 2; g.beginPath(); g.ellipse(rx + 8, mid, 9, 5.5, 0, 0, Math.PI * 2); g.stroke(); g.fillStyle = s.ink; g.beginPath(); g.arc(rx + 8, mid, 2.6, 0, Math.PI * 2); g.fill(); g.restore();
      rx += 24; text(g, vt, rx, mid + 8, 22, 600, s.ink);
      if (v.sim) { const sx = rx + vtw + 10; g.fillStyle = PINK; g.beginPath(); g.roundRect(sx, mid - 11, simw, 22, 4); g.fill(); font(g, 14, 800, 1.5); g.fillStyle = '#05050a'; g.fillText('SIM', sx + 7, mid + 5); track(g, 0); }
    }
  } };
}

function nowPlaying(p: Painter, st: NonNullable<OverlayState['now']>, extra: { level: number; wave: Float32Array | null }): Box {
  const { g, s } = p, ts = s.title;
  const raw = st.kind === 'generate' ? st.label ?? 'Generate' : st.title, title = fit(g, ts.upper ? raw.toUpperCase() : raw, ts.size, 760 - (st.glyph ? ts.size + 14 : 0), ts.weight);
  const made = st.by === 'station' ? 'ozo fm station, made live' : st.by === 'genre' ? 'genre blend, made live' : 'viviv, made live';
  const artist = s.cap === 'prompt' ? (st.kind === 'generate' ? `-- ${made}` : '-- viviv') : st.kind === 'generate' ? `${made} as it plays` : 'viviv';
  const gw = st.kind === 'generate' && st.glyph ? ts.size + 14 : 0;
  const aSize = ts.upper ? 22 : 26, aW = ts.upper ? 700 : s.body, aTr = ts.upper ? 22 * 0.14 : 0, artistText = ts.upper ? artist.toUpperCase() : artist;
  const lock = p.lockup(20), [cw, ch] = p.cap('now playing', 0, 0, false);
  const eqW = s.nowExtra === 'eq' ? 56 : 0, extraH = s.nowExtra === 'scope' ? 50 : s.nowExtra === 'vu' ? 54 : 0;
  const inner = Math.max(cw, gw + measure(g, title, ts.size, ts.weight), measure(g, artistText, aSize, aW, aTr), lock.w, s.nowExtra === 'scope' || s.nowExtra === 'vu' ? 420 : 0, 240);
  const titleH = ts.size * 1.15, w = p.padL + eqW + inner + p.padR, h = p.padY + ch + titleH + aSize * 1.2 + extraH + 14 + lock.h + p.padY;
  return { w, h, draw: (x, y) => {
    p.panel(x, y, w, h);
    const lx = x + p.padL + eqW; let cy = y + p.padY;
    if (s.nowExtra === 'eq') for (let i = 0; i < 4; i++) { const bh = 10 + 34 * Math.min(1, extra.level * (0.7 + 0.6 * Math.abs(Math.sin(Date.now() / (180 + i * 70) + i)))); g.fillStyle = s.accent; g.beginPath(); g.roundRect(x + p.padL + i * 11, cy + ch + titleH - bh, 7, bh, 2); g.fill(); }
    p.cap('now playing', lx, cy); cy += ch;
    if (gw && st.glyph) drawGlyph(g, st.glyph, lx, cy + ts.size * 0.05, ts.size);
    text(g, title, lx + gw, cy + ts.size * 0.92, ts.size, ts.weight, s.ink); cy += titleH;
    text(g, artistText, lx, cy + aSize * 0.95, aSize, aW, s.ink2, aTr); cy += aSize * 1.2;
    if (s.nowExtra === 'scope') {
      // D's scope: the real waveform of the output, in phosphor
      g.save(); g.strokeStyle = s.ink; g.lineWidth = 2.5; g.shadowColor = s.ink; g.shadowBlur = 6; g.beginPath();
      const wv = extra.wave, n = 140, mid = cy + 24;
      for (let i = 0; i <= n; i++) { const v = wv && wv.length ? wv[Math.floor((i / n) * (wv.length - 1))] : 0; const xx = lx + (i / n) * 420, yy = mid - Math.max(-1, Math.min(1, v * 2.2)) * 18; if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy); }
      g.stroke(); g.restore(); cy += extraH;
    }
    if (s.nowExtra === 'vu') {
      for (let r = 0; r < 2; r++) {
        const lit = Math.round(16 * Math.min(1, extra.level * (r ? 0.92 : 1)));
        text(g, r ? 'R' : 'L', lx, cy + 18 + r * 26, 16, 700, s.ink2);
        for (let i = 0; i < 16; i++) { g.fillStyle = i < lit ? (i > 12 ? PINK : i > 9 ? AMBER : s.accent) : 'rgba(23,20,29,0.16)'; g.beginPath(); g.roundRect(lx + 26 + i * 24.5, cy + 4 + r * 26, 21, 16, 2); g.fill(); }
      }
      cy += extraH;
    }
    lock.draw(lx, cy + 14);
  } };
}

function credit(p: Painter, line: string, maxW = W * 0.5): Box {
  const { g, s } = p, [cw] = p.cap('look', 0, 0, false), t = fit(g, line, 24, maxW, s.body), w = p.padL + cw + 16 + measure(g, t, 24, s.body) + p.padR, h = s.panel ? 52 : 34;
  return { w, h, draw: (x, y) => { p.panel(x, y, w, h); const capH = s.cap === 'tab' ? 32 : s.cap === 'prompt' ? 26 : 22; p.cap('look', x + p.padL, y + (h - capH) / 2 - (s.cap === 'prompt' ? 2 : 0)); text(g, t, x + p.padL + cw + 16, y + h / 2 + 8, 24, s.body, s.ink); } };
}

function upNext(p: Painter, title: string): Box {
  const { g, s } = p, [cw] = p.cap('up next', 0, 0, false), t = fit(g, title, 24, 520), w = p.padL + cw + 14 + measure(g, t, 24, 600) + p.padR, h = s.panel ? 52 : 34;
  return { w, h, draw: (x, y) => { p.pillOrPanel(x, y, w, h); const capH = s.cap === 'tab' ? 32 : 22; p.cap('up next', x + p.padL, y + (h - capH) / 2 - 1); text(g, t, x + p.padL + cw + 14, y + h / 2 + 8, 24, 600, s.ink); } };
}

function steering(p: Painter, raw: string): Box {
  const { g, s } = p, msg = fit(g, raw.replace(/^chat\s+(is steering:?\s*)?/i, ''), 24, 620);
  if (s.cap === 'prompt') { const t = `chat> ${msg}_`, w = p.padL + measure(g, t, 26, 600) + p.padR, h = 56; return { w, h, draw: (x, y) => { p.panel(x, y, w, h); text(g, t, x + p.padL, y + 37, 26, 600, s.ink); } }; }
  const pill = 'CHAT', pw = measure(g, pill, 18, 800, 18 * 0.16) + 20, w = p.padL + pw + 16 + measure(g, msg, 24, 600) + p.padR, h = 56;
  return { w, h, draw: (x, y) => {
    p.pillOrPanel(x, y, w, h);
    g.fillStyle = p.light ? s.ink : s.accent; g.beginPath(); g.roundRect(x + p.padL, y + 14, pw, 28, s.cap === 'tab' ? 0 : 6); g.fill();
    font(g, 18, 800, 18 * 0.16); g.fillStyle = p.light ? '#efe6d2' : '#05050a'; g.fillText(pill, x + p.padL + 10, y + 35); track(g, 0);
    text(g, msg, x + p.padL + pw + 16, y + 37, 24, 600, s.ink);
  } };
}

/** The owner's toast: a short line in the theme (D: "$ genre → footwork"). */
function toast(p: Painter, line: string): Box {
  const { g, s } = p, t = s.cap === 'prompt' ? `$ ${line}` : line, size = 26, w = p.padL + measure(g, t, size, 700) + p.padR + (s.panel ? 0 : 0), h = 58;
  return { w, h, draw: (x, y) => {
    p.pillOrPanel(x, y, w, h);
    if (!s.panel) { g.fillStyle = s.accent; g.fillRect(x, y + h - 3, w, 2); }
    text(g, t, x + p.padL, y + 38, size, 700, s.cap === 'prompt' ? s.ink : p.light ? s.ink : s.accent);
  } };
}

function badge(p: Painter): Box {
  const { g, s } = p, mh = 24, mw = mh * VIVIV_ASPECT, word = 'original', ww = measure(g, word, 24, 600), w = 20 + mw + 12 + ww + 20, h = 46;
  return { w, h, draw: (x, y) => {
    g.save(); g.strokeStyle = s.accent; g.lineWidth = 2; g.fillStyle = 'rgba(5,5,10,0.55)'; g.beginPath(); g.roundRect(x, y, w, h, s.panel?.radius === 0 ? 0 : h / 2); g.fill(); g.stroke(); g.restore();
    const m = vivivMark(s.accent); if (m) g.drawImage(m, x + 20, y + 11, mw, mh);
    text(g, word, x + 20 + mw + 12, y + 31, 24, 600, s.accent);
  } };
}

/** Legacy quiet mark (kept for tests / old layouts). The live banner uses DOIN_IT_LIVE when liveFun is on. */
export const DEV_MARK = 'in active development';
/** Headline banner: Theme D terminal chrome + DOIN IT LIVE energy (meme sub when provided). */
function doinItLiveMark(p: Painter, sub: string | null, variant: LiveFunView['variant']): Box {
  const { g, lock } = p, d = themed('D', undefined);
  const head = variant === 'meme' ? DOIN_IT_LIVE : variant === 'terminal' ? `$ ${DOIN_IT_LIVE}` : DOIN_IT_LIVE;
  const size = variant === 'meme' ? 26 : 22;
  const was = { FACE, GLOW }; FACE = MONO; GLOW = withAlpha(d.accent, 0.55);
  const tw = Math.max(measure(g, head, size, 800), sub ? measure(g, sub, 16, 500) : 0);
  const w = tw + 48, h = sub ? 64 : 44;
  FACE = was.FACE; GLOW = was.GLOW;
  const term = new Painter(g, d, lock);
  return { w, h, draw: (x, y) => {
    const prev = { FACE, GLOW }; FACE = MONO; GLOW = withAlpha(d.accent, 0.65);
    g.save(); g.globalAlpha = Math.min(1, BUG_DIM + 0.2);
    term.panel(x, y, w, h);
    text(g, head, x + 22, y + (sub ? 28 : 30), size, 800, d.ink);
    if (sub) text(g, `# ${sub}`, x + 22, y + 52, 16, 500, d.ink2);
    g.restore(); FACE = prev.FACE; GLOW = prev.GLOW;
  } };
}
/** The top corner the ident leaves free. */
export const devMarkCorner = (ident: Corner): Corner => (ident === 'tl' ? 'tr' : 'tl');

/** Micro overlays while mixing: fold-outs, EQ bubbles, GMod-style ticks (liveFun.ts). Safe no-op if empty. */
function drawLiveFun(g: G, fun: LiveFunView) {
  const d = themed('D', undefined);
  const was = { FACE, GLOW }; FACE = MONO; GLOW = withAlpha(d.accent, 0.45);
  g.save();
  // Soft bubbles (EQ / look).
  for (const b of fun.bubbles) {
    g.globalAlpha = Math.max(0, b.life) * 0.55;
    g.fillStyle = b.color;
    g.beginPath(); g.arc(b.x, b.y, b.r, 0, Math.PI * 2); g.fill();
  }
  // Fold-outs: right edge terminal chips for the latest touches.
  let fy = MY + 96;
  for (const f of fun.folds.slice(-4)) {
    const label = `> ${f.label}`;
    const tw = measure(g, label, 18, 600);
    const w = tw + 36, h = 34;
    const x = W - MX - w * Math.min(1, f.open);
    g.globalAlpha = Math.max(0.2, f.life) * 0.9;
    g.fillStyle = 'rgba(2,6,9,0.82)'; g.strokeStyle = withAlpha(d.accent, 0.45); g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(x, fy, w, h, 4); g.fill(); g.stroke();
    text(g, label, x + 14, fy + 23, 18, 600, d.ink);
    fy += h + 10;
  }
  // GMod-join style ticks (bottom-left stack).
  if (fun.variant === 'gmod' || fun.variant === 'terminal') {
    let ty = H - MY - 24;
    for (const t of fun.ticks.slice(-4).reverse()) {
      const label = t.label.slice(0, 36);
      const tw = measure(g, label, 16, 500);
      const bar = 160, w = Math.max(bar + 24, tw + 24), h = 28;
      const x = MX;
      ty -= h + 8;
      g.globalAlpha = Math.max(0.25, t.life) * 0.85;
      g.fillStyle = 'rgba(2,6,9,0.75)'; g.fillRect(x, ty, w, h);
      g.fillStyle = withAlpha(d.accent, 0.35); g.fillRect(x + 8, ty + h - 8, bar * t.progress, 3);
      text(g, label, x + 10, ty + 18, 16, 500, d.ink2);
    }
  }
  g.restore(); FACE = was.FACE; GLOW = was.GLOW;
}

const pollHead = (v: PollView, prompt: boolean) => v.kind === 'owner' ? (prompt ? '$ poll --owner' : 'the owner asks') : prompt ? `$ poll --next-${v.kind}` : `chat picks the ${v.kind === 'vibe' ? 'vibe' : v.kind === 'theme' ? 'overlay' : `next ${v.kind}`}`;
function poll(p: Painter, v: PollView): Box {
  const { g, s } = p, rows = v.options.length, done = v.state !== 'open' && v.winner, prompt = s.cap === 'prompt';
  const head = pollHead(v, prompt);
  const sec = Math.max(0, Math.ceil(v.endsIn)), left = v.state === 'open' ? (prompt ? `t-${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`) : v.winner ? (prompt ? 'done' : 'winner') : 'no votes';
  const rowH = s.poll.kind === 'blocks' ? 44 : s.poll.kind === 'lines' ? 46 : 54, gap = s.poll.kind === 'fill' ? 10 : 2;
  const w = 620, headH = s.cap === 'tab' ? 52 : 40, h = p.padY + 8 + headH + rows * (rowH + gap) + 16 + 24 + p.padY + 8;
  const nums = Array.from({ length: rows }, (_, i) => i + 1);
  return { w, h, draw: (x, y) => {
    p.panel(x, y, w, h);
    const ix = x + (s.panel ? 28 : 0), iw = w - (s.panel ? 56 : 0); let cy = y + p.padY + 8;
    if (s.cap === 'tab') { const e = s.panel?.edge === 'accent-left' ? 12 : 0; g.fillStyle = PINK; g.fillRect(x + e, y, w - e, 46); text(g, head.toUpperCase(), ix, y + 31, 20, 900, '#05050a', 20 * 0.14); text(g, left, ix + iw - measure(g, left, 24, 900), y + 32, 24, 900, '#05050a'); cy = y + headH + 4; }
    else {
      const hs = prompt ? 24 : 20, up = prompt ? head : head.toUpperCase();
      text(g, up, ix, cy + 22, hs, s.cap === 'plain' ? 400 : 700, s.cap === 'plain' ? s.ink2 : p.light ? s.ink : s.accent, prompt ? 0 : hs * (s.cap === 'plain' ? 0.3 : 0.14));
      text(g, left, ix + iw - measure(g, left, 26, 600), cy + 24, 26, 600, v.state === 'open' && sec <= 5 ? PINK : s.ink);
      cy += headH;
    }
    v.options.forEach((o, i) => {
      const win = done && v.winner?.id === o.id, pct = Math.max(0, Math.min(100, o.pct));
      g.save(); if (done && !win) g.globalAlpha = 0.55;
      if (s.poll.kind === 'blocks') {
        if (win) { g.fillStyle = colour(s, s.poll.win); g.fillRect(ix, cy, iw, rowH); }
        text(g, `[${i + 1}] ${fit(g, o.label, 25, 150, 600)}`, ix + 6, cy + 31, 25, 600, s.ink);
        const n = Math.round(pct / 6.25), full = '█'.repeat(n);
        text(g, full, ix + 230, cy + 31, 25, 600, s.ink); g.save(); g.globalAlpha *= 0.4; text(g, '░'.repeat(16 - n), ix + 230 + measure(g, full, 25, 600), cy + 31, 25, 600, s.ink); g.restore();
        const ps = `${String(Math.round(pct)).padStart(3, ' ')}%`; text(g, ps, ix + iw - measure(g, ps, 25, 600) - 6, cy + 31, 25, 600, s.ink);
      } else if (s.poll.kind === 'lines') {
        text(g, `${i + 1}  ${fit(g, o.label, 27, iw - 160, 300)}`, ix, cy + 32, 27, 300, s.ink);
        const ps = `${Math.round(pct)}%`; text(g, ps, ix + iw - measure(g, ps, 27, 400), cy + 32, 27, 400, s.ink);
        g.fillStyle = win ? s.accent : s.ink; g.globalAlpha *= win ? 1 : 0.85; g.fillRect(ix, cy + rowH - 4, Math.max(4, iw * pct / 100), win ? 3 : 2);
      } else {
        const rr = s.panel?.radius === 0 ? 0 : 6;
        g.fillStyle = p.light ? 'rgba(23,20,29,0.08)' : 'rgba(255,255,255,0.08)'; g.beginPath(); g.roundRect(ix, cy, iw, rowH, rr); g.fill();
        const fw = Math.max(6, iw * pct / 100);
        g.save(); g.beginPath(); g.roundRect(ix, cy, iw, rowH, rr); g.clip();
        if (win && s.poll.win === 'spectrum') { const gr = g.createLinearGradient(ix, 0, ix + fw, 0); gr.addColorStop(0, withAlpha(s.accent, 0.45)); gr.addColorStop(1, 'rgba(255,143,214,0.45)'); g.fillStyle = gr; }
        else g.fillStyle = win ? colour(s, s.poll.win) : s.poll.fill;
        g.fillRect(ix, cy, fw, rowH); if (s.poll.edge) { g.fillStyle = s.accent; g.fillRect(ix + fw - 3, cy, 3, rowH); }
        g.restore();
        const inkOn = win && p.light ? '#efe6d2' : s.ink, up = s.title.upper;
        text(g, String(i + 1), ix + 18, cy + 37, 27, 600, inkOn);
        text(g, fit(g, up ? o.label.toUpperCase() : o.label, 27, iw - 230, up ? 800 : 600), ix + 52, cy + 37, 27, up ? 800 : 600, inkOn);
        const ps = `${Math.round(pct)}%`, pw = measure(g, ps, 27, 700); text(g, ps, ix + iw - 18 - pw, cy + 37, 27, 700, inkOn);
        if (win) { const k = 'WINS', kw = measure(g, k, 18, 800, 18 * 0.14) + 20, kx = ix + iw - 18 - pw - 16 - kw; g.fillStyle = p.light ? s.ink : s.accent; g.beginPath(); g.roundRect(kx, cy + 13, kw, 28, 6); g.fill(); font(g, 18, 800, 18 * 0.14); g.fillStyle = p.light ? '#efe6d2' : '#05050a'; g.fillText(k, kx + 10, cy + 34); track(g, 0); }
      }
      g.restore();
      cy += rowH + gap;
    });
    const list = nums.length > 2 ? `${nums.slice(0, -1).join(', ')} or ${nums.at(-1)}` : '1 or 2';
    const foot = done ? (prompt ? `>> ${v.winner!.label.toLowerCase()} wins_` : `Next: ${v.winner!.label}`) : v.state === 'open' ? (prompt ? `type !vote ${nums.join('|')}_` : `Type !vote ${list}`) : '';
    text(g, foot, ix, cy + 22, 20, 500, s.ink2);
  } };
}

/** E's ticker: a fixed segment that always carries the credit (or the lockup), then a rolling line. */
function ticker(p: Painter, st: OverlayState, creditLine: string | null) {
  const { g, s } = p, y = H - MY - TICKER_H;
  g.fillStyle = 'rgba(5,5,10,0.92)'; g.fillRect(0, y, W, TICKER_H); g.fillStyle = s.accent; g.fillRect(0, y, W, 3);
  const tag = creditLine ? 'LOOK' : 'ON AIR', tw = measure(g, tag, 18, 900, 18 * 0.16) + 20;
  const body = creditLine ? fit(g, creditLine, 25, 900, 600) : '', lk = creditLine ? null : p.lockup(20);
  const fixedW = MX + tw + 12 + (lk ? lk.w : measure(g, body, 25, 600)) + 30;
  const roll = [st.steering && !st.poll ? `◆ ${st.steering}` : null, st.upNext ? `◆ up next: ${st.upNext}` : null, `◆ ozo.viviv.io${st.twitch ? `  ◆ twitch.tv/${st.twitch}` : ''}`].filter(Boolean).join('      ');
  const rw = measure(g, roll, 25, 600) + 120, off = ((st.t * 60) % rw);
  g.save(); g.beginPath(); g.rect(fixedW, y + 3, W - fixedW, TICKER_H - 3); g.clip();
  for (let x = fixedW + 36 - off; x < W; x += rw) text(g, roll, x, y + 43, 25, 600, 'rgba(246,246,243,0.82)');
  g.restore();
  g.fillStyle = '#000'; g.fillRect(0, y + 3, fixedW, TICKER_H - 3); g.fillStyle = s.accent; g.fillRect(fixedW, y + 3, 3, TICKER_H - 3);
  g.fillStyle = s.accent; g.fillRect(MX, y + 19, tw, 30); font(g, 18, 900, 18 * 0.16); g.fillStyle = '#05050a'; g.fillText(tag, MX + 10, y + 41); track(g, 0);
  if (lk) lk.draw(MX + tw + 12, y + 3 + (TICKER_H - 3 - lk.h) / 2); else text(g, body, MX + tw + 12, y + 43, 25, 600, s.ink);
}

function rail(g: G, s: ThemeSpec, progress: number) {
  const pt = railPoint(progress);
  g.save();
  g.fillStyle = 'rgba(255,255,255,0.55)';
  for (let x = pt.x; x < RAIL.x1; x += 20) g.fillRect(x, RAIL.y - 1, Math.min(10, RAIL.x1 - x), 2);
  if (pt.x > RAIL.x0) { g.shadowColor = withAlpha(s.accent, 0.5); g.shadowBlur = 12; g.fillStyle = spec(g, RAIL.x0, RAIL.x1); g.fillRect(RAIL.x0, RAIL.y - 1, pt.x - RAIL.x0, 2); }
  g.shadowColor = s.accent; g.shadowBlur = 22; g.fillStyle = withAlpha(s.accent, 0.35); g.beginPath(); g.arc(pt.x, pt.y, 15, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0; g.fillStyle = '#fff'; g.beginPath(); g.arc(pt.x, pt.y, 10, 0, Math.PI * 2); g.fill();
  g.restore();
}
const marker = (g: G, x: number, c: string) => { g.fillStyle = c; g.fillRect(Math.round(x) - 1, ON_RAIL, 2, RAIL.y - ON_RAIL); };

/** A centred card in the theme: a heading, a line, the lockup, and the web addresses. */
function centreCard(p: Painter, heading: string, line: string, urls: string[], dim = 0.55, vapor = 0) {
  const { g, s } = p, head = s.card.prefix + (s.card.band ? heading.toUpperCase() : heading);
  if (dim) { g.fillStyle = `rgba(5,5,10,${dim})`; g.fillRect(0, 0, W, H); }
  const hs = s.font === 'mono' ? 88 : s.card.band ? 92 : 104, hw = s.card.band ? 900 : 700;
  const lock = p.lockup(40), url = urls.join('   ·   ');
  const tw = measure(g, head, hs, hw, -1), lw = measure(g, line, 32, s.body), uw = url ? measure(g, url, 30, 600, 30 * 0.08) : 0;
  const inner = Math.max(tw + (s.card.band ? 120 : 0), lw, lock.w, uw), w = Math.min(W - 2 * MX, Math.max(960, inner + 180)), bandH = s.card.band ? hs + 36 : 0;
  const h = 60 + (s.card.band ? bandH : hs) + 24 + 40 + 64 + lock.h + (url ? 22 + 36 : 0) + 54, x = (W - w) / 2, y = H * 0.46 - h / 2;
  p.panel(x, y, w, h);
  let cy = y + 60;
  if (s.card.band) { const e = s.panel?.edge === 'accent-left' ? 12 : 0; g.fillStyle = PINK; g.fillRect(x + e, cy - 18, w - e, bandH); vaporText(g, head, (W - tw) / 2, cy + hs * 0.82, hs, hw, '#05050a', -1, vapor, false); cy += bandH; }
  else { vaporText(g, head, (W - tw) / 2, cy + hs * 0.85, hs, hw, s.ink, -1, vapor, takesSpectrum(s.ink)); cy += hs; }
  text(g, s.card.band ? line.toUpperCase() : line, (W - lw) / 2, cy + 24 + 30, 32, s.body, s.ink2); cy += 24 + 40 + 64;
  lock.draw((W - lock.w) / 2, cy);
  if (url) text(g, url, (W - uw) / 2, y + h - 60, 30, 600, p.light ? s.ink : s.accent, 30 * 0.08);
}
/** A line drawn letter by letter in viviv.io's vapour drift (src/brand/vapor.ts) at dissolve progress p (0: whole).
 *  tint: the ends of the line lean ecto, as on the site's hero. At p = 0 it draws exactly as text() would. */
function vaporText(g: G, str: string, x: number, y: number, size: number, weight: number, color: string, tr: number, p: number, tint: boolean) {
  if (p <= 0 && !tint) { text(g, str, x, y, size, weight, color, tr); return; }
  const glyphs = vaporGlyphs(str);
  let cx = x;
  for (const gl of glyphs) {
    const adv = measure(g, gl.ch, size, weight, tr);
    if (gl.ch !== ' ') {
      const q = vaporPose(gl, p);
      if (q.alpha > 0.01) {
        g.save();
        g.globalAlpha *= q.alpha;
        g.translate(cx + adv / 2 + q.x * size, y - size * 0.35 + q.y * size); g.rotate((q.rot * Math.PI) / 180); g.scale(q.scale, q.scale);
        if (q.blur > 0.2) (g as unknown as { filter: string }).filter = `blur(${(q.blur * size / 104).toFixed(1)}px)`;
        const c = tint && gl.mix > 0 ? mixHex(color, ECTO, gl.mix) : color;
        if (q.glow > 0.2) { g.shadowColor = withAlpha(ECTO, 0.8 * (q.glow / 12)); g.shadowBlur = q.glow * size / 104 * 2; }
        else if (GLOW) { g.shadowColor = GLOW; g.shadowBlur = 10; }
        else { g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 3; g.shadowOffsetY = 1; }
        font(g, size, weight, tr); g.fillStyle = c; g.fillText(gl.ch, -adv / 2, size * 0.35);
        g.restore(); track(g, 0);
      }
    }
    cx += adv;
  }
}
function mixHex(a: string, b: string, k: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * k)).join(',')})`;
}

/** Card transitions: the heading condenses out of vapour on the way in and drifts off as vapour on the way out (calm:
 *  the card only fades). Tracked here from the frame clock so the card API (st.card) stays as it was. */
export const CARD_IN_S = 1.2, CARD_OUT_S = 1.1;
type CardClock = { shown: { c: ScreenCard; at: number } | null; left: { c: ScreenCard; at: number; twitch: string | null } | null };
const clocks = new WeakMap<object, CardClock>(), loose: CardClock = { shown: null, left: null };
/** Where a card is in its coming and going, per canvas. motion: the layout's cardMotion; calm always fades. */
export function cardPhase(card: ScreenCard | null, t: number, twitch: string | null, motion: CardMotion = 'vapor', key?: object) {
  let k = key ? clocks.get(key) : loose;
  if (!k) { k = { shown: null, left: null }; clocks.set(key!, k); }
  if ((k.shown?.c ?? null) !== card) {
    if (k.shown) k.left = { c: k.shown.c, at: t, twitch };
    k.shown = card ? { c: card, at: t } : null;
    if (card) k.left = null;
  }
  const calm = vaporCalm() || motion === 'fade', calmIn = calm || motion === 'vapor-out';
  if (k.shown) { const a = Math.max(0, t - k.shown.at), d = ease(a / CARD_IN_S); return { card: k.shown.c, vapor: calmIn ? 0 : 1 - d, alpha: calmIn ? ease(a / 0.4) : Math.min(1, a / 0.35), leaving: false, twitch }; }
  if (k.left) { const a = t - k.left.at; if (a < CARD_OUT_S) { const d = a / CARD_OUT_S; return { card: k.left.c, vapor: calm ? 0 : d, alpha: calm ? 1 - ease(a / 0.4) : 1 - ease(Math.max(0, d - 0.35) / 0.65), leaving: true, twitch: k.left.twitch }; } k.left = null; }
  return null;
}

const addresses = (twitch: string | null) => ['ozo.viviv.io', ...(twitch ? [`twitch.tv/${twitch}`] : [])];
function card(p: Painter, c: ScreenCard, twitch: string | null, vapor = 0) { const { title, line } = CARDS[c]; centreCard(p, title, line, addresses(twitch), 0.55, vapor); }

// ---------- the owner's fun ----------
/** The keygen intro's lines: a friendly terminal (no serials, cracks or patches). */
export const KEYGEN_CARD = { lines: ['$ ./ozo --chiptune', '[+] tuning the groove .......... ok', '[+] channels: 4 · pulse pulse tri noise', '>> ACCESS GRANTED'], big: 'CHIPPED BY VIVIV' };
/** How long a terminal card shows, in seconds (it fades out over the last 0.6). */
export const TERM_SECONDS = 6;
/** A phosphor terminal card (always in D's look, whatever the theme) typing itself out: the keygen intro and !card.
 *  The lines type at 28 characters a second or faster, so even a full card is typed by about 2.5 s. */
export function termCard(g: G, lock: LockId, lines: readonly string[], big: string, age: number) {
  const d = themed('D', undefined), p = new Painter(g, d, lock), was = { FACE, GLOW };
  FACE = MONO; GLOW = withAlpha(d.accent, 0.55);
  const a = Math.min(1, age / 0.3, Math.max(0, (TERM_SECONDS - age) / 0.6));
  g.save(); g.globalAlpha = a;
  g.fillStyle = 'rgba(0,0,0,0.78)'; g.fillRect(0, 0, W, H);
  const w = 1180, h = 520, x = (W - w) / 2, y = (H - h) / 2;
  p.panel(x, y, w, h);
  const all = [...lines, big], total = all.reduce((n, l) => n + l.length + 4, 0);
  const shown = Math.floor(age * Math.max(28, total / 2.5));
  const bigSize = Math.min(92, Math.floor(92 * (w - 96) / Math.max(1, measure(g, big, 92, 800))));
  let used = 0, cy = y + 72 + Math.max(0, 4 - lines.length) * 24;
  for (const [i, l] of all.entries()) {
    const n = Math.max(0, Math.min(l.length, shown - used)); used += l.length + 4;
    const isBig = i === all.length - 1, size = isBig ? bigSize : 30;
    if (isBig) cy += Math.round(bigSize * 0.55) + 8; // room above the big line's tall capitals
    // The big line, once typed, leaves as vapour over the card's last 0.9 s (calm: it fades with the card).
    const off = isBig && n === l.length && !vaporCalm() ? Math.max(0, (age - (TERM_SECONDS - 0.9)) / 0.9) : 0;
    if (n > 0 && off > 0) vaporText(g, l, (W - measure(g, l, size, 800)) / 2, cy, size, 800, d.ink, 0, off, false);
    else if (n > 0) text(g, l.slice(0, n) + (n < l.length && Math.floor(age * 4) % 2 ? '█' : ''), isBig ? (W - measure(g, l, size, 800)) / 2 : x + 48, cy, size, isBig ? 800 : 600, d.ink);
    cy += isBig ? Math.max(70, bigSize + 18) : 48;
  }
  const lk = p.lockup(28); lk.draw((W - lk.w) / 2, y + h - 70);
  g.restore(); FACE = was.FACE; GLOW = was.GLOW;
}
const keygenCard = (g: G, lock: LockId, age: number) => termCard(g, lock, KEYGEN_CARD.lines, KEYGEN_CARD.big, age);

/** Hyperspace: cards in spectrum colours streak out from the centre, faster as they go. Calm on flashes: no strobing. */
function hyperspace(g: G, age: number) {
  const n = 64, dur = 3.2, k = age / dur; if (k >= 1) return;
  const fade = Math.min(1, age / 0.25, (1 - k) / 0.2), cols = [ECTO, VIO, PINK, AMBER];
  g.save();
  g.fillStyle = `rgba(3,3,8,${0.55 * fade})`; g.fillRect(0, 0, W, H);
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + (i % 3) * 0.13, seed = ((i * 9301 + 49297) % 233280) / 233280;
    const t = Math.max(0, k * 1.3 - seed * 0.3), r = Math.pow(t, 2.2) * 1500, s = 0.15 + t * 1.6;
    const x = W / 2 + Math.cos(ang) * r, y = H / 2 + Math.sin(ang) * r * 0.62;
    g.save(); g.globalAlpha = fade * Math.min(1, t * 4); g.translate(x, y); g.rotate(ang + Math.PI / 2);
    const cw = 110 * s, ch = 70 * s;
    g.fillStyle = 'rgba(8,10,18,0.9)'; g.strokeStyle = cols[i % 4]; g.lineWidth = 2;
    g.beginPath(); g.roundRect(-cw / 2, -ch / 2, cw, ch, 8 * s); g.fill(); g.stroke();
    g.fillStyle = cols[i % 4]; g.fillRect(-cw / 2 + 8 * s, -ch / 2 + 8 * s, cw * 0.5, 4 * s);
    g.restore();
    // the streak behind each card
    g.strokeStyle = withAlpha(cols[i % 4], 0.35 * fade); g.lineWidth = 2; g.beginPath(); g.moveTo(W / 2 + Math.cos(ang) * r * 0.55, H / 2 + Math.sin(ang) * r * 0.62 * 0.55); g.lineTo(x, y); g.stroke();
  }
  g.restore();
}

function spotlightCard(p: Painter, sp: { name: string; line: string; t: number }) {
  const { g, s } = p, a = Math.min(1, sp.t / 0.4, Math.max(0, (7 - sp.t) / 0.6)); if (a <= 0) return;
  g.save(); g.globalAlpha = a;
  const head = s.cap === 'prompt' ? `> shoutout ${sp.name}` : sp.name, cap = s.cap === 'prompt' ? '' : 'SHOUT-OUT';
  const hs = 64, tw = measure(g, head, hs, 800), lw = measure(g, sp.line, 30, s.body), w = Math.max(tw, lw) + 120, h = 220, x = (W - w) / 2, y = H * 0.3 - h / 2 - (1 - ease(sp.t / 0.5)) * 30;
  p.panel(x, y, w, h);
  g.fillStyle = spec(g, x + 30, x + w - 30); g.fillRect(x + 30, y + h - 30, w - 60, 3);
  if (cap) text(g, cap, (W - measure(g, cap, 18, 800, 4)) / 2, y + 48, 18, 800, p.light ? s.ink : s.accent, 4);
  text(g, head, (W - tw) / 2, y + 122, hs, 800, s.ink);
  text(g, sp.line, (W - lw) / 2, y + 170, 30, s.body, s.ink2);
  g.restore();
}

/** One station glyph: SVG primitives on a `grid` box, stroked (or filled) in its tint at `size` px. */
export function drawGlyph(g: G, gl: OverlayGlyph, x: number, y: number, size: number) {
  const k = size / gl.grid;
  g.save(); g.translate(x, y); g.scale(k, k);
  g.lineWidth = Math.max(2.2, 3 / Math.max(0.5, k * 0.6)); g.lineCap = 'round'; g.lineJoin = 'round';
  for (const pt of gl.parts) {
    const a = pt.a as Record<string, number & string>, c = pt.dim ? gl.ink : gl.tint;
    g.globalAlpha = pt.dim ? Math.max(0.35, pt.dim) : 1; g.strokeStyle = c; g.fillStyle = c;
    let path: Path2D | null = null;
    if (pt.el === 'path') path = new Path2D(String(a.d));
    else { path = new Path2D();
      if (pt.el === 'circle') path.arc(+a.cx, +a.cy, +a.r, 0, Math.PI * 2);
      else if (pt.el === 'ellipse') path.ellipse(+a.cx, +a.cy, +a.rx, +a.ry, 0, 0, Math.PI * 2);
      else if (pt.el === 'rect') path.roundRect(+a.x, +a.y, +a.width, +a.height, +(a.rx ?? 0));
      else if (pt.el === 'line') { path.moveTo(+a.x1, +a.y1); path.lineTo(+a.x2, +a.y2); }
      else if (pt.el === 'polyline') { const n = String(a.points).trim().split(/[\s,]+/).map(Number); for (let i = 0; i + 1 < n.length; i += 2) { if (i) path.lineTo(n[i]!, n[i + 1]!); else path.moveTo(n[i]!, n[i + 1]!); } }
    }
    if (pt.fill) g.fill(path); else g.stroke(path);
  }
  g.restore();
}

/** The list card: stations with their glyphs and the word that picks them, the looks, or the cheat sheet. */
function listCard(p: Painter, c: ListCard) {
  const { g, s } = p, prompt = s.cap === 'prompt', n = c.rows.length, many = n > 12, size = many ? 24 : 28, rowH = many ? 40 : 46, icon = c.rows.some((r) => r.glyph) ? size + 12 : 0;
  const cols = n > 16 ? 3 : n > 7 ? 2 : 1, per = Math.ceil(n / cols);
  const cw = Math.max(...c.rows.map((r) => icon + measure(g, r.label, size, 650) + (r.hint ? measure(g, `  ${r.hint}`, size - 6, s.body) : 0))) + 56;
  const foot = c.foot ?? [], w = Math.min(W - 2 * MX, Math.max(cols * cw, ...foot.map((f) => measure(g, f, 20, s.body))) + 80), h = 116 + per * rowH + foot.length * 32 + 14, x = MX, y = Math.max(MY + 60, Math.round(H * 0.5 - h / 2));
  p.panel(x, y, w, h);
  text(g, prompt ? `$ ${c.title}` : c.title.toUpperCase(), x + 40, y + 58, prompt ? 28 : 20, 700, p.light ? s.ink : s.accent, prompt ? 0 : 3);
  c.rows.forEach((r, i) => {
    const cx = x + 40 + Math.floor(i / per) * cw, cy = y + 112 + (i % per) * rowH;
    if (r.glyph) drawGlyph(g, r.glyph, cx, cy - size * 0.95, size + 4);
    text(g, r.label, cx + icon, cy, size, 650, s.ink);
    if (r.hint) text(g, `  ${r.hint}`, cx + icon + measure(g, r.label, size, 650), cy, size - 6, s.body, s.ink2);
  });
  foot.forEach((f, i) => text(g, fit(g, f, 20, w - 80, s.body), x + 40, y + h - 20 - (foot.length - 1 - i) * 32, 20, s.body, s.ink2));
}

function genresCard(p: Painter, list: string[]) {
  const { g, s } = p, head = s.cap === 'prompt' ? '$ ls genres/' : 'genres', many = list.length > 12, size = many ? 25 : 30, rowH = many ? 36 : 44;
  const cols = list.length > 24 ? 4 : many ? 3 : 2, per = Math.ceil(list.length / cols), cw = Math.max(...list.map((l) => measure(g, l, size, 600))) + 60, w = cols * cw + 80, h = 110 + per * rowH + 30, x = MX, y = Math.round(H * 0.42);
  p.panel(x, y, w, h);
  text(g, s.cap === 'prompt' ? head : head.toUpperCase(), x + 40, y + 58, s.cap === 'prompt' ? 28 : 20, 700, p.light ? s.ink : s.accent, s.cap === 'prompt' ? 0 : 3);
  list.forEach((l, i) => text(g, (s.cap === 'prompt' ? '· ' : '') + l, x + 40 + Math.floor(i / per) * cw, y + 110 + (i % per) * rowH, size, 600, s.ink));
}

// ---------- reaction bursts, rain and confetti ----------
interface Bit { x: number; y: number; vx: number; vy: number; life: number; color: string; glyph: string; kind: 'bar' | 'dot' | 'glyph' | 'confetti' | 'rain'; spin: number; rot: number }
export class Bursts {
  private ps: Bit[] = [];
  origin = railPoint(0.34);
  /** The theme's burst style (set by drawOverlay each frame). */
  kind: ThemeSpec['bursts'] = { kind: 'bars' };
  accent = ECTO; face = SANS;
  private rainUntil = 0; private rainGlyph = ''; private rainAcc = 0;
  fire(strength = 1) {
    const n = Math.round((this.kind.kind === 'glyphs' ? 12 : 22) * strength), colors = [this.accent, VIO, PINK, AMBER], gl = this.kind.glyphs ?? [''];
    const k = this.kind.kind === 'bars' ? 'bar' : this.kind.kind === 'dots' ? 'dot' : 'glyph';
    for (let i = 0; i < n && this.ps.length < 320; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, sp = 5 + Math.random() * 9;
      this.ps.push({ x: this.origin.x + (Math.random() - 0.5) * 30, y: this.origin.y - 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, color: colors[i % 4], glyph: gl[i % gl.length], kind: k, spin: 0, rot: 0 });
    }
  }
  /** One spectrum confetti burst from the top centre (one flash: the page holds it to the flash cap). */
  confetti() {
    const colors = [ECTO, VIO, PINK, AMBER];
    for (let i = 0; i < 160 && this.ps.length < 480; i++) {
      const a = Math.PI / 2 + (Math.random() - 0.5) * 2.2, sp = 6 + Math.random() * 12;
      this.ps.push({ x: W / 2 + (Math.random() - 0.5) * 200, y: -20, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6, life: 1.6, color: colors[i % 4], glyph: '', kind: 'confetti', spin: (Math.random() - 0.5) * 0.4, rot: Math.random() * 6 });
    }
  }
  /** Emoji rain for `seconds` (an allow-listed emoji). */
  rain(emoji: string, seconds = 10, now = performance.now()) { this.rainGlyph = emoji; this.rainUntil = now + seconds * 1000; }
  draw(g: G, dt: number, now = performance.now()) {
    if (now < this.rainUntil) {
      this.rainAcc += dt * 14;
      while (this.rainAcc >= 1 && this.ps.length < 480) { this.rainAcc -= 1; this.ps.push({ x: MX + Math.random() * (W - 2 * MX), y: -40, vx: (Math.random() - 0.5) * 0.6, vy: 3 + Math.random() * 3, life: 3, color: '#fff', glyph: this.rainGlyph, kind: 'rain', spin: (Math.random() - 0.5) * 0.05, rot: 0 }); }
    }
    if (!this.ps.length) return;
    g.save();
    for (const p of this.ps) {
      const grav = p.kind === 'rain' ? 0.02 : p.kind === 'confetti' ? 0.12 : 0.16;
      p.x += p.vx * dt * 60; p.y += p.vy * dt * 60; p.vy += grav * dt * 60; p.vx *= p.kind === 'confetti' ? 0.985 : 0.98; p.rot += p.spin * dt * 60;
      p.life -= dt * (p.kind === 'rain' ? 0 : 0.75);
      const l = Math.max(0, Math.min(1, p.life));
      g.save(); g.globalAlpha = l * 0.95;
      if (p.kind === 'bar') { g.globalCompositeOperation = 'lighter'; g.shadowColor = p.color; g.shadowBlur = 10; g.fillStyle = p.color; g.translate(p.x, p.y); g.rotate(Math.atan2(p.vy, p.vx) + Math.PI / 2); g.beginPath(); g.roundRect(-4, -13, 8, 26, 2); g.fill(); }
      else if (p.kind === 'dot') { g.globalCompositeOperation = 'lighter'; const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, 12); gr.addColorStop(0, p.color); gr.addColorStop(1, 'transparent'); g.fillStyle = gr; g.beginPath(); g.arc(p.x, p.y, 12, 0, Math.PI * 2); g.fill(); }
      else if (p.kind === 'confetti') { g.fillStyle = p.color; g.translate(p.x, p.y); g.rotate(p.rot); g.fillRect(-7, -3.5, 14, 7 * Math.abs(Math.cos(p.rot * 1.7)) + 1); }
      else { g.shadowColor = p.color; g.shadowBlur = p.kind === 'rain' ? 0 : 10; g.fillStyle = p.color; g.font = `700 ${p.kind === 'rain' ? 48 : 34}px ${this.face}`; g.translate(p.x, p.y); g.rotate(p.rot); g.fillText(p.glyph, 0, 0); }
      g.restore();
    }
    g.restore();
    this.ps = this.ps.filter((p) => p.life > 0 && p.y < H + 60);
  }
}

// ---------- layout ----------
/** Stacks boxes in a corner: top corners from MY down, bottom corners from `bottom` up. Returns the boxes' rects. */
function stack(corner: Corner, boxes: Box[], bottom: number, top = MY) {
  let y = corner[0] === 't' ? top : bottom;
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (const b of boxes) {
    const x = corner[1] === 'l' ? MX : W - MX - b.w;
    if (corner[0] === 't') { b.draw(x, y); out.push({ x, y, w: b.w, h: b.h }); y += b.h + 16; }
    else { y -= b.h; b.draw(x, y); out.push({ x, y, w: b.w, h: b.h }); y -= 16; }
  }
  return out;
}

/** The theme a frame is drawn in: a chat or owner pick over the saved one, with its customisation. */
export function themeFor(layout: OverlayLayout, override: ThemeId | null): ThemeSpec { const id = override ?? layout.theme ?? 'D'; return themed(id, layout.custom?.[id]); }

export function drawOverlay(g: G, st: OverlayState, layout: OverlayLayout, bursts?: Bursts) {
  const s = themeFor(layout, st.theme), lockId = layout.lockup ?? 'L3', p = new Painter(g, s, lockId), o = st.owner ?? NO_OWNER;
  FACE = s.font === 'mono' ? MONO : SANS; GLOW = s.glow ? withAlpha(s.accent, 0.55) : null; SPIN = o.spin;
  if (bursts) { bursts.kind = s.bursts; bursts.accent = s.accent; bursts.face = FACE; }
  const creditLine = st.look?.credit ?? null, viewersOn = layout.viewers?.on !== false;
  try {
    if (o.blackout > 0) {
      // fade to black: only the maker lockup (and a third-party look's credit, which is never hidden) stays
      g.fillStyle = `rgba(0,0,0,${Math.min(1, o.blackout)})`; g.fillRect(0, 0, W, H);
      if (o.blackout >= 0.6) {
        g.save(); g.globalAlpha = Math.min(1, (o.blackout - 0.6) / 0.4); const lk = p.lockup(44); lk.draw((W - lk.w) / 2, (H - lk.h) / 2); g.restore();
        if (creditLine) stack(s.corners.credit, [credit(p, creditLine)], H - MY);
        return;
      }
    }
    if (o.term) { termCard(g, lockId, o.term.lines, o.term.big, o.term.age); if (creditLine) stack(s.corners.credit, [credit(p, creditLine)], H - MY); return; }
    if (o.keygen !== null) { keygenCard(g, lockId, o.keygen); if (creditLine) stack(s.corners.credit, [credit(p, creditLine)], H - MY); return; }
    const cp = cardPhase(st.card, st.t, st.twitch, layout.cardMotion, g.canvas);
    if (cp && !cp.leaving) {
      g.save(); g.globalAlpha = cp.alpha; card(p, cp.card, cp.twitch, cp.vapor); g.restore();
      stack(s.corners.ident, [ident(p, st, viewersOn)], H - MY);
      if (creditLine) stack(s.corners.credit, [credit(p, creditLine)], H - MY);
      return;
    }
    if (o.hyperspace !== null) hyperspace(g, o.hyperspace);
    if (s.scrim) { const gr = g.createLinearGradient(0, H, 0, H - 420); gr.addColorStop(0, `rgba(0,0,0,${s.scrim})`); gr.addColorStop(0.5, `rgba(0,0,0,${s.scrim * 0.5})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, H - 420, W, 420); }
    const progress = st.now?.progress ?? 0, dot = railPoint(progress);
    if (s.rail) rail(g, s, progress);
    const bottom = s.rail ? ON_RAIL : s.ticker ? H - MY - TICKER_H - 24 : H - MY;
    const per: Record<Corner, Box[]> = { tl: [], tr: [], bl: [], br: [] };
    const fun = layout.devMark?.on === false ? null : (st.liveFun ?? { variant: 'terminal' as const, headline: DOIN_IT_LIVE, sub: 'in active development', events: [], folds: [], bubbles: [], ticks: [], flood: null });
    if (fun) per[devMarkCorner(s.corners.ident)].push(doinItLiveMark(p, fun.sub, fun.variant));
    per[s.corners.ident].push(ident(p, st, viewersOn));
    if (o.toast) per[s.corners.ident].push(toast(p, o.toast));
    if (layout.badge.on && st.look?.original) per[s.corners.ident].push(badge(p));
    const pollOn = layout.poll.on && st.poll && st.poll.options.length;
    if (pollOn) per[s.corners.poll].push(poll(p, st.poll!));
    // credit: below the rail (F), in the ticker (E), else lowest in its corner
    const creditBox = creditLine && !s.ticker ? credit(p, creditLine) : null;
    if (creditBox && !s.rail) per[s.corners.credit].push(creditBox);
    const nowBox = layout.nowPlaying.on && st.now ? nowPlaying(p, st.now, { level: st.level, wave: st.wave }) : null;
    const showNext = st.upNext && !(st.now?.kind === 'generate' && st.upNext === 'Generate');
    const steerOn = layout.steering.on && st.steering && !st.poll;
    if (s.rail) {
      // F: now playing and up next sit on the rail; steering is a marker at the now dot
      const np = nowBox ? stack(s.corners.nowPlaying, [nowBox], ON_RAIL)[0] : null;
      const npEdge = np ? (np.x < W / 2 ? np.x + np.w + 32 : np.x - 32) : MX;
      const nb = showNext ? upNext(p, st.upNext!) : null, nextLeftSide = s.corners.nowPlaying[1] === 'r';
      let nx: { x: number; w: number } | null = null;
      if (nb) { const x = nextLeftSide ? MX : W - MX - nb.w; if (nextLeftSide ? x + nb.w < npEdge - 360 : x > npEdge + 360) { nb.draw(x, ON_RAIL - nb.h); marker(g, x + nb.w / 2, 'rgba(255,255,255,0.6)'); nx = { x, w: nb.w }; } }
      if (steerOn) {
        const sb = steering(p, st.steering!), lo = np && np.x < W / 2 ? npEdge : nx && nextLeftSide ? nx.x + nx.w + 32 : MX, hi = np && np.x >= W / 2 ? npEdge : nx && !nextLeftSide ? nx.x - 32 : W - MX;
        const x = Math.max(lo, Math.min(dot.x - 30, hi - sb.w));
        if (x >= lo && x + sb.w <= hi) { sb.draw(x, ON_RAIL - sb.h); marker(g, x + 30, s.accent); } else per[s.corners.poll].push(sb);
      }
      if (creditBox) { const x = s.corners.credit[1] === 'l' ? MX : W - MX - creditBox.w; if (s.corners.credit[0] === 'b') creditBox.draw(x, H - MY - creditBox.h); else per[s.corners.credit].push(creditBox); }
    } else {
      if (nowBox) per[s.corners.nowPlaying].push(nowBox);
      if (showNext && !s.ticker) per[s.corners.nowPlaying].push(upNext(p, st.upNext!));
      if (steerOn && !s.ticker) per[pollOn ? s.corners.nowPlaying : s.corners.poll].push(steering(p, st.steering!));
    }
    let nowRect: { x: number; y: number; w: number; h: number } | null = null;
    const taken: Rect[] = [];
    for (const c of ['tl', 'tr', 'bl', 'br'] as Corner[]) {
      const rects = stack(c, per[c], bottom);
      taken.push(...rects);
      const i = nowBox ? per[c].indexOf(nowBox) : -1; if (i >= 0) nowRect = rects[i];
    }
    if (s.ticker) ticker(p, st, creditLine);
    // the Control spotlight: only where nothing else is (never over Now playing or the LIVE ident), never with a card up
    const spot = st.control;
    if (spot && spot.alpha > 0.01 && layout.control?.on !== false && !o.genres && !st.list && !o.spotlight) {
      if (s.rail) taken.push({ x: 0, y: ON_RAIL - 150, w: W, h: H - ON_RAIL + 150 });
      if (s.ticker) taken.push({ x: 0, y: H - MY - TICKER_H - 24, w: W, h: TICKER_H + MY + 24 });
      const r = placeSpot(SPOT_W, SPOT_H, taken, { W, H, MX, MY, bottom });
      if (r) drawKeysSpot(g, r, spot.content, { accent: s.accent, alpha: spot.alpha, face: FACE });
    }
    if (fun) drawLiveFun(g, fun);
    if (o.genres) genresCard(p, o.genres);
    else if (st.list) listCard(p, st.list);
    if (o.spotlight) spotlightCard(p, o.spotlight);
    if (bursts) bursts.origin = s.rail ? dot : nowRect ? { x: nowRect.x + nowRect.w / 2, y: nowRect.y } : { x: W / 2, y: H - MY - 120 };
    if (cp?.leaving && cp.alpha > 0.01) { g.save(); g.globalAlpha = cp.alpha; card(p, cp.card, cp.twitch, cp.vapor); g.restore(); }
    if (s.frameScan) { g.fillStyle = 'rgba(0,0,0,0.06)'; for (let yy = 3; yy < H; yy += 4) g.fillRect(0, yy, W, 1); }
    if (o.blackout > 0) { g.fillStyle = `rgba(0,0,0,${o.blackout})`; g.fillRect(0, 0, W, H); }
  } finally { GLOW = null; FACE = SANS; SPIN = 0; }
}
