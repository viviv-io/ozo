// folof's drift: the looks evolve on their own. Pick a set of presets, each with a weight; the drift holds one for a
// while (hold, give or take `vary`), then melds into another, chosen by weight and never the same one twice in a row.
// Inside a look, `wander` slowly moves the shader's own params (density, height, hue, grid spread) so even a long
// hold never sits still. With `follow` on, a section change from the music (a `section` event on the folof bus, which
// the generator posts when it moves to a new part or genre) moves the drift on early, once `min` seconds have passed.
//
// Pure (no DOM, no WebGL): the page, the overlay and the tests share it. The host does the switching (a meld) and
// applies the wander through the runner's morph. Under Reduce Motion the host keeps the look and skips the wander.

export interface DriftLook { id: string; weight: number }
export interface DriftSettings {
  on: boolean;
  looks: DriftLook[];
  /** Seconds a look holds on average. */
  hold: number;
  /** 0..1: how much a hold varies (0.3 = 30% either way). */
  vary: number;
  /** Seconds a meld takes. */
  meld: number;
  /** 0..1: how far the params wander inside a look. */
  wander: number;
  /** Move on when the music changes section. */
  follow: boolean;
  /** The shortest hold, in seconds, even when the music moves on. */
  min: number;
}

/** Empty looks on purpose: the early voxel-only seed (shell/ecto/chrome overweight) made Change often /
 *  autopilot bounce on Chrome voxel garden. Autopilot fills equal-weight loved peers via rideStart. */
export const DEFAULT_DRIFT: DriftSettings = {
  on: false,
  looks: [],
  hold: 90, vary: 0.35, meld: 4, wander: 0.5, follow: true, min: 30,
};

/** Early enthusiasm seed: only the three voxel looks (any weights). Autopilot treats this as "no set". */
export function isVoxelDefaultSeed(looks: readonly { id: string }[]): boolean {
  if (!looks.length) return true;
  if (looks.length > 3) return false;
  const ids = new Set(['voxel-shell', 'voxel-ecto-bloom', 'voxel-chrome']);
  return looks.every((l) => ids.has(l.id));
}

/** Leftover Change often / equal-peer pool from when chrome was still loved: chrome plus current loved peers, all weight 1. */
export function isChromeLeftoverPeers(looks: readonly { id: string; weight: number }[], loved: readonly string[]): boolean {
  if (!looks.some((l) => l.id === 'voxel-chrome')) return false;
  const allow = new Set<string>([...loved, 'voxel-chrome']);
  return looks.every((l) => allow.has(l.id) && l.weight === 1);
}

/** True when autopilot should replace the running set with equal-weight loved peers. */
export function driftNeedsLovedPeers(looks: readonly { id: string; weight: number }[], loved: readonly string[] = []): boolean {
  return isVoxelDefaultSeed(looks) || isChromeLeftoverPeers(looks, loved);
}

