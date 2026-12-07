// dusud's grain engine (code name granular): plain TypeScript with no audio nodes, so the tests run exactly what the
// worklet runs (processor.ts is a thin shell around GranularCore and LiveFeed).
//
// A grain reads a source with 4-point cubic (Hermite) interpolation from mip levels, the way lupul does (sampler
// dsp.ts buildMips): pitched up, it blends the two levels around log2(rate), so each level is stepped at most two
// frames per output frame and nothing aliases, up to +48 st in all (key, pitch and per-grain random together).
//
// Sources live in a map shared by every voice in the audio thread: a decoded Pool sound (sent once, as mono mip
// levels), or a live ring (LiveFeed): the last few seconds of the live input or of another engine, written by the
// feed node and read by the voices behind its head. The ring is memory only: it is overwritten as it goes, zeroed
// when the input stops, and never sent, saved or kept.
//
// Click-free: every window starts and ends at exactly 0; a grain stolen for the CPU cap fades out over STEAL_FRAMES.
// After the grains: a DC blocker per channel, a peak ceiling at -1 dBFS, and a soft clip that never reaches 1.
import { lowpassTaps } from '../sampler/dsp';
import { Ceiling, DcBlock, Rng, onePole } from '../engine/svf';

export const WINDOWS = ['Hann', 'Gauss', 'Tukey', 'Triangle', 'Percussive', 'Reverse perc'] as const;
export const RAND_MODES = ['Free', 'Octaves', 'Octaves up', 'Fifths up'] as const;
/** Mip levels per source: level L is the sound low-passed and halved L times. */
export const LEVELS = 5;
/** Highest playback rate a grain may reach (level-0 frames per output frame): four octaves up. */
export const MAX_RATE = 16;
/** Grains in all voices together (the CPU cap); a voice also has its own cap, the Max grains param. */
export const GLOBAL_GRAINS = 160;
/** A stolen grain fades out over this many frames (about 2 ms at 48 kHz) instead of stopping dead. */
export const STEAL_FRAMES = 96;
/** The soft ceiling: the output never reaches 1 (a soft clip above KNEE, after a -1 dBFS peak ceiling). */
export const KNEE = 0.9;

const WIN_N = 1024;

/**
 * n + 1 points of a grain window over t = i / n. Every shape is exactly 0 at both ends and peaks at 1.
 * (qwen3:8b was asked for a draft; the call timed out on a loaded machine, so this is hand-written: see README.)
 */
export function windowTable(shape: number, n = WIN_N): Float32Array {
  const w = new Float32Array(n + 1);
  const perc = (t: number) => (t < 0.04 ? 0.5 - 0.5 * Math.cos((Math.PI * t) / 0.04) : Math.exp((-5 * (t - 0.04)) / 0.96));
  const pEnd = perc(1);
  const g = (t: number) => Math.exp(-0.5 * ((t - 0.5) / 0.15) ** 2);
  const gEnd = g(0);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    let v: number;
    switch (shape) {
      case 1: v = (g(t) - gEnd) / (1 - gEnd); break;
      case 2: v = t < 0.25 ? 0.5 - 0.5 * Math.cos((Math.PI * t) / 0.25) : t > 0.75 ? 0.5 - 0.5 * Math.cos((Math.PI * (1 - t)) / 0.25) : 1; break;
      case 3: v = 1 - Math.abs(2 * t - 1); break;
      case 4: v = (perc(t) - pEnd) / (1 - pEnd); break;
      case 5: v = (perc(1 - t) - pEnd) / (1 - pEnd); break;
      default: v = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
    }
    w[i] = Math.max(0, v);
  }
  w[0] = 0; w[n] = 0;
  return w;
}

const TABLES = WINDOWS.map((_, i) => windowTable(i));
/** Mean square of each window, so a grain's loudness doesn't depend on its shape. */
const WIN_POWER = TABLES.map((t) => { let s = 0; for (const v of t) s += v * v; return s / t.length; });

// ---- sources -----------------------------------------------------------------------------------------------------

