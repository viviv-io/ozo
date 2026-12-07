// The logo's powers: what a hand on the ozo mark does to the music and the page. Pure mappings (gestures and keys to
// powers, the reel's speed from the levels, the overload charge) are exported for the tests; Powers is the small
// controller LiveMark drives. Every power acts through the playing engine's deck (modules/bus/playable), lands on
// the beat grid when the engine has one, and ends back where it started. With nothing playing, nothing sounds:
// the mark still reacts visually.
import type { LevelFrame } from '../../modules/bus/level';
import { nowPlayable, type Grid, type PlayableEngine } from '../../modules/bus/playable';

export type PowerId = 'scratch' | 'rewind' | 'warp' | 'freeze' | 'spark' | 'charge' | 'sweep' | 'summon' | 'overload';

export interface Power { id: PowerId; name: string; how: string; keys: string; does: string; secret?: boolean }

/** The legend (tooltip, palette and the tests). Order: what most people find first. */
export const POWERS: readonly Power[] = [
  { id: 'spark', name: 'Spark', how: 'Click', keys: 'Enter', does: 'a stutter and a filter dip on the next sixteenth; Holo flashes' },
  { id: 'scratch', name: 'Scratch', how: 'Drag a reel', keys: '← →', does: 'bend the tape like a record under your hand; springs back' },
  { id: 'rewind', name: 'Rewind', how: 'Fling a reel backwards', keys: 'R', does: 'a spin-back, then in again on the beat' },
  { id: 'warp', name: 'Warp', how: 'Fling a reel forwards', keys: 'W', does: 'the tape sags and rushes over two beats' },
  { id: 'freeze', name: 'Freeze time', how: 'Hold a reel still', keys: 'F (hold)', does: 'tape stop, Holo holds its breath; let go to spin up' },
  { id: 'charge', name: 'Charge', how: 'Hold the tape', keys: 'Space (hold)', does: 'a riser builds; let go and it drops on the beat' },
  { id: 'sweep', name: 'Sweep', how: 'Scroll on it', keys: '↑ ↓', does: 'filter sweep, back to open when you stop' },
  { id: 'summon', name: 'Summon', how: 'Shift-click', keys: 'S', does: 'Generate visits another mood for eight bars' },
  { id: 'overload', name: 'Overload', how: '???', keys: '', does: 'it has a temper', secret: true },
];

// ---------- the reels ----------

/** Reel turns per second at rest-playing speed: one turn a bar, or 0.55 without a tempo. Pure. */
export function cruise(tempo: number | null): number { return tempo && tempo > 0 ? tempo / 240 : 0.55; }

/** Target reel speed (turns per second) from the levels: tied to tempo, scaled by level, zero in silence. Pure. */
export function reelTarget(f: Pick<LevelFrame, 'playing' | 'rms' | 'tempo'>): number {
  if (!f.playing) return 0;
  return cruise(f.tempo) * (0.45 + 0.55 * Math.min(1, f.rms * 1.6));
}

/** Ease the reel toward its target: speeds up in about 0.4 s, coasts to a stop in about 1.6 s. Pure. */
export function reelStep(speed: number, target: number, dt: number): number {
  const tau = target > speed ? 0.4 : 1.6;
  const v = speed + (target - speed) * (1 - Math.exp(-dt / tau));
  return Math.abs(v) < 5e-3 && target === 0 ? 0 : v;
}

// ---------- gestures ----------

/** A reel's angular velocity (radians a second, screen clockwise positive) as tape speed. The reels turn
 *  anticlockwise when playing, so anticlockwise at cruise speed is 1, held still is 0, clockwise is backwards. Pure. */
export function dragRate(omega: number, tempo: number | null): number {
  const w0 = 2 * Math.PI * cruise(tempo) * 2.2; // a comfortable hand speed counts as normal
  return Math.max(-3, Math.min(2.5, -omega / w0)) || 0;
}

/** What letting go of a reel does: a fast throw backwards rewinds, forwards warps, else it springs back. Pure. */
export function flingPower(rate: number): 'rewind' | 'warp' | null {
  if (rate <= -1.6) return 'rewind';
  if (rate >= 2.1) return 'warp';
  return null;
}

/** How long a still press must last to become a hold (Freeze on a reel, Charge on the tape). */
export const HOLD_MS = 380;
/** Movement (px) that turns a press into a drag. */
export const DRAG_PX = 4;

export type Target = 'reel' | 'tape';
/** A press that ended: what it was. Pure. */
export function pressPower(o: { target: Target; ms: number; moved: boolean; shift: boolean }): PowerId | null {
  if (o.moved) return o.target === 'reel' ? 'scratch' : null;
  if (o.ms >= HOLD_MS) return o.target === 'reel' ? 'freeze' : 'charge';
  return o.shift ? 'summon' : 'spark';
}

