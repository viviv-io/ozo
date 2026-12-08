// The Control spotlight: one overlay slot on the stream picture that shows a control the owner is playing live. Its
// first content is the keys (jam on air from kekek in the cockpit): the keys held, the station's scale marked on them,
// and the chord ("Am7 · in key"). Later controls (a knob being ridden, pads) fill the same slot with their own content
// kind. It appears while its control is in use and fades SPOT_HOLD_MS after the last touch; it goes where no other
// overlay piece is (never over Now playing or the LIVE ident), and draws nothing when no free place fits. It never
// shows a name, a device or anything typed. The state machine and the placement are pure (tested); drawing is canvas.
import { ECTO, SANS, withAlpha } from './themes';

export const SPOT_HOLD_MS = 3000;
export const SPOT_IN_MS = 150;
export const SPOT_OUT_MS = 600;

/** The keys: what is held (MIDI notes), the station's scale (pitch classes) and tonic, and the chord read. */
export interface KeysSpot { kind: 'keys'; held: number[]; scale: number[]; tonic: number | null; keyName: string | null; chord: string; fit: string; low: number; high: number }
/** What the slot can show. Later: { kind: 'knob', … }, { kind: 'pads', … }. */
export type SpotContent = KeysSpot;
export interface ControlSpotView { alpha: number; content: SpotContent }

export type SpotPhase = 'hidden' | 'in' | 'shown' | 'out';

/** The slot's fade: on (its control is armed and the cockpit lets it show), and when the control was last touched. */
export class SpotFader {
  alpha = 0;
  private last = -Infinity;
  /** Steps the fade to `now` (ms); returns the alpha. `held` counts what is down now (a held key keeps it up). */
  step(on: boolean, held: number, lastTouch: number, now: number): number {
    const dt = Number.isFinite(this.last) ? Math.max(0, Math.min(250, now - this.last)) : 0;
    this.last = now;
    const want = on && (held > 0 || now - lastTouch < SPOT_HOLD_MS) ? 1 : 0;
    if (want > this.alpha) this.alpha = Math.min(1, this.alpha + dt / SPOT_IN_MS);
    else if (want < this.alpha) this.alpha = Math.max(0, this.alpha - dt / SPOT_OUT_MS);
    return this.alpha;
  }
  phase(on: boolean, held: number, lastTouch: number, now: number): SpotPhase {
    const want = on && (held > 0 || now - lastTouch < SPOT_HOLD_MS);
    if (this.alpha <= 0) return want ? 'in' : 'hidden';
    if (this.alpha >= 1) return want ? 'shown' : 'out';
    return want ? 'in' : 'out';
  }
}

/** The keys shown: two octaves from a C, moved only when a held note falls outside them (so the keyboard doesn't jump). */
export function keysRange(held: readonly number[], cur: { low: number; high: number } | null): { low: number; high: number } {
  const base = cur ?? { low: 48, high: 72 };
  if (!held.length) return base;
  const lo = Math.min(...held), hi = Math.max(...held);
  if (lo >= base.low && hi < base.high) return base;
  const low = Math.max(0, Math.floor(lo / 12) * 12);
  const span = hi - low >= 24 ? 36 : 24;
  return { low, high: Math.min(128, low + span) };
}

export interface Rect { x: number; y: number; w: number; h: number }
const hits = (a: Rect, b: Rect, m: number) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/** Where the slot goes: the first free place of top centre, right middle, left middle, bottom centre (above `bottom`),
 *  clear of every rect already drawn by `margin`; null when none is free (then it isn't drawn at all). */
export function placeSpot(w: number, h: number, taken: readonly Rect[], frame: { W: number; H: number; MX: number; MY: number; bottom: number }, margin = 24): Rect | null {
  const { W, H, MX, MY, bottom } = frame;
  const spots: Rect[] = [
    { x: (W - w) / 2, y: MY, w, h },
    { x: W - MX - w, y: (H - h) / 2, w, h },
    { x: MX, y: (H - h) / 2, w, h },
    { x: (W - w) / 2, y: bottom - h, w, h },
  ];
  return spots.find((r) => r.y >= 0 && r.y + r.h <= H && !taken.some((t) => hits(r, t, margin))) ?? null;
}

