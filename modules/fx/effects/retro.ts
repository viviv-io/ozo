// RETRO (public name yesey, "yester-"): the old-time and lofi filters in one effect. Six characters behind one
// switch, each a profile of the same chain, scaled by one Amount knob (0 is clean, 1 is the full character):
//
//   wow and flutter (a modulated delay) -> drive (tanh, never louder) -> band limit (12 dB high-pass and low-pass
//   with a resonant bump) -> mono fold -> noise bed (hiss, AM static, crackle, rumble, mains hum)
//
// - Radio: the AM band (about 300 Hz to 3.2 kHz), a little tube drive, static that swells and fades, a faint hum.
// - Gramophone: a 78 rpm disc through a horn (band limited, a horn bump near 1.2 kHz), slow wow at 78/60 Hz, crackle
//   and pops, rumble.
// - Announcer: a newsreel announcer's mic, telephone-tight (about 400 Hz to 3.4 kHz) with a peaky presence and more drive.
// - Tape: a worn cassette deck: wow and flutter, saturation, hiss, the top rolled off as Amount rises.
// - Vinyl: the noise floor of a record (crackle, rumble, a breath of hiss) with only the very top trimmed.
// - Lofi: the one-knob macro. Amount walks through the others: vinyl (0 to a third), then tape (to two thirds), then
//   the gramophone and radio band (to the top), each blended into the next, so one knob goes from dusty to AM.
//
// The noise bed follows the music: an envelope follower (fast attack, 1.2 s release) opens it, so a stopped track
// goes quiet like a real chain behind a gate, and the tail rule holds. Every param is smoothed; mode changes
// glide the profile over 150 ms (no step). Seeded, so a render is repeatable.
//
// The profile maths (`retroProfile`, `lofiProfile`) and the DSP class are exported so any other engine (a sampler's
// built-in lofi chain, the retro pack's previews) uses this one chain rather than writing a second.
import { DcBlock, DelayLine, type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush, smoothers, snapAll } from '../core';

export const RETRO_MODES = ['Radio', 'Gramophone', 'Announcer', 'Tape', 'Vinyl', 'Lofi'] as const;
export type RetroMode = (typeof RETRO_MODES)[number];

/** One character at full Amount. Frequencies in Hz, levels 0..1. */
export interface RetroProfile {
  hp: number; lp: number; res: number;
  /** Horn or presence bump: centre Hz and gain (0 none, 1 about +9 dB). */
  bumpHz: number; bump: number;
  drive: number;
  wow: number; wowHz: number; flutter: number;
  hiss: number; stat: number; crackle: number; rumble: number; hum: number;
  /** 0 keeps the stereo, 1 is mono. */
  mono: number;
}

export const CLEAN: RetroProfile = { hp: 20, lp: 20000, res: 0.707, bumpHz: 1000, bump: 0, drive: 0, wow: 0, wowHz: 0.5, flutter: 0, hiss: 0, stat: 0, crackle: 0, rumble: 0, hum: 0, mono: 0 };

export const PROFILES: Readonly<Record<Exclude<RetroMode, 'Lofi'>, RetroProfile>> = {
  Radio: { hp: 300, lp: 3200, res: 1.1, bumpHz: 1800, bump: 0.35, drive: 0.45, wow: 0.05, wowHz: 0.2, flutter: 0, hiss: 0.25, stat: 0.7, crackle: 0.05, rumble: 0, hum: 0.25, mono: 1 },
  Gramophone: { hp: 220, lp: 4200, res: 0.9, bumpHz: 1200, bump: 0.6, drive: 0.3, wow: 0.6, wowHz: 78 / 60, flutter: 0.1, hiss: 0.3, stat: 0, crackle: 0.9, rumble: 0.5, hum: 0, mono: 1 },
  Announcer: { hp: 420, lp: 3400, res: 1.4, bumpHz: 2400, bump: 0.7, drive: 0.65, wow: 0, wowHz: 0.5, flutter: 0, hiss: 0.15, stat: 0, crackle: 0, rumble: 0, hum: 0.1, mono: 1 },
  Tape: { hp: 35, lp: 6500, res: 0.8, bumpHz: 90, bump: 0.25, drive: 0.5, wow: 0.45, wowHz: 0.55, flutter: 0.45, hiss: 0.45, stat: 0, crackle: 0, rumble: 0.1, hum: 0, mono: 0.25 },
  Vinyl: { hp: 25, lp: 13000, res: 0.707, bumpHz: 1000, bump: 0, drive: 0.1, wow: 0.15, wowHz: 33.3 / 60, flutter: 0, hiss: 0.12, stat: 0, crackle: 0.7, rumble: 0.35, hum: 0, mono: 0 },
};