/** Keys while the mark has focus. Pure. 'down'/'up' say whether it is a press or a release (holds). */
export function keyPower(key: string, shift: boolean): { power: PowerId; hold?: boolean; dir?: number } | null {
  switch (key) {
    case 'Enter': return { power: shift ? 'summon' : 'spark' };
    case 'ArrowLeft': return { power: 'scratch', dir: -1 };
    case 'ArrowRight': return { power: 'scratch', dir: 1 };
    case 'ArrowUp': return { power: 'sweep', dir: 1 };
    case 'ArrowDown': return { power: 'sweep', dir: -1 };
    case ' ': case 'Spacebar': return { power: 'charge', hold: true };
    case 'f': case 'F': return { power: 'freeze', hold: true };
    case 'r': case 'R': return { power: 'rewind' };
    case 'w': case 'W': return { power: 'warp' };
    case 's': case 'S': return { power: 'summon' };
    default: return null;
  }
}

// ---------- overload ----------

export const OVERLOAD = {
  /** Charge each click adds. */
  perClick: 0.16,
  /** Charge lost a second. */
  leak: 0.32,
  /** How long the overload runs (ms). */
  runMs: 4200,
  /** Before it can happen again (ms). */
  cooldownMs: 25_000,
  /** Holo pulses during an overload never come faster than this (ms): under 3 flashes a second. */
  minFlashGapMs: 400,
};

/** The overload meter: leaks over time, fills with clicks; fires at 1 when not cooling down. Pure. */
export function chargeStep(c: number, dt: number, clicks: number, cooling: boolean): { charge: number; fire: boolean } {
  const next = Math.max(0, c - OVERLOAD.leak * dt) + clicks * OVERLOAD.perClick;
  if (next >= 1 && !cooling) return { charge: 0, fire: true };
  return { charge: Math.min(cooling ? 0.6 : 1, next), fire: false };
}

// ---------- the controller ----------

/** What the page (Holo) does along with the powers. The shell hands these in; elsewhere they do nothing. */
export interface PageHooks {
  spark?(): void;
  freeze?(on: boolean): void;
  overload?(on: boolean): void;
  charge?(amount: number): void;
}

/** Which deck action a press-and-hold or key-hold is running. */
type Holding = null | 'freeze' | 'charge' | 'scratch';

export class Powers {
  holding: Holding = null;
  sweepAmt = 0;
  private sweepTimer: ReturnType<typeof setTimeout> | undefined;
  overloadCharge = 0;
  private overloadUntil = 0;
  private coolUntil = 0;
  private pendingClicks = 0;
  private lastRate = 1;
  private freezeTimer: ReturnType<typeof setTimeout> | undefined;
  onUsed: (p: PowerId) => void = () => {};

  constructor(public hooks: PageHooks = {}, private engine: () => PlayableEngine | null = nowPlayable) {}

  /** The engine playing now and its deck, or null (then powers are visual only). */
  private live(): { e: PlayableEngine; deck: NonNullable<PlayableEngine['deck']> } | null {
    const e = this.engine();
    return e?.deck ? { e, deck: e.deck } : null;
  }
  private grid(e: PlayableEngine): Grid | null { try { return e.grid?.() ?? null; } catch { return null; } }
  private nextLine(e: PlayableEngine, beats: number, t: number): number { return this.grid(e)?.next(t, beats) ?? t; }
  get audible(): boolean { return !!this.live(); }
  get overloading(): boolean { return performance.now() < this.overloadUntil; }

  spark(): boolean {
    this.click();
    this.hooks.spark?.();
    const l = this.live();
    if (!l || !l.deck.free) return false;
    const g = this.grid(l.e);
    const t = l.deck.now + 0.035;
    const at = g ? g.next(t, 0.25) : t;
    l.deck.spark(at, g ? g.secPerBeat / 4 : 0.11, 3);
    this.onUsed('spark');
    return true;
  }

  scratch(rate: number, dt = 1 / 60): boolean {
    const l = this.live();
    if (!l) return false;
    if (this.holding !== 'scratch') { if (!l.deck.free) return false; this.holding = 'scratch'; this.onUsed('scratch'); }
    this.lastRate = rate;
    l.deck.scratch(rate, dt);
    return true;
  }
  /** Let go of a reel: a fling rewinds or warps, else the tape springs back. */
  scratchEnd(): PowerId | null {
    if (this.holding !== 'scratch') return null;
    this.holding = null;
    const l = this.live();
    const f = flingPower(this.lastRate);
    this.lastRate = 1;
    if (!l) return null;
    if (f === 'rewind') { l.deck.state = 'busy'; l.deck.busyUntil = 0; this.rewind(true); return 'rewind'; }
    if (f === 'warp') { l.deck.scratchEnd(); setTimeout(() => this.warp(), 120); return 'warp'; }
    l.deck.scratchEnd();
    return null;
  }

