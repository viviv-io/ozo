// beleb's audio engine: up to 16 bands, each with its own dynamics, placed on stereo, left, right, mid or side, in
// three phase modes. Plain TypeScript with no Web Audio, so the worklet and bun test run the same code.
//
// Signal path: input -> [stereo, left and right bands] -> M/S -> [mid and side bands] -> L/R -> output gain (and
// auto-gain). In Linear phase the same order is folded into one 2x2 matrix of FIR kernels (linear.ts).
//
// Click-free: frequency, gain and Q glide (one-pole, 20 ms; frequency and Q in octaves); coefficients are redesigned
// every 16 samples while anything moves (and from the dynamic gain while a band is dynamic). Turning a band on or off
// fades its wet signal over 20 ms; changing its type, slope or placement fades it out, swaps and fades back in. Mode
// changes fade the whole output out and back in (30 ms) because the latency changes.
//
// Dynamics: a detector filter tuned to the band (band-pass for bells, low-pass for a low shelf, high-pass for a high
// shelf) listens to the band's own input (or the key input), an RMS follower (5 ms) gives the level, the gain computer
// (design.ts, dynamicGain) says how far to move, and attack and release smooth that move in dB. The gain reduction the
// UI shows is exactly the dB added to the band's design gain.
import {
  type Band, type BelebState, EMPTY_STATE, MAX_BANDS, MAX_SECTIONS, type PhaseMode, type Placement,
  analogPower, autoGainDb, sections, designBand, designSection, detectorSection, dynamicGain, hasGain, parseState,
} from './design';
import { LIN_LATENCY, LIN_TAPS, LinearPhase, type Matrix } from './linear';

const SUB = 16;
/** The worklet scope has no structuredClone: bands are flat but for dyn. */
const cloneBand = (b: Band): Band => ({ ...b, dyn: { ...b.dyn } });
const flush = (x: number): number => (x > -1e-20 && x < 1e-20 ? 0 : x);
const coefFor = (sr: number, ms: number, samples = 1) => (ms <= 0 ? 1 : 1 - Math.exp((-5 * samples) / ((ms / 1000) * sr)));
/** Exponential time-constant coefficient (63% in `ms`) for `samples` steps. */
const tcCoef = (sr: number, ms: number, samples = 1) => 1 - Math.exp(-samples / Math.max(1e-6, (ms / 1000) * sr));

/** Two-channel biquad cascade with per-channel state. */
class Cascade {
  readonly c = new Float64Array(MAX_SECTIONS * 5);
  count = 0;
  private readonly s = new Float64Array(MAX_SECTIONS * 4); // per section: l1, l2, r1, r2
  /** Run the cascade in place. side: 0 both channels (x, y), 1 only x, 2 only y. */
  run(x: Float32Array, y: Float32Array | null, n: number, side: 0 | 1 | 2): void {
    const c = this.c, s = this.s, count = this.count;
    for (let ch = 0; ch < 2; ch++) {
      if ((side === 1 && ch === 1) || (side === 2 && ch === 0)) continue;
      const buf = ch === 0 ? x : y;
      if (!buf) continue;
      for (let k = 0; k < count; k++) {
        const o = k * 5, so = k * 4 + ch * 2;
        const b0 = c[o]!, b1 = c[o + 1]!, b2 = c[o + 2]!, a1 = c[o + 3]!, a2 = c[o + 4]!;
        let z1 = s[so]!, z2 = s[so + 1]!;
        for (let i = 0; i < n; i++) {
          const v = buf[i]!;
          const out = b0 * v + z1;
          z1 = b1 * v - a1 * out + z2;
          z2 = b2 * v - a2 * out;
          buf[i] = out;
        }
        s[so] = flush(z1); s[so + 1] = flush(z2);
      }
    }
  }
  clear(): void { this.s.fill(0); }
}

/** One band's running state. */
class Slot {
  band: Band | null = null;
  /** The band settings the audio is using now (type/slope/place swap only while faded out). */
  live: Band | null = null;
  readonly cas = new Cascade();
  readonly det = new Float64Array(5);
  detS = [0, 0, 0, 0];
  // Smoothed values: log2 freq, gain dB, log2 q, wet 0..1.
  f = 10; g = 0; q = 0; wet = 0; wetTarget = 0;
  env = 0;         // detector power
  dyn = 0;         // dynamic gain now, dB
  /** The dynamic gain the coefficients were last designed with. */
  designedDyn = 0;
  dirty = true;
  removing = false;
}