const LOG_KEYS = new Set(['hp', 'lp', 'bumpHz', 'wowHz']);
/** Blend two profiles (frequencies on a log scale, the rest linearly). */
export function mixProfile(a: RetroProfile, b: RetroProfile, t: number): RetroProfile {
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };
  const o = { ...a };
  for (const k of Object.keys(a) as (keyof RetroProfile)[]) {
    o[k] = LOG_KEYS.has(k) ? Math.exp(Math.log(a[k]) + (Math.log(b[k]) - Math.log(a[k])) * t) : a[k] + (b[k] - a[k]) * t;
  }
  return o;
}

/** The radio and gramophone band at once (the top of the Lofi knob). */
const OLD = mixProfile(PROFILES.Gramophone, PROFILES.Radio, 0.5);

/** The Lofi macro: 0 clean, then vinyl, tape, and the old band at 1. */
export function lofiProfile(amount: number): RetroProfile {
  const a = Math.max(0, Math.min(1, amount));
  if (a < 1 / 3) return mixProfile(CLEAN, PROFILES.Vinyl, a * 3);
  if (a < 2 / 3) return mixProfile(PROFILES.Vinyl, { ...PROFILES.Tape, crackle: 0.5 }, (a - 1 / 3) * 3);
  return mixProfile({ ...PROFILES.Tape, crackle: 0.5 }, OLD, (a - 2 / 3) * 3);
}

/** Any mode at an Amount (0 clean .. 1 full character). */
export function retroProfile(mode: number, amount: number): RetroProfile {
  const m = RETRO_MODES[Math.max(0, Math.min(RETRO_MODES.length - 1, Math.round(mode)))]!;
  if (m === 'Lofi') return lofiProfile(amount);
  return mixProfile(CLEAN, PROFILES[m], Math.max(0, Math.min(1, amount)));
}

export const RETRO_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Character', group: 'Retro', min: 0, max: 5, step: 1, default: 5, options: RETRO_MODES },
  { id: 'amount', label: 'Amount', group: 'Retro', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'tone', label: 'Tone', group: 'Retro', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'noise', label: 'Noise', group: 'Wear', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'wobble', label: 'Wobble', group: 'Wear', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'drive', label: 'Drive', group: 'Wear', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'hum', label: 'Mains', group: 'Wear', min: 0, max: 1, step: 1, default: 0, options: ['50 Hz', '60 Hz'] },
  { id: 'seed', label: 'Seed', group: 'Wear', min: 1, max: 999, step: 1, default: 7 },
  { id: 'output', label: 'Output', group: 'Output', min: -18, max: 6, step: 0.1, default: 0, unit: 'dB' },
];

/** Zero-delay-feedback state-variable filter with low, band and high outputs. */
class Zdf {
  private ic1 = 0; private ic2 = 0; private g = 0; private k = 1.414;
  lpOut = 0; bpOut = 0; hpOut = 0;
  constructor(private readonly sr: number) {}
  set(hz: number, q: number): void { this.g = Math.tan(Math.PI * Math.min(Math.max(hz, 5), this.sr * 0.45) / this.sr); this.k = 1 / Math.max(0.3, q); }
  run(x: number): void {
    const g = this.g, k = this.k;
    const hp = (x - (g + k) * this.ic1 - this.ic2) / (1 + g * (g + k));
    const bp = g * hp + this.ic1; const lp = g * bp + this.ic2;
    this.ic1 = flush(g * hp + bp); this.ic2 = flush(g * bp + lp);
    this.hpOut = hp; this.bpOut = bp; this.lpOut = lp;
  }
  clear(): void { this.ic1 = 0; this.ic2 = 0; }
}