/** A change to the settings, from a shell line or the panel. A weight of 0 takes a look out. */
export interface DriftPatch {
  on?: boolean;
  weights?: Record<string, number>;
  /** Replace the whole set with `weights` instead of merging. */
  replace?: boolean;
  hold?: number; vary?: number; meld?: number; wander?: number; follow?: boolean; min?: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function applyDrift(s: DriftSettings, p: DriftPatch): DriftSettings {
  let looks = p.replace ? [] : s.looks.map((l) => ({ ...l }));
  for (const [id, w] of Object.entries(p.weights ?? {})) {
    const weight = clamp(w, 0, 10);
    const at = looks.findIndex((l) => l.id === id);
    if (weight === 0) { if (at >= 0) looks.splice(at, 1); }
    else if (at >= 0) looks[at]!.weight = weight;
    else looks.push({ id, weight });
  }
  if (looks.length > 16) looks = looks.slice(0, 16);
  return {
    on: p.on ?? s.on, looks,
    hold: clamp(p.hold ?? s.hold, 5, 3600), vary: clamp(p.vary ?? s.vary, 0, 1), meld: clamp(p.meld ?? s.meld, 0, 30),
    wander: clamp(p.wander ?? s.wander, 0, 1), follow: p.follow ?? s.follow, min: clamp(p.min ?? s.min, 0, 3600),
  };
}

/** The next look by weight, never `current` while another has weight. Null when the set is empty. */
export function pickLook(looks: readonly DriftLook[], current: string | null, r: () => number): string | null {
  const pool = looks.filter((l) => l.weight > 0 && l.id !== current);
  const from = pool.length ? pool : looks.filter((l) => l.weight > 0);
  const total = from.reduce((a, l) => a + l.weight, 0);
  if (!total) return null;
  let x = r() * total;
  for (const l of from) { x -= l.weight; if (x <= 0) return l.id; }
  return from[from.length - 1]!.id;
}

/** Wander targets inside a look at time t: smooth, slow, seeded; amount 0 gives the look's own values. Ranges are
 *  the voxel field's (other shaders ignore what they don't have). */
export function wanderAt(t: number, amount: number, base: Record<string, number>): Record<string, number> {
  const w = (f: number, ph: number) => Math.sin(t * f + ph) * 0.6 + Math.sin(t * f * 2.3 + ph * 1.7) * 0.4;
  const out: Record<string, number> = {};
  const near = (k: string, span: number, f: number, ph: number, lo: number, hi: number) => {
    if (base[k] === undefined) return;
    out[k] = clamp(base[k]! + w(f, ph) * span * amount, lo, hi);
  };
  near('density', 0.22, 0.021, 1.1, 0.08, 0.9);
  near('height', 2.2, 0.017, 2.3, 1, 8);
  near('spread', 0.35, 0.029, 0.4, 0, 1);
  near('hue', 0.18, 0.011, 3.7, 0, 1);
  near('vine', 0.3, 0.023, 5.2, 0, 1);
  return out;
}

/** A seeded generator (mulberry32), so a drift is the same for a seed (offline renders). */
function rng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The drift over time. Call `step(now, current)` a few times a second; it returns a preset id when it is time to move. */
export class Drift {
  private r: () => number;
  private since = -Infinity;
  private holdFor = 0;
  private sectionAt = -Infinity;
  constructor(public settings: DriftSettings = DEFAULT_DRIFT, seed = 7) { this.r = rng(seed); }

  update(p: DriftPatch): void { this.settings = applyDrift(this.settings, p); if (p.hold !== undefined || p.vary !== undefined) this.holdFor = 0; }

  /** The music moved to a new section (or genre). */
  section(now: number): void { this.sectionAt = now; }

  /** Seconds until the next move, or null when off. */
  left(now: number): number | null {
    if (!this.settings.on || !this.holdFor) return null;
    return Math.max(0, this.since + this.holdFor - now);
  }

  step(now: number, current: string | null): string | null {
    const s = this.settings;
    if (!s.on) { this.since = -Infinity; return null; }
    if (this.since === -Infinity) { this.restart(now); return null; }
    const held = now - this.since;
    const musicMoved = s.follow && this.sectionAt > this.since && held >= s.min;
    if (held < this.holdFor && !musicMoved) return null;
    this.restart(now);
    return pickLook(s.looks, current, this.r);
  }