export interface GrainSource {
  id: string;
  /** The source's own sample rate. */
  rate: number;
  /** Level L holds the sound at rate / 2^L (mono). For a ring, each level's length is a power of two. */
  levels: Float32Array[];
  /** Level-0 frames. */
  length: number;
  /** A live ring: positions are absolute frame counts, read only behind `head`. */
  ring: boolean;
  /** Ring only: frames written so far, less the lag of the slowest level (safe to read below this). */
  head: number;
  /** Ring only: writing stopped (freeze), the ring holds still. */
  frozen: boolean;
}

const SOURCES = new Map<string, GrainSource>();

/** Keeps a decoded sound (mono mip levels from sampler/dsp.ts buildMips) for every voice. */
export function storeSource(id: string, rate: number, levels: Float32Array[]): GrainSource {
  const s: GrainSource = { id, rate, levels, length: levels[0]!.length, ring: false, head: 0, frozen: false };
  SOURCES.set(id, s);
  return s;
}
export const getSource = (id: string | null): GrainSource | undefined => (id ? SOURCES.get(id) : undefined);
export const dropSource = (id: string): void => { SOURCES.delete(id); };

const LIVE_TAPS = lowpassTaps(0.225, 31);
const LIVE_M = (LIVE_TAPS.length - 1) >> 1;
/** Frames behind the write head a grain may read: the slowest level's filter lag, a block, and Hermite's reach. */
export const LIVE_LAG = 512;

/**
 * The live ring: the last 2^18 frames (about 5.5 s at 48 kHz) of an input, with its mip levels built as it is
 * written (each level a causal half-band step behind the one below). Memory only, never saved or sent.
 */
export class LiveFeed {
  readonly source: GrainSource;
  private counts: number[];
  private readonly masks: number[];
  constructor(sr: number, id = 'live', bits = 18) {
    const levels = Array.from({ length: LEVELS - 1 }, (_, l) => new Float32Array(1 << (bits - l)));
    this.masks = levels.map((x) => x.length - 1);
    this.counts = levels.map(() => 0);
    this.source = { id, rate: sr, levels, length: levels[0]!.length, ring: true, head: 0, frozen: false };
    SOURCES.set(id, this.source);
  }

  get frozen(): boolean { return this.source.frozen; }
  set frozen(on: boolean) { this.source.frozen = on; }

  /** Appends a block (mono). Does nothing while frozen. */
  write(x: Float32Array): void {
    if (this.source.frozen) return;
    for (let i = 0; i < x.length; i++) this.push(0, Number.isFinite(x[i]!) ? x[i]! : 0);
    this.source.head = Math.max(0, this.counts[0]! - LIVE_LAG);
  }

  private push(l: number, v: number): void {
    const lv = this.source.levels[l]!, j = this.counts[l]!;
    lv[j & this.masks[l]!] = v;
    this.counts[l] = j + 1;
    if (l + 1 >= this.source.levels.length) return;
    // Level l + 1 sample k is centred on level-l index 2k: computable once index 2k + M is in.
    const c = j - LIVE_M;
    if (c < 0 || (c & 1)) return;
    let acc = 0;
    for (let t = 0; t < LIVE_TAPS.length; t++) {
      const i = c + t - LIVE_M;
      if (i >= 0) acc += lv[i & this.masks[l]!]! * LIVE_TAPS[t]!;
    }
    this.push(l + 1, acc);
  }

  /** Silence the ring (the input stopped): nothing of it stays in memory. */
  clear(): void {
    for (const lv of this.source.levels) lv.fill(0);
  }

  dispose(): void { this.clear(); SOURCES.delete(this.source.id); }
}

// ---- reading -----------------------------------------------------------------------------------------------------

/** Hermite read of level `d` at index i + f, wrapping around `n` (a file loops; a ring is a power of two). */
function hermiteWrap(d: Float32Array, i: number, f: number, n: number): number {
  i %= n; if (i < 0) i += n;
  const im = i === 0 ? n - 1 : i - 1, i1 = i + 1 >= n ? i + 1 - n : i + 1, i2 = i + 2 >= n ? i + 2 - n : i + 2;
  const xm1 = d[im]!, x0 = d[i]!, x1 = d[i1]!, x2 = d[i2]!;
  const c = (x1 - xm1) * 0.5, v = x0 - x1, w = c + v, a = w + v + (x2 - x0) * 0.5, b = w + a;
  return (((a * f) - b) * f + c) * f + x0;
}