/** xorshift32 white noise in -1..1. */
class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed * 2654435761) >>> 0 || 1; }
  reseed(seed: number): void { this.s = (seed * 2654435761) >>> 0 || 1; }
  next(): number { let x = this.s; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s = x >>> 0; return (this.s / 4294967296) * 2 - 1; }
  unit(): number { return (this.next() + 1) * 0.5; }
}

const KEYS = Object.keys(CLEAN) as (keyof RetroProfile)[];
const BLOCK_UPDATE = 32;

export class RetroDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private mode = 5; private amount = 0.5; private tone = 0; private noiseK = 1; private wobK = 1; private driveK = 1;
  private humHz = 50;
  /** The live profile glides toward the target one (150 ms), so mode and amount changes never step. */
  private cur: RetroProfile = { ...CLEAN };
  private target: RetroProfile = { ...CLEAN };
  private readonly glide: number;
  private readonly delay: DelayLine[];
  private readonly hp: Zdf[]; private readonly lp: Zdf[]; private readonly bump: Zdf[];
  private readonly dc: DcBlock[];
  private readonly rng: Rng;
  private wowPh = 0; private flutPh = 0; private humPh = 0; private driftPh = 0;
  private env = 0; private readonly atk: number; private readonly rel: number;
  private crackEnv = 0; private crackSign = 1; private popEnv = 0;
  private hissLp = 0; private rumLp = 0; private rumLp2 = 0; private statLp = 0; private statSwell = 0; private statTarget = 0;
  private counter = 0;
  private drift = 1; private outDb = 0; private outGain = 1;
  private readonly baseDelay: number;

  constructor(private readonly sr: number, ms = 20) {
    this.s = smoothers(sr, RETRO_PARAMS, ms);
    this.glide = 1 - Math.exp(-5 / (0.15 * sr / BLOCK_UPDATE));
    const max = Math.ceil(sr * 0.03);
    this.delay = [new DelayLine(max), new DelayLine(max)];
    this.hp = [new Zdf(sr), new Zdf(sr)]; this.lp = [new Zdf(sr), new Zdf(sr)]; this.bump = [new Zdf(sr), new Zdf(sr)];
    this.dc = [new DcBlock(sr), new DcBlock(sr)];
    this.rng = new Rng(7);
    this.atk = 1 - Math.exp(-1 / (0.005 * sr));
    this.rel = 1 - Math.exp(-1 / (1.2 * sr));
    this.baseDelay = sr * 0.008;
    this.retarget(); this.cur = { ...this.target }; this.applyFilters();
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'mode') this.mode = Math.round(v);
    else if (id === 'amount') this.amount = v;
    else if (id === 'tone') this.tone = v;
    else if (id === 'noise') this.noiseK = v;
    else if (id === 'wobble') this.wobK = v;
    else if (id === 'drive') this.driveK = v;
    else if (id === 'hum') this.humHz = v >= 0.5 ? 60 : 50;
    else if (id === 'seed') this.rng.reseed(Math.round(v));
    if (id !== 'output' && id !== 'seed' && id !== 'hum') this.retarget();
  }

  private retarget(): void {
    const p = retroProfile(this.mode, this.amount);
    // Tone tilts the band: up opens the top (and the bottom a little), down closes it.
    const t = 2 ** (this.tone * 1.5);
    p.lp = Math.min(20000, p.lp * t); p.hp = Math.max(15, p.hp * (this.tone > 0 ? 1 / (1 + this.tone * 0.5) : 1 - this.tone * 0.5));
    p.hiss *= this.noiseK; p.stat *= this.noiseK; p.crackle *= this.noiseK; p.rumble *= this.noiseK; p.hum *= this.noiseK;
    p.wow *= this.wobK; p.flutter *= this.wobK;
    p.drive *= this.driveK;
    this.target = p;
  }

  private applyFilters(): void {
    const c = this.cur;
    for (let ch = 0; ch < 2; ch++) {
      this.hp[ch]!.set(c.hp, 0.707);
      this.lp[ch]!.set(c.lp, c.res);
      this.bump[ch]!.set(c.bumpHz, 1.2);
    }
  }

  snap(): void { snapAll(this.s); this.retarget(); this.cur = { ...this.target }; this.applyFilters(); }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const sr = this.sr, rng = this.rng;
    for (let i = 0; i < n; i++) {
      if (this.counter-- <= 0) {
        this.counter = BLOCK_UPDATE - 1;
        for (const k of KEYS) this.cur[k] += (this.target[k] - this.cur[k]) * this.glide;
        this.applyFilters();
      }
      const c = this.cur;
      const outDb = this.s.output!.next();
      if (outDb !== this.outDb) { this.outDb = outDb; this.outGain = dbToGain(outDb); }
      const out = this.outGain;
      // wow (slow, with a little drift so it isn't a pure sine) and flutter (6 to 10 Hz)
      if (this.counter === BLOCK_UPDATE - 1) { this.driftPh += (0.07 * BLOCK_UPDATE) / sr; if (this.driftPh >= 1) this.driftPh -= 1; this.drift = 1 + 0.15 * Math.sin(2 * Math.PI * this.driftPh); }
      this.wowPh += c.wowHz * this.drift / sr; if (this.wowPh >= 1) this.wowPh -= 1;
      this.flutPh += 7.3 / sr; if (this.flutPh >= 1) this.flutPh -= 1;
      const mod = Math.sin(2 * Math.PI * this.wowPh) * c.wow * sr * 0.0025 + Math.sin(2 * Math.PI * this.flutPh) * c.flutter * sr * 0.00025;
      const d = Math.max(1, this.baseDelay + mod);

      const xl = l[i]!, xr = r[i]!;
      const lvl = Math.max(Math.abs(xl), Math.abs(xr));
      this.env += (lvl - this.env) * (lvl > this.env ? this.atk : this.rel);
      this.env = flush(this.env);
      const bed = Math.min(1, this.env * 6);

      // the noise bed, shared by both channels (old sources were mono), then widened a touch by the mono fold
      const w = rng.next();
      this.hissLp += (w - this.hissLp) * 0.6; const hiss = (w - this.hissLp) * 0.06 * c.hiss;
      // AM static: band noise that swells and fades on a slow random target
      if (rng.unit() < 3 / sr) this.statTarget = rng.unit();
      this.statSwell += (this.statTarget - this.statSwell) * (8 / sr);
      this.statLp += (rng.next() - this.statLp) * 0.25;
      const stat = this.statLp * 0.05 * c.stat * (0.3 + this.statSwell);
      // crackle: sparse clicks with a fast decay, and now and then a softer, bigger pop
      if (rng.unit() < (c.crackle * 40) / sr) { this.crackEnv = 0.25 + rng.unit() * 0.75; this.crackSign = rng.next() < 0 ? -1 : 1; }
      if (rng.unit() < (c.crackle * 0.6) / sr) this.popEnv = 0.6 + rng.unit() * 0.4;
      const crack = this.crackEnv * this.crackSign * 0.12 * Math.min(1, c.crackle * 2) + this.popEnv * Math.sin(this.popEnv * 40) * 0.05 * c.crackle;
      this.crackEnv *= 0.82; this.popEnv *= 0.995; this.crackEnv = flush(this.crackEnv); this.popEnv = flush(this.popEnv);
      // rumble: very low noise (two one-poles near 25 Hz)
      this.rumLp += (rng.next() - this.rumLp) * (160 / sr); this.rumLp2 += (this.rumLp - this.rumLp2) * (160 / sr);
      const rum = this.rumLp2 * 1.2 * c.rumble;
      this.humPh += this.humHz / sr; if (this.humPh >= 1) this.humPh -= 1;
      const a = 2 * Math.PI * this.humPh;
      const hum = c.hum > 1e-4 ? (Math.sin(a) * 0.6 + Math.sin(3 * a) * 0.25 + Math.sin(5 * a) * 0.1) * 0.02 * c.hum : 0;
      const noise = (hiss + stat + crack + rum + hum) * bed;

      // mono fold
      const m = (xl + xr) * 0.5;
      const il = xl + (m - xl) * c.mono, ir = xr + (m - xr) * c.mono;
      const g = 1 + c.drive * 5;
      const invG = 1 / g; // tanh(g x) / g: unity for quiet signals, peaks rounded, never louder
      let ol = 0, or = 0;
      for (let ch = 0; ch < 2; ch++) {
        const dl = this.delay[ch]!;
        dl.write(ch === 0 ? il : ir);
        let x = c.wow + c.flutter > 0.0001 ? dl.readCubic(d) : dl.tap(Math.round(this.baseDelay));
        x = c.drive > 0.001 ? Math.tanh(x * g) * invG : x;
        const hpF = this.hp[ch]!; hpF.run(x); x = hpF.hpOut;
        const lpF = this.lp[ch]!; lpF.run(x); x = lpF.lpOut;
        const bp = this.bump[ch]!; bp.run(x); x += bp.bpOut * c.bump * 1.8;
        x = this.dc[ch]!.run(x + noise);
        if (ch === 0) ol = x; else or = x;
      }
      l[i] = ol * out; r[i] = or * out;
    }
  }

  reset(): void {
    for (const x of [...this.delay]) x.clear();
    for (const f of [...this.hp, ...this.lp, ...this.bump]) f.clear();
    for (const x of this.dc) x.clear();
    this.env = 0; this.crackEnv = 0; this.popEnv = 0; this.hissLp = 0; this.rumLp = 0; this.rumLp2 = 0; this.statLp = 0;
  }
}

