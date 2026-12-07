// wubuw (code name sub37): a fat two-oscillator analog-style mono synth. This file is its AudioWorklet and the whole
// sound core, plain JavaScript with no imports (a worklet module loads on its own); the tests run the same classes.
//
// The architecture is inspired by a classic two-oscillator paraphonic analog mono synth with a 4-pole transistor
// ladder (the owner plays one and loves it). Nothing here is copied from it: the circuits are modelled from textbook
// maths (polyBLEP oscillators, a zero-delay-feedback ladder after Zavalishin's "The Art of VA Filter Design"), and the
// names, presets and panel are our own.
//
// Signal path per sample (base rate unless noted):
//   osc 1, osc 2 (sync to 1), sub (square locked to osc 1), noise, feedback  -> mixer
//   -> 2x upsample -> ladder (tanh at the input, 6/12/18/24 dB taps) -> multidrive (asymmetric tanh)  [2x rate]
//   -> 2x downsample -> DC block -> VCA (amp env) -> output level -> soft ceiling (never past 1)
// The nonlinear parts run at twice the sample rate with half-band FIR filters either side, so drive and resonance
// fold back far less aliasing. Oscillators are band-limited with polyBLEP, including hard-sync resets.

export const TAU = 4;
export const OS = 2;
/** Ladder feedback at resonance 1. The loop self-oscillates from about 4 (0.93 on the knob). */
export const K_MAX = 4.3;
/** How much of the ladder's bass loss at high resonance is made up: 0 none, 1 all. Kept low, as the real thing thins. */
export const RES_MAKEUP = 0.35;

export const SLOPES = ['6 dB', '12 dB', '18 dB', '24 dB'];
export const LFO_SHAPES = ['Triangle', 'Sine', 'Square', 'Saw up', 'Saw down', 'Sample & hold', 'Smooth random'];
export const SYNC_DIVS = ['4 bars', '2 bars', '1 bar', '1/2', '1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32'];
export const SYNC_BEATS = [16, 8, 4, 2, 1, 2 / 3, 0.5, 1 / 3, 0.25, 1 / 6, 0.125];
export const MOD_SOURCES = ['LFO 1', 'LFO 2', 'Filter env', 'Amp env', 'Velocity', 'Key', 'Mod wheel'];
export const MOD_DESTS = ['Off', 'Pitch', 'Osc 2 pitch', 'Cutoff', 'Resonance', 'PWM', 'Wave', 'Osc 2 wave', 'Amp', 'Noise'];
/** What amount 1 means for each destination. */
export const MOD_SCALE = [0, 12, 12, 5, 1, 0.45, 1.5, 1.5, 1, 1];
export const GLIDE_TYPES = ['Rate', 'Time', 'Exp'];
export const PRIORITIES = ['Low', 'High', 'Last'];

export const midiHz = (n) => 440 * Math.pow(2, (n - 69) / 12);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Leaves the signal alone up to 0.9, then bends it smoothly so it never passes 1. */
export function softClip(y) {
  const a = Math.abs(y);
  if (a <= 0.9) return y;
  return Math.sign(y) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
}

/** xorshift32, the same stream in tests and in the worklet. next() is uniform in [-1, 1). */
export class Rng {
  constructor(seed = 1) { this.s = (seed >>> 0) || 0x9e3779b9; }
  next() {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x;
    return x / 2147483648 - 1;
  }
}

// ---------- oscillators ----------

/**
 * The continuous wave knob, 0..3: triangle (0) to saw (1) to square (2) to a narrow pulse (3). Between two waves the
 * shape is a crossfade; from 2 to 3 it is one pulse narrowing from 50% to 8%. `pwm` moves the pulse width of the
 * square part. Returns the mix weights of triangle, saw and pulse and the pulse width.
 */
export function shapeOf(wave, pwm = 0) {
  const w = clamp(wave, 0, 3);
  let t = 0, s = 0, p = 0, pw = 0.5;
  if (w < 1) { t = 1 - w; s = w; } else if (w < 2) { s = 2 - w; p = w - 1; } else { p = 1; pw = 0.5 - 0.42 * (w - 2); }
  pw = clamp(pw + pwm, 0.04, 0.96);
  return { t, s, p, pw };
}