function readLevel(s: GrainSource, l: number, p: number): number {
  const d = s.levels[l]!;
  const q = p / (1 << l);
  const i = Math.floor(q);
  return hermiteWrap(d, i, q - i, d.length);
}

/** Level-0 frames per output frame for a grain: the source's rate over the output's, times the pitch shift. */
export function grainRate(srcRate: number, outRate: number, semis: number): number {
  return Math.min(MAX_RATE, (srcRate / outRate) * 2 ** (semis / 12));
}

/** A per-grain random pitch offset in semitones, by mode (Free, Octaves, Octaves up, Fifths up) within ±range. */
export function randomSemis(mode: number, range: number, u: number): number {
  if (range <= 0) return 0;
  if (mode === 0) return (2 * u - 1) * range;
  if (mode === 1) { const o = Math.floor(range / 12); return o ? 12 * (Math.floor(u * (2 * o + 1)) - o) : 0; }
  const steps = mode === 2 ? [0, 12, 24, 36, 48] : [0, 7, 12, 19, 24, 31, 36];
  const ok = steps.filter((x) => x <= range + 1e-9);
  return ok[Math.min(ok.length - 1, Math.floor(u * ok.length))]!;
}

// ---- the shared CPU budget ---------------------------------------------------------------------------------------

/** Grains sounding in every voice of this audio thread. */
export const BUDGET = { active: 0, max: GLOBAL_GRAINS };

interface Grain {
  on: boolean;
  /** Frames into the block before it starts (spawned mid-block). */
  wait: number;
  src: GrainSource;
  pos: number;
  step: number;
  la: number;
  lb: number;
  t: number;
  ph: number;
  dph: number;
  table: Float32Array;
  gl: number;
  gr: number;
  /** Frames left of a steal fade, or -1. */
  steal: number;
  born: number;
  /** For the scope: where it started (0..1 of the source) and its pitch. */
  at: number;
  semis: number;
}

const newGrain = (): Grain => ({ on: false, wait: 0, src: null as unknown as GrainSource, pos: 0, step: 1, la: 0, lb: 0, t: 0, ph: 0, dph: 0, table: TABLES[0]!, gl: 0, gr: 0, steal: -1, born: 0, at: 0, semis: 0 });

export interface VoiceSetup {
  /** The key, and the root it plays at when key tracking is on. */
  note?: number;
  root?: number;
  seed?: number;
}

/**
 * One voice's cloud: spawns grains at the density (with timing jitter), from the play head (position, scan, freeze)
 * plus spray, each with its size, pitch (key, pitch, fine and per-grain random), window, direction and pan.
 */
export class GranularCore {
  readonly sr: number;
  private p: Record<string, number>;
  private source: string | null = null;
  private grains: Grain[];
  private rng: Rng;
  private note: number;
  private root: number;
  /** Play head, 0..1 of a file (or of the ring's reach). */
  private head = 0;
  private lastPos = -1;
  private until = 0;
  private born = 0;
  private norm = 1;
  private normA: number;
  private dcL: DcBlock;
  private dcR: DcBlock;
  private ceil: Ceiling;
  /** Grains stolen for the cap so far (tests). */
  stolen = 0;
  /** Peak of the last block (meters). */
  peak = 0;

  constructor(sr: number, values: Record<string, number>, setup: VoiceSetup = {}) {
    this.sr = sr;
    this.p = { ...values };
    this.note = setup.note ?? 60;
    this.root = setup.root ?? 60;
    this.rng = new Rng(setup.seed ?? 1);
    this.grains = Array.from({ length: 64 + 16 }, newGrain);
    this.normA = onePole(0.03, sr);
    this.dcL = new DcBlock(sr); this.dcR = new DcBlock(sr);
    this.ceil = new Ceiling(sr);
    this.norm = this.target();
  }

  set(id: string, v: number): void { this.p[id] = v; }
  setSource(id: string | null): void { this.source = id; }
  setNote(note: number, root: number): void { this.note = note; this.root = root; }
  get active(): number { let n = 0; for (const g of this.grains) if (g.on) n++; return n; }