export interface BelebMeter {
  /** Dynamic gain per slot right now (dB, negative = cut). */
  dyn: Float32Array;
  /** Detected level per slot (dBFS). */
  level: Float32Array;
  /** Auto-gain trim in force (dB). */
  auto: number;
}

export class BelebDsp {
  private readonly slots: Slot[] = Array.from({ length: MAX_BANDS }, () => new Slot());
  private state: BelebState = { ...EMPTY_STATE, bands: [] };
  private mode: PhaseMode = 'zero';
  private pendingMode: PhaseMode | null = null;
  private fade = 1; private fadeTarget = 1;
  /** Samples to stay silent after a switch into Linear phase (its first output arrives after the latency). */
  private hold = 0;
  private out = 1; private outTarget = 1;
  private readonly lin = new LinearPhase();
  private linDirty = true;
  private linGains = new Float64Array(MAX_BANDS);
  private readonly kc: number;   // smoothing per sub-block
  private readonly fadeStep: number;
  private ms = new Float32Array(128);
  private ss = new Float32Array(128);
  private dl = new Float32Array(128);
  private dr = new Float32Array(128);
  private scratch = new Float64Array(MAX_SECTIONS * 5);
  readonly meter: BelebMeter = { dyn: new Float32Array(MAX_BANDS), level: new Float32Array(MAX_BANDS).fill(-120), auto: 0 };
  private autoTarget = 1;

  constructor(readonly sr: number) {
    this.kc = coefFor(sr, 20, SUB);
    this.fadeStep = 1 / ((sr * 0.015) / SUB);
  }

  /** Samples of delay the EQ adds now (0, or LIN_LATENCY in Linear phase). */
  get latency(): number { return (this.pendingMode ?? this.mode) === 'linear' ? LIN_LATENCY : 0; }
  get phaseMode(): PhaseMode { return this.pendingMode ?? this.mode; }
  get current(): BelebState { return this.state; }

  /** Replace the whole state; bands glide to their new settings. */
  load(input: unknown): void {
    const next = parseState(input);
    const ids = new Set(next.bands.map((b) => b.id));
    for (const b of next.bands) this.setBand(b);
    for (const s of this.slots) if (s.band && !ids.has(s.band.id)) this.removeBand(s.band.id);
    this.setMode(next.mode); this.state.autoGain = next.autoGain; this.setOutDb(next.outDb);
    this.state.autoGain = next.autoGain;
    this.refreshAuto();
  }

  setBand(b: Band): void {
    if (b.id < 0 || b.id >= MAX_BANDS) return;
    const s = this.slots[b.id]!;
    const prev = s.band;
    s.band = cloneBand(b); s.removing = false;
    const i = this.state.bands.findIndex((x) => x.id === b.id);
    if (i >= 0) this.state.bands[i] = s.band; else this.state.bands.push(s.band);
    if (!s.live) { // new: start at the target, silent, and fade in
      s.live = cloneBand(b);
      s.f = Math.log2(b.freq); s.g = b.gain; s.q = Math.log2(b.q); s.wet = 0;
      s.cas.clear(); s.dyn = 0; s.env = 0;
    } else if (prev && (prev.type !== b.type || prev.slope !== b.slope || prev.place !== b.place)) {
      // A structural change: fade out first; the swap happens at zero (see tick).
    } else {
      s.live = cloneBand(b);
    }
    s.wetTarget = b.on ? 1 : 0;
    s.dirty = true; this.linDirty = true;
    this.refreshAuto();
  }

  removeBand(id: number): void {
    const s = this.slots[id];
    if (!s?.band) return;
    s.removing = true; s.wetTarget = 0; s.dirty = true; this.linDirty = true;
    this.state.bands = this.state.bands.filter((b) => b.id !== id);
    this.refreshAuto();
  }

  setMode(m: PhaseMode): void {
    if (m === (this.pendingMode ?? this.mode)) return;
    this.pendingMode = m; this.fadeTarget = 0; this.state.mode = m; this.linDirty = true;
    this.refreshAuto();
  }
  setAutoGain(on: boolean): void { this.state.autoGain = on; this.refreshAuto(); }
  setOutDb(db: number): void { this.state.outDb = db; this.outTarget = 10 ** (db / 20); }

  private refreshAuto(): void { this.meter.auto = this.state.autoGain ? autoGainDb(this.state, this.sr) : 0; this.autoTarget = 10 ** (this.meter.auto / 20); }

