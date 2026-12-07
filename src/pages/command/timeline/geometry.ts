// The timeline's space, as plain math (no DOM, no GL), so it can be tested. Four axes:
//   x  time (rank and clock blended, so a burst of merges in one hour still spreads out),
//   y  area (one lane each),
//   z  status (what needs the owner comes forward),
//   w  size (lines changed, log scale).
// w is rotated into y and z (planes YW and ZW, like a tesseract turning), then projected 4D → 3D by a perspective
// along w, then 3D → screen by a camera that orbits a little with the pointer.
import { AREAS, type Area, type Feature, type Status } from '../../../../modules/timeline/types';

/** The viviv spectrum, led by ecto blue, walked across the areas. */
export const AREA_COLOR: Record<Area, string> = {
  ozo: '#7cf3ff', station: '#8fd0ff', library: '#a99bff', docs: '#d39cf2', music: '#ff8fd6', brand: '#ffb2b0', privacy: '#ffd59a',
};
export const STATUS_Z: Record<Status, number> = { landed: 0, 'in progress': 1.3, 'not checked in Live': 2.1, 'waiting on you': 3 };
/** 0 a full glow, 1 a ring with a core, 2 a ring that pulses, 3 a faint ring. Matches the point shader. */
export const STATUS_SHAPE: Record<Status, number> = { landed: 0, 'in progress': 1, 'waiting on you': 2, 'not checked in Live': 3 };

export const LANE_GAP = 1.6;
export const laneY = (a: Area) => (AREAS.indexOf(a) - (AREAS.length - 1) / 2) * -LANE_GAP;
/** -1.6 (a few lines) to 1.6 (ten thousand or more). */
export const sizeW = (lines: number) => (Math.min(1, Math.log10(1 + Math.max(0, lines)) / 4) * 2 - 1) * 1.6;

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/* Time -------------------------------------------------------------------------------------------------------- */

export const UNIT = 0.95;
/** World x for a time: 60% by rank (each feature gets room), 40% by the clock. Monotone, and linear past both ends. */
export function timeAxis(sorted: readonly number[]): (t: number) => number {
  const n = sorted.length;
  if (!n) return () => 0;
  const t0 = sorted[0], t1 = sorted[n - 1], span = Math.max(1, t1 - t0);
  const clock = (t: number) => ((t - t0) / span) * (n - 1);
  const rank = (t: number) => {
    if (t <= t0) return clock(t);
    if (t >= t1) return n - 1 + clock(t) - clock(t1);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sorted[m] <= t) lo = m; else hi = m; }
    const a = sorted[lo], b = sorted[hi];
    return lo + (b > a ? (t - a) / (b - a) : 0);
  };
  return (t) => UNIT * (0.6 * rank(t) + 0.4 * clock(t));
}

export interface Tick { t: number; label: string; major: boolean }
/** Ticks for a span: hours (every 1, 2, 3 or 6) when it is under four days, days after that. Midnight is major. */
export function ticks(t0: number, t1: number, maxTicks = 40): Tick[] {
  const H = 3600_000, D = 24 * H, span = t1 - t0;
  if (!(span > 0)) return [];
  const out: Tick[] = [];
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  if (span < 4 * D) {
    const step = [1, 2, 3, 6, 12].find((s) => span / (s * H) <= maxTicks) ?? 12;
    const d = new Date(t0); d.setMinutes(0, 0, 0);
    for (let t = d.getTime(); t <= t1 + H; t += H) {
      const h = new Date(t).getHours();
      if (h % step) continue;
      out.push({ t, label: h === 0 ? day(t) : `${String(h).padStart(2, '0')}:00`, major: h === 0 });
    }
  } else {
    const d = new Date(t0); d.setHours(0, 0, 0, 0);
    const every = Math.max(1, Math.ceil(span / D / maxTicks));
    for (let i = 0, t = d.getTime(); t <= t1 + D; i++, d.setDate(d.getDate() + 1), t = d.getTime()) {
      if (i % every === 0) out.push({ t, label: day(t), major: new Date(t).getDay() === 1 });
    }
  }
  return out;
}

/* 4D → 3D ----------------------------------------------------------------------------------------------------- */

export interface V4 { x: number; y: number; z: number; w: number }
export interface V3 { x: number; y: number; z: number; s: number }