  /** Level normalisation for the expected overlap (density x size): grains sum by power, so 1 / sqrt(overlap). */
  private target(): number {
    const overlap = this.p.density! * (this.p.size! / 1000);
    return 1 / Math.sqrt(Math.max(1, overlap));
  }

  /** Where grains start now, in level-0 frames (absolute for a ring). */
  private start(s: GrainSource, span: number, back: boolean, sizeFrames: number): number {
    const sprayF = (this.p.spray! / 1000) * s.rate * this.rng.next();
    if (!s.ring) {
      const c = this.head * s.length + sprayF;
      // Keep the whole grain inside the file when it fits (a file still wraps, but not mid-grain if avoidable).
      if (span >= s.length - 4) return ((c % s.length) + s.length) % s.length;
      const lo = back ? span + 2 : 2, hi = back ? s.length - 3 : s.length - span - 3;
      const x = ((c % s.length) + s.length) % s.length;
      return Math.min(hi, Math.max(lo, x));
    }
    // A ring: read behind the head. Forward grains faster than real time need room to not catch the writer; every
    // grain stays inside the ring for its whole life (the writer moves on as it plays, unless frozen).
    const live = !s.frozen;
    // Position spans what the ring holds: its whole reach once full, less while it is still filling.
    const reach = Math.max(0, Math.min(s.length - LIVE_LAG * 2 - (live ? 2 * sizeFrames : 0), s.head - span - 4));
    const speed = span / Math.max(1, sizeFrames);
    const ahead = !back && live ? sizeFrames * Math.max(0, speed - 1) : 0;
    const hi = s.head - ahead;
    const lo = s.head - reach + (back ? span : 0);
    const c = s.head - this.head * reach + sprayF;
    return lo > hi ? hi : Math.min(hi, Math.max(lo, c));
  }

  private spawn(wait: number, s: GrainSource): void {
    const p = this.p;
    // The cap: this voice's Max grains, and every voice's together. The oldest grain fades out to make room.
    let mine = 0, oldest: Grain | null = null, free: Grain | null = null;
    for (const g of this.grains) {
      if (!g.on) { free ??= g; continue; }
      if (g.steal >= 0) continue;
      mine++;
      if (!oldest || g.born < oldest.born) oldest = g;
    }
    if (mine >= p['grains.max']! || BUDGET.active >= BUDGET.max) {
      if (oldest) { oldest.steal = STEAL_FRAMES; this.stolen++; }
      if (BUDGET.active >= BUDGET.max + 16) return;
    }
    if (!free) return;
    const g = free;
    const track = p['key.track'] ? this.note - this.root : 0;
    const rnd = randomSemis(p['pitch.randMode']!, p['pitch.rand']!, this.rng.unit());
    const semis = track + p['pitch.semis']! + p['pitch.fine']! / 100 + rnd;
    const rate = grainRate(s.rate, this.sr, semis);
    let sizeF = Math.max(16, Math.round((p.size! / 1000) * this.sr));
    if (s.ring) sizeF = Math.min(sizeF, Math.floor((s.length - 4 * LIVE_LAG) / (2 * Math.max(1, rate) + 2)));
    const back = this.rng.unit() < p.reverse!;
    const span = sizeF * rate;
    g.on = true; g.wait = wait; g.src = s; g.steal = -1; g.born = this.born++;
    g.pos = this.start(s, span, back, sizeF);
    g.step = back ? -rate : rate;
    const l2 = rate > 1 ? Math.log2(rate) : 0;
    g.la = Math.min(s.levels.length - 1, Math.floor(l2));
    g.lb = Math.min(s.levels.length - 1, g.la + 1);
    g.t = g.lb === g.la ? 0 : l2 - g.la;
    g.ph = 0; g.dph = 1 / sizeF;
    const shape = Math.round(p.window!);
    g.table = TABLES[shape] ?? TABLES[0]!;
    // Equal-power pan within ±spread; the window's own power evened out (a Tukey is louder than a Gauss).
    const pan = p.spread! * this.rng.next();
    const a = ((pan + 1) * Math.PI) / 4;
    const even = Math.sqrt(WIN_POWER[0]! / WIN_POWER[shape]!);
    g.gl = Math.cos(a) * Math.SQRT2 * even; g.gr = Math.sin(a) * Math.SQRT2 * even;
    g.at = s.ring ? 1 - (s.head - g.pos) / s.length : g.pos / s.length;
    g.semis = semis;
    BUDGET.active++;
  }