  /** Jump every glide to its target (after the first load, so a fresh EQ doesn't sweep in). */
  snap(): void {
    for (const s of this.slots) {
      if (!s.band) continue;
      if (s.removing) { this.free(s); continue; }
      s.live = cloneBand(s.band);
      s.f = Math.log2(s.band.freq); s.g = s.band.gain; s.q = Math.log2(s.band.q); s.wet = s.wetTarget; s.dirty = true;
    }
    if (this.pendingMode) { this.mode = this.pendingMode; this.pendingMode = null; }
    this.fade = this.fadeTarget = 1; this.out = this.outTarget;
    this.autoNow = this.autoTarget;
    this.linDirty = true;
  }

  reset(): void {
    for (const s of this.slots) { s.cas.clear(); s.detS = [0, 0, 0, 0]; s.env = 0; s.dyn = 0; }
    this.lin.reset();
  }

  private free(s: Slot): void { s.band = null; s.live = null; s.removing = false; s.wet = 0; s.cas.clear(); s.dyn = 0; s.env = 0; }

  private autoNow = 1;

  /**
   * Process n samples in place. `kl`/`kr` are the key input (external sidechain), or omitted.
   */
  process(l: Float32Array, r: Float32Array, n: number, kl?: Float32Array, kr?: Float32Array): void {
    if (this.ms.length < n) this.grow(n);
    for (let at = 0; at < n; at += SUB) {
      const m = Math.min(SUB, n - at);
      this.sub(l.subarray(at, at + m), r.subarray(at, at + m), m, kl?.subarray(at, at + m), kr?.subarray(at, at + m));
    }
    for (let i = 0; i < MAX_BANDS; i++) this.meter.dyn[i] = this.slots[i]!.dyn;
  }

  private grow(n: number): void {
    this.ms = new Float32Array(n);
    this.ss = new Float32Array(n);
    this.dl = new Float32Array(n);
    this.dr = new Float32Array(n);
  }

  private sub(l: Float32Array, r: Float32Array, n: number, kl?: Float32Array, kr?: Float32Array): void {
    // 1. Detection on the pre-EQ input (or the key), and the dynamic gains.
    for (const s of this.slots) if (s.live && s.band && s.live.dyn.on && hasGain(s.live.type)) this.detect(s, l, r, n, kl, kr);
      else if (s.dyn !== 0) { s.dyn += (0 - s.dyn) * tcCoef(this.sr, 50, n); if (Math.abs(s.dyn) < 1e-4) s.dyn = 0; s.dirty = true; }

    // 2. Glides and redesign.
    const mode = this.mode;
    for (const s of this.slots) this.tick(s, n, mode);

    // 3. Audio.
    const fade0 = this.fade;
    if (this.hold > 0) this.hold -= n;
    else if (this.fade !== this.fadeTarget) {
      this.fade = this.fadeTarget > this.fade ? Math.min(1, this.fade + this.fadeStep) : Math.max(0, this.fade - this.fadeStep);
    }
    if (mode === 'linear') this.runLinear(l, r, n);
    else this.runIir(l, r, n);

    // 4. Output gain, auto-gain, the mode fade.
    const out0 = this.out * this.autoNow;
    this.out += (this.outTarget - this.out) * this.kc;
    this.autoNow += (this.autoTarget - this.autoNow) * coefFor(this.sr, 200, SUB);
    const out1 = this.out * this.autoNow;
    const g0 = out0 * fade0, g1 = out1 * this.fade;
    for (let i = 0; i < n; i++) {
      const g = g0 + ((g1 - g0) * (i + 1)) / n;
      l[i] = flush(l[i]! * g); r[i] = flush(r[i]! * g);
    }
    if (this.fade === 0 && this.pendingMode) {
      this.mode = this.pendingMode; this.pendingMode = null; this.fadeTarget = 1;
      this.hold = this.mode === 'linear' ? LIN_LATENCY : 0;
      this.reset(); this.linDirty = true;
    }
  }