export const featurePoint = (f: Feature, x: (t: number) => number): V4 => ({ x: x(f.ts), y: laneY(f.area), z: STATUS_Z[f.status], w: sizeW(f.lines) });

/** Rotates in YW by `a` and in ZW by a/2. */
export function rotate4(p: V4, a: number): V4 {
  const c = Math.cos(a), s = Math.sin(a);
  const y = p.y * c - p.w * s, w1 = p.y * s + p.w * c;
  const b = a / 2, cb = Math.cos(b), sb = Math.sin(b);
  const z = p.z * cb - w1 * sb, w = p.z * sb + w1 * cb;
  return { x: p.x, y, z, w };
}
export const W_EYE = 11;
/** Perspective along w around the camera's x: near-w points swell, far-w ones shrink. */
export function project4(p: V4, cx: number): V3 {
  const s = W_EYE / (W_EYE - Math.max(-W_EYE * 0.6, Math.min(W_EYE * 0.6, p.w)));
  return { x: cx + (p.x - cx) * (1 + (s - 1) * 0.35), y: p.y * s, z: p.z * s, s };
}

/* 3D → screen ------------------------------------------------------------------------------------------------- */

export interface Camera { x: number; y: number; z: number; dist: number; yaw: number; pitch: number }
export interface Screen { x: number; y: number; depth: number; scale: number }
export interface View { ex: number; ey: number; ez: number; r: number[]; u: number[]; f: number[]; focal: number; w: number; h: number }

export function view(c: Camera, w: number, h: number): View {
  const cp = Math.cos(c.pitch);
  const ex = c.x + c.dist * Math.sin(c.yaw) * cp, ey = c.y + c.dist * Math.sin(c.pitch), ez = c.z + c.dist * Math.cos(c.yaw) * cp;
  let f = [c.x - ex, c.y - ey, c.z - ez];
  const fl = Math.hypot(f[0], f[1], f[2]) || 1; f = f.map((v) => v / fl);
  let r = [f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0]; // f × up(0,1,0)
  const rl = Math.hypot(r[0], r[1], r[2]) || 1; r = r.map((v) => v / rl);
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { ex, ey, ez, r, u, f, focal: Math.min(w, h * 1.6) * 0.85, w, h };
}
/** A world point on screen (CSS pixels), or null when it is behind the camera. */
export function toScreen(v: View, x: number, y: number, z: number): Screen | null {
  const dx = x - v.ex, dy = y - v.ey, dz = z - v.ez;
  const zc = dx * v.f[0] + dy * v.f[1] + dz * v.f[2];
  if (zc < 0.4) return null;
  const xc = dx * v.r[0] + dy * v.r[1] + dz * v.r[2], yc = dx * v.u[0] + dy * v.u[1] + dz * v.u[2];
  const k = v.focal / zc;
  return { x: v.w / 2 + xc * k, y: v.h / 2 - yc * k, depth: zc, scale: k };
}

/* Picking and stepping ---------------------------------------------------------------------------------------- */

/** The index of the nearest point within `r` pixels (nearer to the camera wins a tie), or -1. */
export function nearest(pts: readonly ({ x: number; y: number; depth: number; r: number } | null)[], x: number, y: number, r = 16): number {
  let best = -1, bd = Infinity;
  pts.forEach((p, i) => {
    if (!p) return;
    const d = Math.hypot(p.x - x, p.y - y) - Math.max(0, p.r - 6) * 0.6;
    if (d <= r && d + p.depth * 0.01 < bd) { bd = d + p.depth * 0.01; best = i; }
  });
  return best;
}
/** The next id in time order (dir 1) or the one before (-1), from `current` (or the one nearest `near`). */
export function step(order: readonly Feature[], current: string | null, dir: 1 | -1, nearTs?: number): string | null {
  if (!order.length) return null;
  let i = current ? order.findIndex((f) => f.id === current) : -1;
  if (i < 0) {
    if (nearTs === undefined) return order[dir > 0 ? 0 : order.length - 1].id;
    i = order.findIndex((f) => f.ts >= nearTs);
    if (i < 0) i = order.length;
    return order[Math.max(0, Math.min(order.length - 1, dir > 0 ? i : i - 1))].id;
  }
  return order[Math.max(0, Math.min(order.length - 1, i + dir))].id;
}

/** A frame-rate independent ease toward a target: k per second. */
export const ease = (from: number, to: number, dt: number, k = 5) => from + (to - from) * (1 - Math.exp(-k * dt));