/** The naive (not band-limited) wave at phase 0..1. Pulse is DC-free (its mean is taken off). */
export function naive(ph, sh) {
  const tri = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph;
  const saw = 2 * ph - 1;
  const pulse = (ph < sh.pw ? 1 : -1) - (2 * sh.pw - 1);
  return sh.t * tri + sh.s * saw + sh.p * pulse;
}

/** polyBLEP residuals for a step of height h that happened d samples before the current sample (0 < d <= 1). */
const blepPre = (h, d) => 0.5 * h * d * d;
const blepPost = (h, d) => -0.5 * h * (1 - d) * (1 - d);

/**
 * Osc 1, osc 2 (optionally hard-synced to 1) and the sub (a square flipping on osc 1's cycles, so it is locked to it),
 * all band-limited with polyBLEP. Output is one sample late, so a step's correction can reach the sample before it.
 */
export class OscBank {
  constructor() {
    this.p1 = 0; this.p2 = 0;
    this.h1 = 0; this.h2 = 0; this.hs = 0; // held (n-1) samples
    this.sub = 1; this.subCount = 0;
    this.o1 = 0; this.o2 = 0; this.os = 0;
  }

  /** One sample. inc = Hz / sr; sh1, sh2 from shapeOf; subDiv 1 (one octave down) or 2 (two). */
  step(inc1, inc2, sh1, sh2, sync, subDiv) {
    inc1 = clamp(inc1, 0, 0.45); inc2 = clamp(inc2, 0, 0.45);
    // ---- osc 1 (master)
    const p1u = this.p1 + inc1;
    let c1 = 0, pre1 = 0, d1 = -1;
    if (inc1 > 0) {
      if (sh1.p > 0) {
        if (this.p1 < sh1.pw && p1u >= sh1.pw) { const d = (p1u - sh1.pw) / inc1; pre1 -= blepPre(2 * sh1.p, d); c1 -= blepPost(2 * sh1.p, d); }
        if (p1u >= 1 + sh1.pw) { const d = (p1u - 1 - sh1.pw) / inc1; pre1 -= blepPre(2 * sh1.p, d); c1 -= blepPost(2 * sh1.p, d); }
      }
      if (p1u >= 1) {
        d1 = (p1u - 1) / inc1;
        const h = 2 * sh1.p - 2 * sh1.s;
        pre1 += blepPre(h, d1); c1 += blepPost(h, d1);
      }
    }
    this.p1 = p1u >= 1 ? p1u - 1 : p1u;
    // ---- sub: flips on every (or every other) wrap of osc 1
    let cs = 0, pres = 0;
    if (d1 >= 0 && ++this.subCount >= subDiv) {
      this.subCount = 0;
      const h = -2 * this.sub;
      this.sub = -this.sub;
      pres = blepPre(h, d1); cs = blepPost(h, d1);
    }
    // ---- osc 2 (slave)
    let c2 = 0, pre2 = 0;
    if (sync && d1 >= 0) {
      // Runs up to the reset, then restarts from 0 at the same instant as osc 1's wrap.
      const at = this.p2 + inc2 * (1 - d1);
      if (inc2 > 0 && sh2.p > 0 && this.p2 < sh2.pw && at >= sh2.pw) {
        const d = 1 - (sh2.pw - this.p2) / inc2; pre2 -= blepPre(2 * sh2.p, d); c2 -= blepPost(2 * sh2.p, d);
      }
      let atW = at;
      if (atW >= 1) {
        const d = 1 - (1 - this.p2) / inc2; const h = 2 * sh2.p - 2 * sh2.s; pre2 += blepPre(h, d); c2 += blepPost(h, d);
        atW -= 1;
      }
      const h = naive(0, sh2) - naive(atW, sh2);
      pre2 += blepPre(h, d1); c2 += blepPost(h, d1);
      this.p2 = inc2 * d1;
    } else {
      const p2u = this.p2 + inc2;
      if (inc2 > 0) {
        if (sh2.p > 0) {
          if (this.p2 < sh2.pw && p2u >= sh2.pw) { const d = (p2u - sh2.pw) / inc2; pre2 -= blepPre(2 * sh2.p, d); c2 -= blepPost(2 * sh2.p, d); }
          if (p2u >= 1 + sh2.pw) { const d = (p2u - 1 - sh2.pw) / inc2; pre2 -= blepPre(2 * sh2.p, d); c2 -= blepPost(2 * sh2.p, d); }
        }
        if (p2u >= 1) { const d = (p2u - 1) / inc2; const h = 2 * sh2.p - 2 * sh2.s; pre2 += blepPre(h, d); c2 += blepPost(h, d); }
      }
      this.p2 = p2u >= 1 ? p2u - 1 : p2u;
    }
    // ---- out: the held sample with its corrections; the current one waits
    this.o1 = this.h1 + pre1; this.h1 = naive(this.p1, sh1) + c1;
    this.o2 = this.h2 + pre2; this.h2 = naive(this.p2, sh2) + c2;
    this.os = this.hs + pres; this.hs = this.sub + cs;
  }
}