  private detect(s: Slot, l: Float32Array, r: Float32Array, n: number, kl?: Float32Array, kr?: Float32Array): void {
    const b = s.live!;
    const ext = b.dyn.source === 'external' && kl;
    const xl = ext ? kl! : l, xr = ext ? (kr ?? kl!) : r;
    const c = s.det;
    if (s.dirty) designSection(detectorSection(b.type, 2 ** s.q), (2 * Math.PI * Math.min(2 ** s.f, this.sr * 0.45)) / this.sr, 'zero', c, 0);
    const st = s.detS;
    let l1 = st[0]!, l2 = st[1]!, r1 = st[2]!, r2 = st[3]!;
    const b0 = c[0]!, b1 = c[1]!, b2 = c[2]!, a1 = c[3]!, a2 = c[4]!;
    const ec = tcCoef(this.sr, 5);
    let env = s.env;
    const place: Placement = b.place;
    for (let i = 0; i < n; i++) {
      let a: number, d: number;
      const L = xl[i]!, R = xr[i]!;
      switch (place) {
        case 'left': a = L; d = 0; break;
        case 'right': a = R; d = 0; break;
        case 'mid': a = 0.5 * (L + R); d = 0; break;
        case 'side': a = 0.5 * (L - R); d = 0; break;
        default: a = L; d = R;
      }
      const ya = b0 * a + l1; l1 = b1 * a - a1 * ya + l2; l2 = b2 * a - a2 * ya;
      let p = ya * ya;
      if (place === 'stereo') { const yd = b0 * d + r1; r1 = b1 * d - a1 * yd + r2; r2 = b2 * d - a2 * yd; p = Math.max(p, yd * yd); }
      env += (p - env) * ec;
    }
    st[0] = flush(l1); st[1] = flush(l2); st[2] = flush(r1); st[3] = flush(r2);
    s.env = flush(env);
    // RMS of a sine is peak/sqrt2; report dBFS relative to a full-scale sine (so a 0 dBFS sine reads 0).
    const level = 10 * Math.log10(2 * env + 1e-24);
    this.meter.level[b.id] = level;
    const target = dynamicGain(level, b.dyn);
    // Attack when moving away from 0, release when coming back.
    const away = Math.abs(target) > Math.abs(s.dyn);
    const k = tcCoef(this.sr, away ? b.dyn.attack : b.dyn.release, n);
    s.dyn += (target - s.dyn) * k;
    // Redesign once the move since the last design is over 0.02 dB (inaudible steps, far less work).
    if (Math.abs(s.dyn - s.designedDyn) > 0.02) s.dirty = true;
  }

  private tick(s: Slot, n: number, mode: PhaseMode): void {
    if (!s.live) return;
    const b = s.band ?? s.live;
    // A structural change waits for silence.
    const structural = s.band && (s.band.type !== s.live.type || s.band.slope !== s.live.slope || s.band.place !== s.live.place);
    const wetGoal = structural || s.removing ? 0 : s.wetTarget;
    const w0 = s.wet;
    if (s.wet !== wetGoal) {
      const step = this.fadeStep * 0.75;
      s.wet = wetGoal > s.wet ? Math.min(wetGoal, s.wet + step) : Math.max(wetGoal, s.wet - step);
      this.linDirty = true;
    }
    if (s.wet === 0 && w0 === 0) {
      if (s.removing) { this.free(s); this.linDirty = true; return; }
      if (structural && s.band) { s.live = cloneBand(s.band); s.cas.clear(); s.dirty = true; this.linDirty = true; }
    }
    // Glides (frequency and Q in octaves, gain in dB).
    const tf = Math.log2(b.freq), tg = b.gain, tq = Math.log2(b.q);
    if (s.f !== tf || s.g !== tg || s.q !== tq) {
      s.f += (tf - s.f) * this.kc; s.g += (tg - s.g) * this.kc; s.q += (tq - s.q) * this.kc;
      if (Math.abs(tf - s.f) < 1e-5) s.f = tf;
      if (Math.abs(tg - s.g) < 1e-4) s.g = tg;
      if (Math.abs(tq - s.q) < 1e-5) s.q = tq;
      s.dirty = true;
    }
    if (s.live && !structural) { s.live.dyn = b.dyn; s.live.on = b.on; }
    if (s.dirty) {
      if (mode !== 'linear') {
        s.cas.count = designBand({ type: s.live.type, freq: 2 ** s.f, q: 2 ** s.q, slope: s.live.slope }, s.g + s.dyn, this.sr, mode, s.cas.c);
        s.designedDyn = s.dyn;
      }
      this.linDirty = true;
      s.dirty = false;
    }
  }

