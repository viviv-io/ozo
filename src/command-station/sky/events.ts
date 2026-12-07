// starfield sky: one attention event over time. Pure: given the event and the clock, where the comet, star or
// wormhole is, how strong it is, where the label and the helper sit and what mood the helper is in. The sky layer
// feeds the numbers to the shader; the events layer places the label and draws the helper. Every change is a slow
// ease (seconds), so nothing flashes.
import { hash, type EventKind } from './director';
import type { Mood } from './creatures';

/** One event, as the director makes it and as native forwards it ({type:'event', ...}). Times in ms (Date.now()). */
export interface SkyEvent {
  id: string; itemId: string; kind: EventKind; title: string; url: string;
  x: number; y: number;       // where it settles, 0..1 of the view, y down
  start: number;              // when it began
  hold: number;               // how long it stays once it has arrived
  clearedAt?: number;         // the item cleared: celebrate, then go
}
export const ARRIVE: Record<EventKind, number> = { comet: 12_000, flare: 4_000, wormhole: 9_000 };
export const LEAVE = 4_000, CELEBRATE = 3_500, HOLD = 50_000;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (k: number) => { const t = clamp01(k); return t * t * (3 - 2 * t); };

/** When the event is over (nothing left on screen). */
export const endsAt = (e: SkyEvent) => (e.clearedAt !== undefined ? Math.min(e.clearedAt + CELEBRATE + LEAVE, e.start + ARRIVE[e.kind] + e.hold + LEAVE) : e.start + ARRIVE[e.kind] + e.hold + LEAVE);
export const isOver = (e: SkyEvent, now: number) => now >= endsAt(e);

export interface EventFrame {
  /** Shader inputs: [kind 1..3, x, y, strength], [dir x, dir y, hold, 0], [quasar x, y, amount, jet angle]. */
  ev: [number, number, number, number]; ev2: [number, number, number, number]; ev3: [number, number, number, number];
  /** Label place (0..1, y down) and opacity. */
  label: { x: number; y: number; a: number };
  /** Helper place (0..1) and mood; dir -1 / 1 faces left or right. */
  helper: { x: number; y: number; a: number; mood: Mood; dir: number; fly: number; fromX: number };
  /** Where the warp should drift (0..1, y down). */
  focus: { x: number; y: number };
}

const KIND_NUM: Record<EventKind, number> = { comet: 1, flare: 2, wormhole: 3 };
/** A still frame (Reduce Motion, Performance): everything in place, fully shown, resting. */
export function eventFrame(e: SkyEvent, now: number, still = false): EventFrame {
  const h = hash(e.id), side = h & 1 ? 1 : -1;
  const age = still ? ARRIVE[e.kind] + 1 : now - e.start;
  const arrive = ease(age / ARRIVE[e.kind]);
  const end = endsAt(e);
  const out = still ? 1 : ease((end - now) / LEAVE);
  const s = Math.min(ease(age / 2500), out);
  // The comet comes in from one side, slowing to a near stop; the others appear in place.
  const ang = ((h >>> 3) % 1000) / 1000 * 0.5 - 0.25;
  const dx = side * Math.cos(ang), dy = Math.sin(ang);
  let px = e.x, py = e.y;
  if (e.kind === 'comet') {
    const left = (1 - arrive) ** 2;
    const drift = still ? 0 : Math.max(0, age - ARRIVE.comet) / 1000 * 0.0006;
    px = e.x - dx * 0.7 * left + dx * drift; py = e.y - dy * 0.7 * left + dy * drift;
  }
  // The wormhole spits a quasar out (from 40% of its arrival), which drifts a little way and carries the name.
  let ev3: [number, number, number, number] = [0, 0, 0, 0];
  let lx = px, ly = py + 0.06;
  if (e.kind === 'wormhole') {
    const k = ease((age / ARRIVE.wormhole - 0.4) / 0.6);
    const qx = e.x + side * 0.09 * k, qy = e.y + 0.05 * k;
    ev3 = [qx, qy, k * out, Math.PI / 2 + ang];
    lx = qx; ly = qy + 0.06;
  }
  const labelA = still ? 1 : Math.min(ease((age - ARRIVE[e.kind] * 0.6) / 2500), out);
  // The helper flies in from the edge on the comet's side, then rests beside the label (plugging in now and then).
  const fly = still ? 1 : ease((age - 1500) / (ARRIVE[e.kind] + 3000));
  const fromX = side > 0 ? -0.05 : 1.05;
  const hx = fromX + (lx - fromX) * fly;
  const hy = ly - 0.055 + (1 - fly) * 0.12; // hovers just above the label
  let mood: Mood = fly < 1 ? 'fly' : Math.floor(age / 8000) % 3 === 2 ? 'plug' : 'rest';
  if (e.clearedAt !== undefined && now >= e.clearedAt) mood = 'celebrate';
  const helperA = still ? 1 : Math.min(ease((age - 1500) / 2000), out);
  return {
    ev: [KIND_NUM[e.kind], px, py, s], ev2: [dx, dy, arrive, 0], ev3,
    label: { x: lx, y: ly, a: labelA },
    helper: { x: hx, y: hy, a: helperA, mood, dir: -side, fly, fromX },
    focus: { x: e.x, y: e.y },
  };
}