// ---------- 2x oversampling (half-band FIR, Kaiser window) ----------

function besselI0(x) {
  let s = 1, t = 1;
  for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; }
  return s;
}

/** Half-band low-pass of 2K+1 taps (K odd). Every other tap is zero; the centre is 0.5. */
export function halfband(K = 23, beta = 8) {
  const N = 2 * K + 1, h = new Float64Array(N);
  let sum = 0;
  for (let k = 0; k < N; k++) {
    const m = k - K;
    if (m === 0) { h[k] = 0.5; continue; }
    if (m % 2 === 0) continue;
    const r = m / K;
    h[k] = (Math.sin((Math.PI * m) / 2) / (Math.PI * m)) * (besselI0(beta * Math.sqrt(1 - r * r)) / besselI0(beta));
    sum += h[k];
  }
  for (let k = 0; k < N; k += 2) h[k] *= 0.5 / sum; // the even taps (the odd offsets) sum to exactly 0.5
  return h;
}

const HB_K = 23;
const HB = halfband(HB_K);
const BRANCH = Float64Array.from({ length: HB_K + 1 }, (_, j) => HB[2 * j]);
const RING = 32, MASK = 31;

/** One sample in, two out (y[2n], y[2n+1]), DC gain 1. */
export class Upsampler {
  constructor() { this.x = new Float64Array(RING); this.i = 0; this.a = 0; this.b = 0; }
  push(v) {
    const x = this.x, i = (this.i = (this.i + 1) & MASK);
    x[i] = v;
    let s = 0;
    for (let j = 0; j <= HB_K; j++) s += BRANCH[j] * x[(i - j) & MASK];
    this.a = 2 * s;
    this.b = x[(i - (HB_K - 1) / 2) & MASK];
  }
}

/** Two samples in (u[2n], u[2n+1]), one out. */
export class Downsampler {
  constructor() { this.A = new Float64Array(RING); this.B = new Float64Array(RING); this.i = 0; }
  push(a, b) {
    const i = (this.i = (this.i + 1) & MASK);
    this.A[i] = a; this.B[i] = b;
    let s = 0;
    for (let j = 0; j <= HB_K; j++) s += BRANCH[j] * this.B[(i - j) & MASK];
    return s + 0.5 * this.A[(i - (HB_K - 1) / 2) & MASK];
  }
}

// ---------- the ladder ----------

/**
 * A 4-pole transistor-style ladder, zero-delay feedback: four trapezoidal one-poles in a loop with gain k, the loop
 * solved each sample (no unit delay, so tuning and resonance hold up to the top). The tanh sits where the real
 * circuit's input pair clips, on the input minus the feedback: it limits self-oscillation and gives the drive. Output
 * taps after 1, 2, 3 or 4 poles give 6, 12, 18 or 24 dB per octave; the feedback always comes from pole 4.
 * The passband falls by 1 / (1 + k) as resonance rises (the bass thins), with only RES_MAKEUP of it made back.
 */