export const RETRO: EffectDef = {
  type: 'retro',
  name: 'yesey retro',
  line: 'Old radio, 78 rpm gramophone, newsreel announcer mic, worn tape and vinyl in one chain, with a one-knob Lofi macro.',
  params: RETRO_PARAMS,
  tail: 2,
  create: (sr) => new RetroDsp(sr),
};

/** One-click characters for the pop's preset row and the retro pack. */
export const RETRO_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Lofi late night', why: 'The Lofi knob a bit past halfway: worn tape wobble, a dusty crackle, the top softened. Good on keys and drums.', values: { mode: 5, amount: 0.55, tone: -0.1, noise: 1, wobble: 1, drive: 1 } },
  { name: 'AM radio', why: 'The AM band with static that swells and fades and a faint hum: a voice or a lead from a kitchen radio.', values: { mode: 0, amount: 0.85, tone: 0, noise: 1, wobble: 1, drive: 1, hum: 1 } },
  { name: '78 rpm', why: 'A 78 through a horn: band limited, slow wow, crackle and pops. Put a whole loop through it for a 1930s record.', values: { mode: 1, amount: 0.9, tone: 0, noise: 1, wobble: 1, drive: 1 } },
  { name: 'Newsreel announcer', why: 'The telephone-tight, pushed mic of a newsreel voice-over. Mostly for vovov or a spoken sample.', values: { mode: 2, amount: 1, tone: 0.1, noise: 0.6, wobble: 0, drive: 1.2 } },
  { name: 'Worn cassette', why: 'A tired tape deck: wow and flutter, saturation and hiss, the top rolled off.', values: { mode: 3, amount: 0.75, tone: -0.2, noise: 1, wobble: 1.2, drive: 1 } },
  { name: 'Vinyl floor', why: 'Only the record\'s noise floor (crackle, rumble, a breath of hiss) under an otherwise clean signal.', values: { mode: 4, amount: 0.7, tone: 0, noise: 1, wobble: 0.5, drive: 0.5 } },
];
