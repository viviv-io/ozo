// WE'RE DOIN IT LIVE — micro overlays while the stream is built (8 Dec 2026).
// Public actions only (look/EQ/FX/strip/Hear Here/Keys/station/genre/Dev Mark). Never names, keys, paths, mail, or chat PII.
// Variants: terminal phosphor, meme banner, soft bubbles, compact GMod-join ticks. Toggle rides layout.devMark.
import type { BelebState } from '../../../modules/eq/design';
import type { StreamSound } from '../../../modules/broadcast/sound';

export const DOIN_IT_LIVE = "WE'RE DOIN IT LIVE!!!";
export type LiveFunVariant = 'terminal' | 'meme' | 'bubbles' | 'gmod';
export const LIVE_FUN_VARIANTS: readonly LiveFunVariant[] = ['terminal', 'meme', 'bubbles', 'gmod'];

export type LiveFunKind = 'look' | 'eq' | 'fx' | 'strip' | 'hear' | 'keys' | 'station' | 'genre' | 'devMark';

export interface LiveFunEvent {
  id: number;
  kind: LiveFunKind;
  /** Short public label (never a path, name, or secret). */
  label: string;
  at: number;
  /** 0..1 life left while drawing. */
  life: number;
}

export interface LiveBubble {
  id: number;
  x: number; y: number;
  vx: number; vy: number;
  life: number;
  color: string;
  r: number;
}

export interface LiveFold {
  id: number;
  kind: LiveFunKind;
  label: string;
  /** 0..1 slide-in. */
  open: number;
  at: number;
  life: number;
}

export interface LiveTick {
  id: number;
  label: string;
  /** 0..1 progress bar. */
  progress: number;
  at: number;
  life: number;
}

export interface LiveFunView {
  variant: LiveFunVariant;
  headline: string;
  /** Sub line under the headline (rotating meme / status). */
  sub: string | null;
  events: readonly LiveFunEvent[];
  folds: readonly LiveFold[];
  bubbles: readonly LiveBubble[];
  ticks: readonly LiveTick[];
  /** Glyph flood request: emoji/glyph + seconds remaining (null: none). */
  flood: { glyph: string; until: number } | null;
}

const MEMES = [
  'no notes just vibes',
  'knobs go brr',
  'shader drop incoming',
  'mixing in public',
  'terminal says go',
  'eq goofin',
  'looks maxxing',
  'on air energy',
] as const;

const LOOK_GLYPHS = ['✦', '✧', '✶', '✺', '❋', '*', '+', '×'] as const;
const COLORS = ['#7cf3ff', '#a99bff', '#ff8fd6', '#ffd59a'] as const;

const EVENT_LIFE = 4.2;
const FOLD_LIFE = 3.4;
const TICK_LIFE = 2.8;
const BUBBLE_LIFE = 2.2;

let nextId = 1;
const id = () => nextId++;

/** Fingerprint EQ bands for change detection (public numbers only). */
export function eqSig(eq: BelebState | undefined | null): string {
  if (!eq?.bands?.length) return '';
  return eq.bands.map((b) => `${b.freq|0}:${(b.gain ?? 0).toFixed(2)}:${(b.q ?? 0).toFixed(2)}`).join('|');
}

/** Fingerprint strip levels / mute for change detection. */
export function stripSig(s: StreamSound | null): string {
  if (!s) return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(s.engines ?? {})) parts.push(`${k}:${v.on ? 1 : 0}:${(v.level ?? 1).toFixed(2)}`);
  parts.push(`murum:${s.murum.on ? 1 : 0}:${s.murum.level.toFixed(2)}`);
  return parts.join(',');
}

export class LiveFun {
  variant: LiveFunVariant = 'terminal';
  private events: LiveFunEvent[] = [];
  private folds: LiveFold[] = [];
  private bubbles: LiveBubble[] = [];
  private ticks: LiveTick[] = [];
  private flood: { glyph: string; until: number } | null = null;
  private memeAt = 0;
  private meme = 0;
  private lastEq = '';
  private lastStrip = '';
  private lastLook: string | null = null;
  private lastHear: boolean | null = null;
  private lastKeys: boolean | null = null;

  setVariant(v: LiveFunVariant) { if (LIVE_FUN_VARIANTS.includes(v)) this.variant = v; }