export class Ladder {
  constructor(sr) { this.sr = sr; this.s = new Float64Array(4); this.G = 0; this.g = 0; this.k = 0; this.tap = 3; this.y = new Float64Array(4); }
  set(hz, res, slope) {
    const fc = clamp(hz, 8, this.sr * 0.23); // sr here is the oversampled rate: under half the base Nyquist band edge
    this.g = Math.tan((Math.PI * fc) / this.sr);
    this.G = this.g / (1 + this.g);
    this.k = clamp(res, 0, 1.2) * K_MAX;
    this.tap = slope;
  }
  tick(x) {
    const s = this.s, G = this.G, b = 1 / (1 + this.g), k = this.k;
    const S = b * (G * G * G * s[0] + G * G * s[1] + G * s[2] + s[3]);
    let u = (x - k * S) / (1 + k * G * G * G * G);
    u = Math.tanh(u);
    let inp = u;
    for (let i = 0; i < 4; i++) {
      const v = (inp - s[i]) * G;
      const y = v + s[i];
      s[i] = y + v;
      this.y[i] = y;
      inp = y;
    }
    return this.y[this.tap] * (1 + RES_MAKEUP * k);
  }
  reset() { this.s.fill(0); }
}

/** Post-filter multidrive: an asymmetric tanh (even harmonics as well as odd), unity-ish at small levels. */
export function multidrive(x, amt) {
  if (amt <= 0) return x;
  const g = 1 + 24 * amt * amt, b = 0.25 * amt, tb = Math.tanh(b);
  return (Math.tanh(g * x + b) - tb) / Math.sqrt(g);
}

// ---------- envelopes ----------

const IDLE = 0, DELAY = 1, ATTACK = 2, HOLD = 3, DECAY = 4, RELEASE = 5, LOOP_REL = 6;

/**
 * Delay, attack, hold, decay, sustain, release, per sample, on the same curve as engine/adsr.ts (linear attack, decay
 * and release as exponential approaches with a time constant of stage / 4). A retrigger starts the attack from
 * wherever the level is, so it never clicks. Looping: with the key held, after the decay time it runs the release,
 * and when that time is up it starts over from the delay.
 */
export class Env {
  constructor(sr) {
    this.sr = sr; this.level = 0; this.stage = IDLE; this.t = 0; this.loop = false; this.fast = false;
    this.set(0, 0.005, 0, 0.3, 0.7, 0.3);
  }
  set(delay, attack, hold, decay, sustain, release, loop = false) {
    const sr = this.sr;
    this.delayN = Math.round(Math.max(0, delay) * sr);
    this.holdN = Math.round(Math.max(0, hold) * sr);
    this.attackStep = 1 / (Math.max(0.0005, attack) * sr);
    this.decayN = Math.max(1, Math.round(Math.max(0.001, decay) * sr));
    this.releaseN = Math.max(1, Math.round(Math.max(0.001, release) * sr));
    this.decayCoef = Math.exp(-TAU / (Math.max(0.001, decay) * sr));
    this.releaseCoef = Math.exp(-TAU / (Math.max(0.001, release) * sr));
    this.sustain = clamp(sustain, 0, 1);
    this.loop = !!loop;
  }
  gateOn() { this.fast = false; this.t = 0; this.stage = this.delayN > 0 ? DELAY : ATTACK; }
  gateOff() { if (this.stage !== IDLE) { this.stage = RELEASE; this.t = 0; } }
  /** Fall to silence in a few milliseconds (all notes off). */
  kill() { if (this.stage !== IDLE) { this.stage = RELEASE; this.fast = true; } }
  get active() { return this.stage !== IDLE; }
  next() {
    switch (this.stage) {
      case DELAY:
        if (++this.t >= this.delayN) { this.stage = ATTACK; this.t = 0; }
        break;
      case ATTACK:
        this.level += this.attackStep;
        if (this.level >= 1) { this.level = 1; this.t = 0; this.stage = this.holdN > 0 ? HOLD : DECAY; }
        break;
      case HOLD:
        if (++this.t >= this.holdN) { this.stage = DECAY; this.t = 0; }
        break;
      case DECAY:
        this.level = this.sustain + (this.level - this.sustain) * this.decayCoef;
        if (this.loop && ++this.t >= this.decayN) { this.stage = LOOP_REL; this.t = 0; }
        break;
      case LOOP_REL:
        this.level *= this.releaseCoef;
        if (++this.t >= this.releaseN) { this.t = 0; this.stage = this.delayN > 0 ? DELAY : ATTACK; }
        break;
      case RELEASE:
        this.level *= this.fast ? 0.997 : this.releaseCoef;
        if (this.level < 1e-5) { this.level = 0; this.stage = IDLE; this.fast = false; }
        break;
      default:
        break;
    }
    return this.level;
  }
}