  rewind(force = false): boolean {
    const l = this.live();
    if (!l || (!force && !l.deck.free)) return false;
    const t = l.deck.now;
    l.deck.spinBack(this.nextLine(l.e, 1, t + 0.75), 0.6);
    this.onUsed('rewind');
    return true;
  }

  warp(): boolean {
    const l = this.live();
    if (!l || !l.deck.free) return false;
    const g = this.grid(l.e);
    l.deck.warp(g ? g.secPerBeat * 2 : 1, 0.26);
    this.onUsed('warp');
    return true;
  }

  freeze(on: boolean): boolean {
    const l = this.live();
    if (on) {
      if (this.holding) return false;
      this.hooks.freeze?.(true);
      if (!l || !l.deck.free) { this.holding = 'freeze'; return false; }
      this.holding = 'freeze';
      l.deck.tapeStop(0.9);
      this.onUsed('freeze');
      // never stuck: a freeze lets go on its own after 8 s
      clearTimeout(this.freezeTimer);
      this.freezeTimer = setTimeout(() => { if (this.holding === 'freeze') this.freeze(false); }, 8000);
      return true;
    }
    if (this.holding !== 'freeze') return false;
    clearTimeout(this.freezeTimer);
    this.holding = null;
    this.hooks.freeze?.(false);
    if (l && l.deck.state === 'stopped') l.deck.spinUp(0.35);
    return true;
  }

  charge(on: boolean): boolean {
    const l = this.live();
    if (on) {
      if (this.holding) return false;
      this.holding = 'charge';
      if (!l || !l.deck.free) return false;
      l.deck.charge(4);
      this.onUsed('charge');
      return true;
    }
    if (this.holding !== 'charge') return false;
    this.holding = null;
    this.hooks.charge?.(0);
    if (!l || l.deck.charged() <= 0) return false;
    const t = l.deck.now + 0.08;
    l.deck.drop(this.nextLine(l.e, 1, t));
    this.hooks.spark?.();
    return true;
  }
  /** How far a charge has built, 0..1 (for the glow). */
  chargeLevel(): number { const l = this.live(); return this.holding === 'charge' && l ? Math.min(1, l.deck.charged() / 4) : 0; }

  /** Scroll or arrow keys: nudge the sweep; it drifts back to open after the wheel stops. */
  sweep(delta: number): boolean {
    const l = this.live();
    this.sweepAmt = Math.max(-1, Math.min(1, this.sweepAmt + delta));
    clearTimeout(this.sweepTimer);
    this.sweepTimer = setTimeout(() => { this.sweepAmt = 0; this.live()?.deck.sweep(0, 0.6); }, 700);
    if (!l) return false;
    l.deck.sweep(this.sweepAmt);
    this.onUsed('sweep');
    return true;
  }

  summon(): string | null {
    const e = this.engine();
    const said = e?.summon?.() ?? null;
    if (said) { this.onUsed('summon'); this.hooks.spark?.(); }
    return said;
  }

  // ----- overload: rapid clicks fill a meter; full, the page goes wild for a few seconds, then exactly back -----
  private click() { this.pendingClicks++; }
  /** Once a frame: the overload meter. Returns true on the frame it fires. */
  tick(dt: number, now = performance.now()): boolean {
    const clicks = this.pendingClicks; this.pendingClicks = 0;
    if (this.overloadUntil && now >= this.overloadUntil) { this.overloadUntil = 0; this.hooks.overload?.(false); this.engine()?.overload?.(false); }
    const r = chargeStep(this.overloadCharge, dt, clicks, now < this.coolUntil || this.overloading);
    this.overloadCharge = r.charge;
    if (this.holding === 'charge') this.hooks.charge?.(this.chargeLevel());
    if (!r.fire) return false;
    this.overloadUntil = now + OVERLOAD.runMs;
    this.coolUntil = now + OVERLOAD.cooldownMs;
    this.hooks.overload?.(true);
    this.engine()?.overload?.(true);
    const l = this.live();
    if (l?.deck.free) l.deck.warp(OVERLOAD.runMs / 1000 / 2, 0.18);
    this.onUsed('overload');
    return true;
  }

  /** Let go of everything (focus lost, pointer cancelled, unmount). */
  releaseAll(): void {
    if (this.holding === 'scratch') this.scratchEnd();
    if (this.holding === 'freeze') this.freeze(false);
    if (this.holding === 'charge') this.charge(false);
    this.holding = null;
  }
  dispose(): void {
    this.releaseAll();
    clearTimeout(this.sweepTimer); clearTimeout(this.freezeTimer);
    if (this.overloadUntil) { this.overloadUntil = 0; this.hooks.overload?.(false); this.engine()?.overload?.(false); }
  }
}