  private restart(now: number) {
    const s = this.settings;
    this.since = now;
    this.holdFor = Math.max(s.min, s.hold * (1 + (this.r() * 2 - 1) * s.vary));
  }
}

/** `drift ...` in the shell: on, off, a set of look=weight pairs, add or drop one, or a setting. */
export function parseDrift(rest: readonly string[]): { patch: DriftPatch; out: string } | { error: string } {
  const [a = '', b, ...more] = rest;
  const n = (v: string | undefined) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  if (a === 'on' || a === 'off') return { patch: { on: a === 'on' }, out: `drift ${a}` };
  if (a === 'add') return b ? { patch: { weights: { [b]: n(more[0]) ?? 1 } }, out: `drift + ${b}` } : { error: 'drift add <preset> [weight]' };
  if (a === 'drop') return b ? { patch: { weights: { [b]: 0 } }, out: `drift - ${b}` } : { error: 'drift drop <preset>' };
  if (a === 'follow') return b === 'on' || b === 'off' ? { patch: { follow: b === 'on' }, out: `drift follows the music: ${b}` } : { error: 'drift follow on|off' };
  if (['hold', 'vary', 'meld', 'wander', 'min'].includes(a)) {
    const v = n(b); return v === null ? { error: `drift ${a} <number>` } : { patch: { [a]: v }, out: `drift ${a} ${v}` };
  }
  if (rest.length && rest.every((w) => /^[\w-]+=\d+(\.\d+)?$/.test(w))) {
    const weights = Object.fromEntries(rest.map((w) => { const [id, v] = w.split('='); return [id!, Number(v)]; }));
    return { patch: { weights, replace: true, on: true }, out: `drift through ${Object.keys(weights).join(', ')}` };
  }
  return { error: 'drift on|off · drift voxel-shell=3 prism-drift=1 · drift add|drop <preset> · drift hold|vary|meld|wander|min <n> · drift follow on|off' };
}

/** What a host gives the drift loop. */
export interface DriftHost {
  drift: Drift;
  /** The preset on screen now. */
  current(): string;
  /** Meld to a preset over `meld` seconds. */
  go(id: string, meld: number): void;
  /** The running graph's voxel-like field: its id and its preset's own params (the wander centres on them). */
  field(): { id: string; base: Record<string, number> } | null;
  /** The runner's morph and the player's time (so the wander lands on the runner's clock). */
  morph(snap: Record<string, number>, seconds: number): void;
  /** Reduce Motion: keep the look, no wander. */
  reduce(): boolean;
  /** Seconds, for holds (performance time is fine; the host's choice). */
  now(): number;
  /** Called after each step, for status lines. */
  onTick?: () => void;
}

/** Run the drift: a step twice a second, the wander every 2.5 s. Returns a stop function. */
export function runDrift(h: DriftHost, subscribe?: (onSection: () => void) => () => void): () => void {
  let lastWander = -Infinity;
  const off = subscribe?.(() => h.drift.section(h.now())) ?? (() => {});
  const tick = () => {
    const now = h.now();
    if (!h.reduce()) {
      const next = h.drift.step(now, h.current());
      if (next && next !== h.current()) h.go(next, h.drift.settings.meld);
      const s = h.drift.settings, f = h.field();
      if (s.on && s.wander > 0 && f && now - lastWander >= 2.5) {
        lastWander = now;
        const w = wanderAt(now, s.wander, f.base);
        const snap: Record<string, number> = {};
        for (const [k, v] of Object.entries(w)) snap[`${f.id}.${k}`] = v;
        if (Object.keys(snap).length) h.morph(snap, 2.5);
      }
    }
    h.onTick?.();
  };
  const timer = setInterval(tick, 500);
  return () => { clearInterval(timer); off(); };
}

/** The drift's URL options, as the overlay takes them: `drift=voxel-shell:3,prism-drift:1` (weights after the colon,
 *  1 when left out) plus hold, vary, meld, wander, min and follow=0|1. `known` filters the preset ids (the page passes
 *  folof's presets). Null without `drift`. Pure. */
export function driftFromQuery(q: URLSearchParams, known: (id: string) => boolean = () => true): DriftPatch | null {
  const list = q.get('drift');
  if (!list) return null;
  const weights: Record<string, number> = {};
  for (const part of list.split(',')) {
    const [id = '', w] = part.split(':');
    if (known(id)) weights[id] = Number.isFinite(Number(w)) && w ? Number(w) : 1;
  }
  const n = (k: string) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
  return { on: true, replace: true, weights, hold: n('hold'), vary: n('vary'), meld: n('meld'), wander: n('wander'), min: n('min'), follow: q.has('follow') ? q.get('follow') === '1' : undefined };
}

const DRIFT_LIST = /^[a-z0-9-]{1,48}(:\d{1,2}(\.\d+)?)?(,[a-z0-9-]{1,48}(:\d{1,2}(\.\d+)?)?){0,15}$/;
const DRIFT_OPT = /^(hold|vary|meld|wander|min|follow)=(\d{1,4}(\.\d+)?)$/;

/** A stream's drift written as one line in the overlay's terms: the list, then any options, space separated:
 *  `voxel-shell:3,voxel-ecto-bloom:2 hold=90 meld=4 wander=0.5`. Returns its URL params (drift=…&hold=…), or null
 *  when it isn't one. Shape only: the page drops ids that aren't presets. Pure. */
export function driftSpecParams(spec: string): Record<string, string> | null {
  const [list = '', ...opts] = spec.trim().split(/\s+/);
  if (!DRIFT_LIST.test(list)) return null;
  const out: Record<string, string> = { drift: list };
  for (const o of opts) { const m = DRIFT_OPT.exec(o); if (!m) return null; out[m[1]!] = m[2]!; }
  return out;
}

/** The other way: a page's query back to the one-line spec (null without `drift`, or when it isn't one). Pure. */
export function driftSpecFrom(q: URLSearchParams): string | null {
  const list = q.get('drift'); if (!list) return null;
  const spec = [list, ...(['hold', 'vary', 'meld', 'wander', 'min', 'follow'] as const).filter((k) => q.has(k)).map((k) => `${k}=${q.get(k)}`)].join(' ');
  return driftSpecParams(spec) ? spec : null;
}

/** The first look of a spec (a station shows it while the drift starts). */
export const driftFirst = (spec: string): string => spec.trim().split(/[\s,:]/)[0] ?? '';