// ---------- LFO ----------

export class Lfo {
  constructor(sr, seed) { this.sr = sr; this.ph = 0; this.rng = new Rng(seed); this.a = this.rng.next(); this.b = this.rng.next(); this.value = 0; }
  reset() { this.ph = 0; }
  /** One sample at `hz` in shape index `shape`; returns -1..1. */
  next(hz, shape) {
    const ph = this.ph;
    let y;
    switch (shape) {
      case 0: y = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph; break;
      case 1: y = Math.sin(2 * Math.PI * ph); break;
      case 2: y = ph < 0.5 ? 1 : -1; break;
      case 3: y = 2 * ph - 1; break;
      case 4: y = 1 - 2 * ph; break;
      case 5: y = this.a; break;
      default: { const c = 0.5 - 0.5 * Math.cos(Math.PI * ph); y = this.a + (this.b - this.a) * c; }
    }
    this.ph += hz / this.sr;
    if (this.ph >= 1) { this.ph -= Math.floor(this.ph); this.a = shape === 6 ? this.b : this.rng.next(); this.b = this.rng.next(); }
    this.value = y;
    return y;
  }
}

// ---------- the voice ----------

/** Param defaults the core falls back on when a value isn't given (params.ts holds the real table). */
const BASE = {
  'osc1.oct': 0, 'osc1.wave': 1, 'osc2.oct': 0, 'osc2.semi': 0, 'osc2.fine': 0, 'osc2.wave': 1, 'osc2.sync': 0, 'sub.oct': 0,
  'mix.osc1': 0.8, 'mix.osc2': 0.6, 'mix.sub': 0, 'mix.noise': 0, 'mix.fb': 0,
  'filter.cutoff': 1200, 'filter.res': 0.2, 'filter.slope': 3, 'filter.drive': 0.25, 'filter.kb': 0.5, 'filter.env': 2.5, 'filter.vel': 0.3, 'drive.multi': 0,
  'fenv.delay': 0, 'fenv.attack': 0.003, 'fenv.hold': 0, 'fenv.decay': 0.4, 'fenv.sustain': 0.3, 'fenv.release': 0.3, 'fenv.loop': 0,
  'aenv.delay': 0, 'aenv.attack': 0.003, 'aenv.hold': 0, 'aenv.decay': 0.5, 'aenv.sustain': 0.85, 'aenv.release': 0.25, 'aenv.loop': 0, 'aenv.vel': 0.4,
  'lfo1.rate': 5, 'lfo1.shape': 0, 'lfo1.sync': 0, 'lfo1.div': 6, 'lfo1.retrig': 0,
  'lfo2.rate': 0.5, 'lfo2.shape': 1, 'lfo2.sync': 0, 'lfo2.div': 4, 'lfo2.retrig': 0, 'lfo.bpm': 120,
  'mod1.src': 0, 'mod1.dst': 1, 'mod1.amt': 0.03, 'mod1.wheel': 1,
  'mod2.src': 1, 'mod2.dst': 3, 'mod2.amt': 0, 'mod2.wheel': 1,
  'mod3.src': 2, 'mod3.dst': 0, 'mod3.amt': 0, 'mod3.wheel': 0,
  'mod4.src': 0, 'mod4.dst': 0, 'mod4.amt': 0, 'mod4.wheel': 0,
  'mod.wheel': 0, 'bend.range': 2,
  'glide.on': 0, 'glide.time': 0.12, 'glide.type': 0, 'glide.legato': 0,
  'kb.mode': 0, 'kb.priority': 2, 'kb.legato': 0,
  'out.level': 0.8,
};
export const CORE_DEFAULTS = BASE;