  private end(g: Grain): void { g.on = false; BUDGET.active = Math.max(0, BUDGET.active - 1); }

  /** Renders one block into L and R. */
  process(L: Float32Array, R: Float32Array): void {
    const n = L.length, p = this.p;
    L.fill(0); R.fill(0);
    const s = getSource(this.source);
    // The play head: a moved Position jumps it there; Scan moves it (in source seconds per second) unless frozen.
    if (p.pos !== this.lastPos) { this.head = p.pos!; this.lastPos = p.pos!; }
    if (s && !p.freeze) {
      const reach = s.ring ? Math.max(1, s.length - LIVE_LAG * 2) : s.length;
      // A live ring that isn't frozen is read at a fixed distance behind now: Scan only moves a frozen ring.
      if (!s.ring || s.frozen) { this.head += (p.scan! * n * (s.rate / this.sr)) / reach; this.head -= Math.floor(this.head); }
    }
    if (s) {
      const interval = this.sr / Math.max(0.1, p.density!);
      let k = this.until;
      while (k < n) {
        this.spawn(Math.max(0, Math.floor(k)), s);
        const j = p.jitter!;
        // Timing jitter: from even spacing (synchronous) toward exponential gaps (asynchronous), same mean.
        const gap = interval * ((1 - j) + j * -Math.log(Math.max(1e-6, this.rng.unit())));
        k += Math.max(1, gap);
      }
      this.until = k - n;
    }
    for (const g of this.grains) {
      if (!g.on) continue;
      const src = g.src, la = g.la, lb = g.lb, t = g.t, table = g.table;
      let pos = g.pos, ph = g.ph;
      for (let i = g.wait; i < n; i++) {
        const x = ph * WIN_N, xi = x | 0;
        let w = table[xi]! + (table[xi + 1]! - table[xi]!) * (x - xi);
        if (g.steal >= 0) {
          w *= g.steal / STEAL_FRAMES;
          if (--g.steal < 0) { ph = 1; break; }
        }
        let v = readLevel(src, la, pos);
        if (t !== 0) v += (readLevel(src, lb, pos) - v) * t;
        v *= w;
        L[i]! += v * g.gl; R[i]! += v * g.gr;
        pos += g.step; ph += g.dph;
        if (ph >= 1) break;
      }
      g.wait = 0; g.pos = pos; g.ph = ph;
      if (ph >= 1) this.end(g);
    }
    // Level, DC, ceiling. The normaliser follows density and size smoothly (about 30 ms).
    const tgt = this.target(), a = this.normA;
    let pk = 0;
    for (let i = 0; i < n; i++) {
      this.norm += (tgt - this.norm) * a;
      let l = this.dcL.tick(L[i]! * this.norm), r = this.dcR.tick(R[i]! * this.norm);
      const cg = this.ceil.gain(l, r);
      l = soft(l * cg); r = soft(r * cg);
      L[i] = l; R[i] = r;
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > pk) pk = m;
    }
    this.peak = pk;
  }

  /** Active grains for the scope: [where 0..1, pitch in semitones, pan -1..1, level 0..1] each. */
  scope(max = 48): number[] {
    const out: number[] = [];
    for (const g of this.grains) {
      if (!g.on || out.length >= max * 4) continue;
      const x = g.ph * WIN_N, w = g.table[x | 0] ?? 0;
      out.push(g.at, g.semis, (g.gr - g.gl) / Math.SQRT2, w);
    }
    return out;
  }

  /** The voice is gone: give its grains back to the budget. */
  dispose(): void { for (const g of this.grains) if (g.on) this.end(g); }
}

/** The highest level out: under 1 even after rounding to 32-bit floats. */
export const TOP = 0.999;

/** Identity under KNEE, then a smooth bend (x / (1 + x)) toward TOP, which it never passes. */
export function soft(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const z = (a - KNEE) / (TOP - KNEE);
  const y = KNEE + (TOP - KNEE) * (z / (1 + z));
  return x < 0 ? -y : y;
}