  /** Push a public action into the funnel. */
  push(kind: LiveFunKind, label: string, now = performance.now()) {
    const clean = label.replace(/[^\w\s#@\-./:!?'*+×✦✧✶✺❋]/g, '').trim().slice(0, 48) || kind;
    this.events.push({ id: id(), kind, label: clean, at: now, life: 1 });
    if (this.events.length > 24) this.events.splice(0, this.events.length - 24);
    this.folds.push({ id: id(), kind, label: clean, open: 0, at: now, life: 1 });
    if (this.folds.length > 6) this.folds.splice(0, this.folds.length - 6);
    if (this.variant === 'gmod' || this.variant === 'terminal') {
      this.ticks.push({ id: id(), label: clean, progress: 0, at: now, life: 1 });
      if (this.ticks.length > 5) this.ticks.splice(0, this.ticks.length - 5);
    }
    if (kind === 'eq' || this.variant === 'bubbles') this.spawnBubbles(4 + Math.floor(Math.random() * 5));
    if (kind === 'look') {
      const g = LOOK_GLYPHS[Math.floor(Math.random() * LOOK_GLYPHS.length)]!;
      this.flood = { glyph: g, until: now + 2200 };
      this.spawnBubbles(8);
    }
  }

  private spawnBubbles(n: number) {
    for (let i = 0; i < n && this.bubbles.length < 80; i++) {
      this.bubbles.push({
        id: id(),
        x: 200 + Math.random() * 1520,
        y: 900 + Math.random() * 120,
        vx: (Math.random() - 0.5) * 40,
        vy: -(60 + Math.random() * 90),
        life: 1,
        color: COLORS[i % COLORS.length]!,
        r: 6 + Math.random() * 14,
      });
    }
  }

  /** Diff stream sound; emit EQ / strip events (skips first sample). */
  noteSound(s: StreamSound | null, first: boolean, now = performance.now()) {
    if (!s) return;
    const eq = `${eqSig(s.eq.master)}::${Object.entries(s.eq.strips).map(([k, v]) => `${k}=${eqSig(v)}`).join(';')}`;
    const st = stripSig(s);
    if (first) { this.lastEq = eq; this.lastStrip = st; return; }
    if (eq !== this.lastEq) { this.lastEq = eq; this.push('eq', 'eq · bands moved', now); }
    if (st !== this.lastStrip) {
      this.lastStrip = st;
      this.push('strip', 'mixer · strip touch', now);
    }
  }

  noteLook(id: string | null, now = performance.now()) {
    if (!id || id === this.lastLook) return;
    const first = this.lastLook === null;
    this.lastLook = id;
    if (!first) this.push('look', `look · ${id.slice(0, 28)}`, now);
  }

  noteHear(on: boolean, now = performance.now()) {
    if (this.lastHear === on) return;
    const first = this.lastHear === null;
    this.lastHear = on;
    if (!first) this.push('hear', on ? 'hear here · on' : 'hear here · off', now);
  }

  noteKeys(on: boolean, now = performance.now()) {
    if (this.lastKeys === on) return;
    const first = this.lastKeys === null;
    this.lastKeys = on;
    if (!first) this.push('keys', on ? 'keys on stream · on' : 'keys on stream · off', now);
  }

  noteGenre(id: string, now = performance.now()) { this.push('genre', `genre · ${id.slice(0, 28)}`, now); }
  noteStation(id: string, now = performance.now()) { this.push('station', `station · ${id.slice(0, 28)}`, now); }

  /** Advance lifetimes; call once per overlay frame (dt in seconds). */
  tick(dt: number, now = performance.now()) {
    if (now - this.memeAt > 5200) { this.memeAt = now; this.meme = (this.meme + 1) % MEMES.length; }
    for (const e of this.events) e.life -= dt / EVENT_LIFE;
    for (const f of this.folds) {
      f.life -= dt / FOLD_LIFE;
      f.open = Math.min(1, f.open + dt * 4);
    }
    for (const t of this.ticks) {
      t.life -= dt / TICK_LIFE;
      t.progress = Math.min(1, t.progress + dt * 1.4);
    }
    for (const b of this.bubbles) {
      b.life -= dt / BUBBLE_LIFE;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vy -= 20 * dt;
      b.vx *= 0.98;
    }
    this.events = this.events.filter((e) => e.life > 0);
    this.folds = this.folds.filter((f) => f.life > 0);
    this.ticks = this.ticks.filter((t) => t.life > 0);
    this.bubbles = this.bubbles.filter((b) => b.life > 0 && b.y > -40);
    if (this.flood && now >= this.flood.until) this.flood = null;
  }

  view(now = performance.now()): LiveFunView {
    return {
      variant: this.variant,
      headline: DOIN_IT_LIVE,
      sub: MEMES[this.meme] ?? null,
      events: this.events,
      folds: this.folds,
      bubbles: this.bubbles,
      ticks: this.ticks,
      flood: this.flood && now < this.flood.until ? this.flood : null,
    };
  }
}