/**
 * The whole synth: one voice (mono, or duo where osc 2 takes a second held note), note stack with low / high / last
 * priority, glide, two looping envelopes, two LFOs, a four-slot mod matrix, the oscillators, mixer, ladder and drive.
 * Call noteOn / noteOff / set between render calls.
 */
export class Sub37Core {
  constructor(sr, values = {}, seed = 1) {
    this.sr = sr;
    this.v = { ...BASE };
    this.osc = new OscBank();
    this.up = new Upsampler();
    this.down = new Downsampler();
    this.ladder = new Ladder(sr * OS);
    this.fenv = new Env(sr);
    this.aenv = new Env(sr);
    this.lfo1 = new Lfo(sr, seed * 7 + 1);
    this.lfo2 = new Lfo(sr, seed * 13 + 5);
    this.rng = new Rng(seed * 31 + 3);
    /** Held notes, oldest first. */
    this.held = [];
    this.vel = 0.8;
    this.note1 = 60; this.note2 = 60;       // targets (semitones)
    this.pitch1 = 60; this.pitch2 = 60;     // glided (semitones)
    this.from1 = 60; this.from2 = 60;       // where a Time glide started
    this.gliding = false;
    this.played = false;
    this.bendSemis = 0;
    this.fb = 0;                            // last output before the VCA, for the mixer's feedback
    this.dcX = 0; this.dcY = 0; this.dcR = 1 - (2 * Math.PI * 4) / sr;
    this.cut = Math.log2(1200);             // smoothed cutoff knob, log2 Hz
    this.smooth = 1 - Math.exp(-1 / (0.005 * sr));
    this.lvl = new Float64Array(6);         // smoothed mixer levels and output level
    this.mods = new Float64Array(MOD_DESTS.length);
    this.setAll(values);
    this.cut = Math.log2(this.v['filter.cutoff']);
    this.lvl.set([this.v['mix.osc1'], this.v['mix.osc2'], this.v['mix.sub'], this.v['mix.noise'], this.v['mix.fb'], this.v['out.level']]);
  }

  setAll(values) { for (const k in values) this.v[k] = values[k]; this.derive(); }
  set(id, value) { this.v[id] = value; this.derive(); }

  derive() {
    const v = this.v;
    this.fenv.set(v['fenv.delay'], v['fenv.attack'], v['fenv.hold'], v['fenv.decay'], v['fenv.sustain'], v['fenv.release'], v['fenv.loop'] >= 0.5);
    this.aenv.set(v['aenv.delay'], v['aenv.attack'], v['aenv.hold'], v['aenv.decay'], v['aenv.sustain'], v['aenv.release'], v['aenv.loop'] >= 0.5);
    this.slots = [1, 2, 3, 4].map((n) => ({ src: v[`mod${n}.src`] | 0, dst: v[`mod${n}.dst`] | 0, amt: v[`mod${n}.amt`], wheel: v[`mod${n}.wheel`] }));
    const rate = (n) => (v[`lfo${n}.sync`] >= 0.5 ? v['lfo.bpm'] / 60 / SYNC_BEATS[clamp(v[`lfo${n}.div`] | 0, 0, SYNC_BEATS.length - 1)] : v[`lfo${n}.rate`]);
    this.rate1 = rate(1); this.rate2 = rate(2);
  }

  /** The note(s) the oscillators should play now, by priority: [osc 1, osc 2]. */
  pick() {
    const h = this.held;
    if (h.length === 0) return null;
    const pr = this.v['kb.priority'] | 0;
    const order = pr === 0 ? [...h].sort((a, b) => a - b) : pr === 1 ? [...h].sort((a, b) => b - a) : [...h].reverse();
    const duo = this.v['kb.mode'] >= 0.5;
    return [order[0], duo && order.length > 1 ? order[1] : order[0]];
  }