  private runIir(l: Float32Array, r: Float32Array, n: number): void {
    let anyMs = false;
    for (const s of this.slots) {
      if (!s.live || s.wet === 0 && s.wetTarget === 0 && !s.removing) continue;
      const p = s.live.place;
      if (p === 'mid' || p === 'side') { anyMs = true; continue; }
      this.runSlot(s, l, r, n, p === 'left' ? 1 : p === 'right' ? 2 : 0);
    }
    if (!anyMs) return;
    const M = this.ms, S = this.ss;
    for (let i = 0; i < n; i++) { M[i] = 0.5 * (l[i]! + r[i]!); S[i] = 0.5 * (l[i]! - r[i]!); }
    const m = M.subarray(0, n), sd = S.subarray(0, n);
    for (const s of this.slots) {
      if (!s.live) continue;
      const p = s.live.place;
      if (p === 'mid') this.runSlot(s, m, null, n, 1);
      else if (p === 'side') this.runSlot(s, sd, null, n, 1);
    }
    for (let i = 0; i < n; i++) { l[i] = m[i]! + sd[i]!; r[i] = m[i]! - sd[i]!; }
  }

  /** Run one band with its wet fade: out = dry + wet * (filtered - dry). */
  private runSlot(s: Slot, x: Float32Array, y: Float32Array | null, n: number, side: 0 | 1 | 2): void {
    if (s.wet === 1 && !s.removing && s.wetTarget === 1) { s.cas.run(x, y, n, side); return; }
    if (s.wet === 0 && s.wetTarget === 0 && !s.removing) return;
    const dl = this.dl, dr = this.dr;
    for (let i = 0; i < n; i++) { dl[i] = x[i]!; if (y) dr[i] = y[i]!; }
    s.cas.run(x, y, n, side);
    const w = s.wet;
    for (let i = 0; i < n; i++) {
      if (side !== 2) x[i] = dl[i]! + w * (x[i]! - dl[i]!);
      if (y && side !== 1) y[i] = dr[i]! + w * (y[i]! - dr[i]!);
    }
  }

  private runLinear(l: Float32Array, r: Float32Array, n: number): void {
    if (this.linDirty && this.lin.untilHop < n) {
      // Rebuild only when a band moved more than 0.02 dB or a glide/fade is under way.
      let changed = false;
      for (let i = 0; i < MAX_BANDS; i++) {
        const s = this.slots[i]!;
        const g = s.live ? s.g + s.dyn + s.wet * 1000 + s.f * 100 + s.q * 10 : 0;
        if (Math.abs(g - this.linGains[i]!) > 0.02) { changed = true; this.linGains[i] = g; }
      }
      if (changed || !this.linBuilt) { this.lin.setMatrix(this.matrix()); this.linBuilt = true; }
      this.linDirty = false;
    }
    this.lin.process(l, r, n);
  }
  private linBuilt = false;

  /** The 2x2 zero-phase matrix of the whole EQ on the kernel's bins (see linear.ts). */
  matrix(): Matrix {
    const K = LIN_TAPS / 2 + 1;
    const hl = new Float64Array(K).fill(1), hr = new Float64Array(K).fill(1), hm = new Float64Array(K).fill(1), hs = new Float64Array(K).fill(1);
    let ms = false;
    for (const s of this.slots) {
      if (!s.live || s.wet === 0) continue;
      const b = s.live, w = s.wet, f = 2 ** s.f, q = 2 ** s.q, g = s.g + s.dyn;
      const target = b.place === 'left' ? [hl] : b.place === 'right' ? [hr] : b.place === 'mid' ? [hm] : b.place === 'side' ? [hs] : [hl, hr];
      if (b.place === 'mid' || b.place === 'side') ms = true;
      const secs = sections(b.type, g, q, b.slope);
      for (let k = 0; k < K; k++) {
        const x = (k * this.sr) / LIN_TAPS / f;
        let p = 1;
        for (const sc of secs) p *= analogPower(sc, x);
        const m = 1 + w * (Math.sqrt(p) - 1);
        for (const t of target) t[k] = t[k]! * m;
      }
    }
    if (!ms) return { ll: hl, rr: hr, lr: null, rl: null };
    const ll = new Float64Array(K), rr = new Float64Array(K), lr = new Float64Array(K), rl = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      const p = 0.5 * (hm[k]! + hs[k]!), q = 0.5 * (hm[k]! - hs[k]!);
      ll[k] = p * hl[k]!; lr[k] = q * hr[k]!; rl[k] = q * hl[k]!; rr[k] = p * hr[k]!;
    }
    return { ll, rr, lr, rl };
  }
}