export const SPOT_W = 560, SPOT_H = 196;

const BLACK = new Set([1, 3, 6, 8, 10]);
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** Draws the keys content at (x, y) in the slot's size, in the theme's accent. */
export function drawKeysSpot(g: CanvasRenderingContext2D, r: Rect, c: KeysSpot, o: { accent?: string; alpha: number; face?: string }) {
  const accent = o.accent ?? ECTO, face = o.face ?? SANS;
  g.save();
  g.globalAlpha = o.alpha;
  // the panel: dark glass, a thin accent edge
  g.save(); g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 30; g.shadowOffsetY = 12;
  g.fillStyle = 'rgba(8,9,16,0.72)'; g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 18); g.fill(); g.restore();
  g.strokeStyle = withAlpha(accent, 0.35); g.lineWidth = 1.5; g.beginPath(); g.roundRect(r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5, 18); g.stroke();
  // the read: the chord large, how it sits in the key, the key on the right
  const px = r.x + 22, top = r.y + 18;
  g.fillStyle = '#f6f6f3'; g.font = `700 38px ${face}`; g.textBaseline = 'alphabetic';
  const chord = c.chord || '·';
  g.fillText(chord, px, top + 36);
  const cw = g.measureText(chord).width;
  if (c.fit) { g.font = `600 18px ${face}`; g.fillStyle = c.fit === 'in key' ? accent : '#ffd59a'; g.fillText(c.fit, px + cw + 14, top + 34); }
  if (c.keyName) { g.font = `500 18px ${face}`; g.fillStyle = 'rgba(246,246,243,0.7)'; const kw = g.measureText(c.keyName).width; g.fillText(c.keyName, r.x + r.w - 22 - kw, top + 34); }
  // the keys
  const kx = r.x + 20, ky = r.y + 70, kw = r.w - 40, kh = r.h - 88;
  const notes: number[] = []; for (let n = c.low; n < c.high; n++) notes.push(n);
  const whites = notes.filter((n) => !BLACK.has(mod12(n)));
  const ww = kw / Math.max(1, whites.length);
  const held = new Set(c.held), scale = new Set(c.scale.map(mod12));
  const xOf = new Map<number, number>();
  whites.forEach((n, i) => xOf.set(n, kx + i * ww));
  for (const n of whites) {
    const x = xOf.get(n)!, on = held.has(n);
    g.fillStyle = on ? accent : 'rgba(236,238,245,0.92)';
    if (on) { g.save(); g.shadowColor = accent; g.shadowBlur = 18; }
    g.beginPath(); g.roundRect(x + 1.5, ky, ww - 3, kh, [0, 0, 6, 6]); g.fill();
    if (on) g.restore();
    if (scale.has(mod12(n))) { g.fillStyle = on ? '#05060a' : withAlpha(accent, mod12(n) === c.tonic ? 1 : 0.75); g.beginPath(); g.arc(x + ww / 2, ky + kh - 14, mod12(n) === c.tonic ? 6 : 4, 0, Math.PI * 2); g.fill(); }
  }
  const bw = ww * 0.6, bh = kh * 0.6;
  for (const n of notes) {
    if (!BLACK.has(mod12(n))) continue;
    const left = xOf.get(n - 1); if (left === undefined) continue;
    const x = left + ww - bw / 2, on = held.has(n);
    g.fillStyle = on ? accent : '#15161f';
    if (on) { g.save(); g.shadowColor = accent; g.shadowBlur = 18; }
    g.beginPath(); g.roundRect(x, ky, bw, bh, [0, 0, 4, 4]); g.fill();
    if (on) g.restore();
    if (scale.has(mod12(n))) { g.fillStyle = on ? '#05060a' : withAlpha(accent, mod12(n) === c.tonic ? 1 : 0.8); g.beginPath(); g.arc(x + bw / 2, ky + bh - 10, mod12(n) === c.tonic ? 5 : 3.5, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
}