  /** Point the oscillators at the picked notes; glide there if glide is on (and, in legato glide, if `legato`). */
  retarget(legato) {
    const p = this.pick();
    if (!p) return;
    const [a, b] = p;
    const glide = this.v['glide.on'] >= 0.5 && this.played && (legato || this.v['glide.legato'] < 0.5);
    this.from1 = this.pitch1; this.from2 = this.pitch2;
    this.note1 = a; this.note2 = b;
    if (!glide) { this.pitch1 = a; this.pitch2 = b; }
    this.gliding = glide;
    this.played = true;
  }

  noteOn(note, vel = 0.8) {
    const legato = this.held.length > 0;
    this.held = this.held.filter((n) => n !== note);
    this.held.push(note);
    this.retarget(legato);
    const retrig = !legato || this.v['kb.legato'] < 0.5;
    if (retrig) {
      this.vel = clamp(vel, 0, 1);
      this.fenv.gateOn();
      this.aenv.gateOn();
      if (!legato) {
        if (this.v['lfo1.retrig'] >= 0.5) this.lfo1.reset();
        if (this.v['lfo2.retrig'] >= 0.5) this.lfo2.reset();
      }
    }
  }

  noteOff(note) {
    const before = this.held.length;
    this.held = this.held.filter((n) => n !== note);
    if (this.held.length === before) return;
    if (this.held.length === 0) { this.fenv.gateOff(); this.aenv.gateOff(); return; }
    this.retarget(true);
  }

  allOff() { this.held = []; this.fenv.kill(); this.aenv.kill(); }
  bend(semis) { this.bendSemis = clamp(semis, -24, 24); }
  get silent() { return !this.aenv.active; }

  glideStep(cur, from, target) {
    if (cur === target) return cur;
    const v = this.v, T = Math.max(0.001, v['glide.time']), type = v['glide.type'] | 0;
    let step;
    if (type === 2) return Math.abs(target - cur) < 1e-4 ? target : cur + (target - cur) * (1 - Math.exp(-TAU / (T * this.sr)));
    if (type === 0) step = 12 / (T * this.sr);                       // Rate: the time is per octave
    else step = Math.max(1e-6, Math.abs(target - from)) / (T * this.sr); // Time: the same time for any interval
    return Math.abs(target - cur) <= step ? target : cur + Math.sign(target - cur) * step;
  }

  render(buf, from = 0, to = buf.length) {
    const v = this.v, sr = this.sr, lvl = this.lvl, sm = this.smooth, mods = this.mods, slots = this.slots;
    const oct1 = 12 * v['osc1.oct'], off2 = 12 * v['osc2.oct'] + v['osc2.semi'] + v['osc2.fine'] / 100;
    const wave1 = v['osc1.wave'], wave2 = v['osc2.wave'], sync = v['osc2.sync'] >= 0.5, subDiv = v['sub.oct'] >= 0.5 ? 2 : 1;
    const cutK = Math.log2(v['filter.cutoff']), res = v['filter.res'], slope = clamp(v['filter.slope'] | 0, 0, 3);
    const driveG = 0.5 * Math.pow(16, v['filter.drive']), md = v['drive.multi'], kb = v['filter.kb'];
    const envOct = v['filter.env'] * (1 - v['filter.vel'] * (1 - this.vel));
    const velGain = 1 - v['aenv.vel'] * (1 - this.vel);
    const wheel = v['mod.wheel'], key = (this.note1 - 60) / 60;
    const tgt = [v['mix.osc1'], v['mix.osc2'], v['mix.sub'], v['mix.noise'], v['mix.fb'], v['out.level']];
    const s1 = this.rate1, s2 = this.rate2, sh1L = v['lfo1.shape'] | 0, sh2L = v['lfo2.shape'] | 0;
    const ladder = this.ladder, osc = this.osc;
    for (let n = from; n < to; n++) {
      // modulation sources
      const l1 = this.lfo1.next(s1, sh1L), l2 = this.lfo2.next(s2, sh2L);
      const fe = this.fenv.next(), ae = this.aenv.next();
      mods.fill(0);
      for (let i = 0; i < 4; i++) {
        const s = slots[i];
        if (s.dst === 0 || s.amt === 0) continue;
        const x = s.src === 0 ? l1 : s.src === 1 ? l2 : s.src === 2 ? fe : s.src === 3 ? ae : s.src === 4 ? this.vel : s.src === 5 ? key : wheel;
        mods[s.dst] += x * s.amt * (1 - s.wheel + s.wheel * wheel) * MOD_SCALE[s.dst];
      }
      // pitch
      if (this.gliding) {
        this.pitch1 = this.glideStep(this.pitch1, this.from1, this.note1);
        this.pitch2 = this.glideStep(this.pitch2, this.from2, this.note2);
        if (this.pitch1 === this.note1 && this.pitch2 === this.note2) this.gliding = false;
      }
      const pm = this.bendSemis + mods[1];
      const f1 = midiHz(this.pitch1 + oct1 + pm), f2 = midiHz(this.pitch2 + oct1 + off2 + pm + mods[2]);
      osc.step(f1 / sr, f2 / sr, shapeOf(wave1 + mods[6], mods[5]), shapeOf(wave2 + mods[6] + mods[7], mods[5]), sync, subDiv);
      // mixer (levels glide over 5 ms so knob moves don't click)
      for (let i = 0; i < 6; i++) lvl[i] += (tgt[i] - lvl[i]) * sm;
      const noise = this.rng.next();
      let x = osc.o1 * lvl[0] + osc.o2 * lvl[1] + osc.os * lvl[2] + noise * clamp(lvl[3] + mods[9], 0, 1) + Math.tanh(1.5 * this.fb) * lvl[4] * 1.5;
      x = x * driveG + noise * 1e-4; // the tiny hiss lets the ladder start self-oscillating, as a real one does
      // filter cutoff: knob (smoothed), key tracking from the glided pitch, envelope, mods
      this.cut += (cutK - this.cut) * sm;
      const hz = Math.pow(2, this.cut + (kb * (this.pitch1 - 60)) / 12 + envOct * fe + mods[3]);
      ladder.set(hz, clamp(res + mods[4], 0, 1.2), slope);
      this.up.push(x);
      const a = multidrive(ladder.tick(this.up.a), md);
      const b = multidrive(ladder.tick(this.up.b), md);
      let y = this.down.push(a, b);
      // DC block (multidrive is asymmetric), then the feedback tap, then the VCA
      const dc = y - this.dcX + this.dcR * this.dcY;
      this.dcX = y; this.dcY = dc; y = dc;
      this.fb = y;
      const amp = ae * velGain * Math.max(0, 1 + mods[8]);
      buf[n] = softClip(y * amp * lvl[5]);
    }
  }
}

if (typeof registerProcessor === 'function') {
  class Sub37Processor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.core = new Sub37Core(sampleRate, o.values || {}, o.seed || 1);
      this.queue = []; // { frame, type, note, vel }, kept in time order
      this.ended = false;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'on' || m.type === 'off') {
          const ev = { frame: m.frame || 0, type: m.type, note: m.note, vel: m.vel };
          let i = this.queue.length;
          while (i > 0 && this.queue[i - 1].frame > ev.frame) i--;
          this.queue.splice(i, 0, ev);
        } else if (m.type === 'set') this.core.set(m.id, m.value);
        else if (m.type === 'bend') this.core.bend(m.semis);
        else if (m.type === 'all-off') { this.queue.length = 0; this.core.allOff(); }
        else if (m.type === 'end') this.ended = true;
      };
    }
    process(_inputs, outputs) {
      if (this.ended) return false;
      const out = outputs[0][0];
      if (!out) return true;
      const q = this.queue, core = this.core;
      let pos = 0;
      while (q.length && q[0].frame < currentFrame + out.length) {
        const ev = q.shift();
        const at = Math.max(pos, ev.frame - currentFrame);
        if (at > pos) { core.render(out, pos, at); pos = at; }
        if (ev.type === 'on') core.noteOn(ev.note, ev.vel); else core.noteOff(ev.note);
      }
      if (pos < out.length) core.render(out, pos, out.length);
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
      return true;
    }
  }
  registerProcessor('sub37-synth', Sub37Processor);
}
