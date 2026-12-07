// balab: the demo master chain's DSP, one AudioWorklet module with no imports (portable: copied byte-identical into
// every site that plays a demo; see README.md and balab.sums). Two processors:
//
//   balab-master   input trim (the loudness follower steers it) -> glue compressor -> lookahead true-peak limiter
//                  -> safety soft clip. Reports meters through its port when asked.
//   balab-meter    pass-through meter: true peak (4x oversampled), sample peak, overs, BS.1770 loudness (M, S, I),
//                  and a click counter. For measuring any point in a graph (tests, the pre-master check).
//
// Every DSP piece is an exported class too, so `bun test` runs the exact code the browser runs.
//
// The limiter is the shape of kerek's (modules/fx/effects/dynamics.ts): the gain each step needs goes through a
// sliding minimum (hold), a release, then two moving averages in series (a triangular average) while the audio waits
// in a delay as long as the average. Every value averaged is at most what the oldest sample needs, so the output
// never passes the ceiling. balab adds 4x oversampled peak detection (inter-sample peaks), a soft knee, a release
// that slows down when the limiting is sustained, and a soft clip after it as a last net.

/** Bumped with every change to the DSP; hosts that vendor a built engine check it (viviv-site). */
export const BALAB_VERSION = 'balab-1.0.0';

const LOG10E20 = 20 / Math.LN10;
export const dbToLin = (d) => Math.exp(d / LOG10E20);
export const linToDb = (x) => (x > 1e-12 ? Math.log(x) * LOG10E20 : -240);

// ---- 4x true-peak interpolator ------------------------------------------------------------------------------------
// 64 taps, Kaiser-windowed sinc (beta 6), split into 4 phases of 16. Each phase's DC gain is normalised to 1. Step n
// reads the waveform between samples n-8 and n-7 (the filter's delay is 7.875 samples). It reads flat to about
// 0.42 fs; the master low-passes its input there (inaudible: 18.5 kHz at 44.1, 20 kHz at 48) so nothing hides above.
const TAPS = 16;
export const TP_DELAY = 8;
function kaiserI0(x) { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }
export const TP_PHASES = (() => {
  const N = 64, L = 4, beta = 6, c = (N - 1) / 2, ph = [];
  for (let p = 0; p < L; p++) ph.push(new Float64Array(TAPS));
  for (let n = 0; n < N; n++) {
    const t = (n - c) / L, sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    const r = (n - c) / c, w = kaiserI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / kaiserI0(beta);
    ph[n % L][Math.floor(n / L)] = sinc * w;
  }
  for (const h of ph) { let s = 0; for (const v of h) s += v; for (let i = 0; i < TAPS; i++) h[i] /= s; }
  return ph;
})();

/** The most any in-between value can exceed the largest nearby sample by (sum of |taps| of the worst phase). */
export const TP_BOUND = Math.max(...TP_PHASES.map((h) => h.reduce((s, v) => s + Math.abs(v), 0)));

export class TruePeak {
  constructor(channels = 2) { this.hist = []; for (let c = 0; c < channels; c++) this.hist.push(new Float64Array(TAPS * 2)); this.pos = 0; }
  /** Push one sample per channel (call push for every channel, then step()). Returns the largest |value| between the
   *  previous few samples, over the 4 phases. */
  push(ch, x) { this.write(ch, x); return this.read(ch); }
  /** Store a sample without interpolating (cheap); read() interpolates the history as it stands. */
  write(ch, x) { const h = this.hist[ch], p = this.pos; h[p] = x; h[p + TAPS] = x; }
  read(ch) {
    const h = this.hist[ch], p = this.pos; // mirrored ring: h[p + TAPS - j] is the sample j steps ago
    let m = 0;
    for (let k = 0; k < 4; k++) {
      const f = TP_PHASES[k]; let y = 0;
      // newest sample at p, older at p-1 ... ; ring index (p - j + TAPS) % TAPS == (p + TAPS - j) in the mirrored copy
      for (let j = 0; j < TAPS; j++) y += f[j] * h[p + TAPS - j];
      const a = y < 0 ? -y : y; if (a > m) m = a;
    }
    return m;
  }
  step() { this.pos = (this.pos + 1) % TAPS; }
  reset() { for (const h of this.hist) h.fill(0); }
}

// ---- K-weighting and loudness (ITU-R BS.1770-4) --------------------------------------------------------------------
export class KWeight {
  constructor(fs, channels = 2) {
    let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    let K = Math.tan(Math.PI * f0 / fs);
    const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416, a0 = 1 + K / Q + K * K;
    this.s1 = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / fs);
    const d = 1 + K / Q + K * K;
    this.s2 = [1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d];
    this.z = []; for (let c = 0; c < channels; c++) this.z.push(new Float64Array(4));
  }
  /** One sample through both stages (transposed direct form II). */
  run(ch, x) {
    const z = this.z[ch], a = this.s1, b = this.s2;
    const y1 = a[0] * x + z[0]; z[0] = a[1] * x - a[3] * y1 + z[1]; z[1] = a[2] * x - a[4] * y1;
    const y2 = b[0] * y1 + z[2]; z[2] = b[1] * y1 - b[3] * y2 + z[3]; z[3] = b[2] * y1 - b[4] * y2;
    return y2;
  }
  flush() { for (const z of this.z) for (let i = 0; i < 4; i++) if (Math.abs(z[i]) < 1e-30) z[i] = 0; }
}

export const lufsOf = (meanSquare) => (meanSquare > 1e-15 ? -0.691 + 10 * Math.log10(meanSquare) : -150);

/** Loudness from K-weighted squares: 100 ms sub-blocks, momentary (400 ms), short-term (3 s), integrated (gated,
 *  from a 0.1 dB histogram of 400 ms blocks with 75% overlap, so memory stays fixed however long it runs). */
export class Loudness {
  constructor(fs) {
    this.sub = Math.round(fs / 10); this.n = 0; this.acc = 0;
    this.ring = new Float64Array(30); this.count = 0; this.head = 0;
    this.hist = new Float64Array(800); this.histPow = new Float64Array(800); // -70 .. +10 LUFS
  }
  /** Add one sample's summed (over channels) K-weighted square. Returns true when a 100 ms sub-block completed. */
  add(sq) {
    this.acc += sq;
    if (++this.n < this.sub) return false;
    this.ring[this.head] = this.acc / this.n; this.head = (this.head + 1) % 30; this.count++;
    this.acc = 0; this.n = 0;
    if (this.count >= 4) {
      const p = this.mean(4), l = lufsOf(p);
      if (l > -70) { const i = Math.min(799, Math.floor((l + 70) * 10)); this.hist[i]++; this.histPow[i] += p; }
    }
    return true;
  }
  mean(k) { k = Math.min(k, this.count, 30); if (!k) return 0; let s = 0; for (let i = 1; i <= k; i++) s += this.ring[(this.head - i + 30) % 30]; return s / k; }
  get momentary() { return this.count >= 4 ? lufsOf(this.mean(4)) : -150; }
  get shortTerm() { return this.count >= 1 ? lufsOf(this.mean(30)) : -150; }
  get integrated() {
    let n = 0, s = 0;
    for (let i = 0; i < 800; i++) { n += this.hist[i]; s += this.histPow[i]; }
    if (!n) return -150;
    const rel = lufsOf(s / n) - 10, from = Math.max(0, Math.ceil((rel + 70) * 10));
    n = 0; s = 0; for (let i = from; i < 800; i++) { n += this.hist[i]; s += this.histPow[i]; }
    return n ? lufsOf(s / n) : -150;
  }
  reset() { this.n = 0; this.acc = 0; this.ring.fill(0); this.count = 0; this.head = 0; this.hist.fill(0); this.histPow.fill(0); }
}

// ---- Meter (pass-through) ------------------------------------------------------------------------------------------
export class MeterDsp {
  constructor(fs, channels = 2) {
    this.fs = fs; this.ch = channels; this.k = new KWeight(fs, channels); this.tp = new TruePeak(channels); this.loud = new Loudness(fs);
    this.prev = new Float64Array(channels); this.quiet = new Float64Array(channels);
    this.quietCoef = Math.exp(-1 / (0.01 * fs));
    this.reset();
  }
  reset() { this.tpMax = 0; this.peakMax = 0; this.overs = 0; this.clicks = 0; this.tpWin = 0; this.loud.reset(); this.seconds = 0; this.samples = 0; }
  /** chans: arrays of samples (1 or more; a mono input is metered once). */
  process(chans, n) {
    const C = Math.min(chans.length, this.ch);
    for (let i = 0; i < n; i++) {
      let sq = 0, tp = 0;
      for (let c = 0; c < C; c++) {
        const x = chans[c][i], a = x < 0 ? -x : x;
        if (a > this.peakMax) this.peakMax = a;
        if (a > 1) this.overs++;
        const t = this.tp.push(c, x); if (t > tp) tp = t; if (a > tp) tp = a;
        const y = this.k.run(c, x); sq += y * y;
        // A click: a jump of more than 0.05 while the last 10 ms were below -40 dBFS RMS.
        const d = x - this.prev[c]; this.prev[c] = x;
        if ((d > 0.05 || d < -0.05) && this.quiet[c] < 1e-4) this.clicks++;
        this.quiet[c] = this.quietCoef * this.quiet[c] + (1 - this.quietCoef) * x * x;
      }
      this.tp.step();
      if (tp > this.tpMax) this.tpMax = tp;
      if (tp > this.tpWin) this.tpWin = tp;
      this.loud.add(sq);
    }
    this.samples += n; this.seconds = this.samples / this.fs;
    this.k.flush();
  }
  report() {
    const r = { tp: linToDb(this.tpMax), tpWin: linToDb(this.tpWin), peak: linToDb(this.peakMax), overs: this.overs, clicks: this.clicks,
      m: this.loud.momentary, s: this.loud.shortTerm, i: this.loud.integrated, seconds: this.seconds };
    this.tpWin = 0;
    return r;
  }
}

// ---- Band limit -----------------------------------------------------------------------------------------------------
/** 4th-order Butterworth low-pass (two biquads), per channel. */
export class Lowpass4 {
  constructor(fs, fc, channels = 2) {
    this.c = [0.5411961, 1.3065630].map((q) => {
      const w = 2 * Math.PI * fc / fs, cs = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      return [(1 - cs) / 2 / a0, (1 - cs) / a0, (1 - cs) / 2 / a0, -2 * cs / a0, (1 - al) / a0];
    });
    this.z = []; for (let ch = 0; ch < channels; ch++) this.z.push(new Float64Array(4));
  }
  run(ch, x) {
    const z = this.z[ch], a = this.c[0], b = this.c[1];
    const y1 = a[0] * x + z[0]; z[0] = a[1] * x - a[3] * y1 + z[1]; z[1] = a[2] * x - a[4] * y1;
    const y2 = b[0] * y1 + z[2]; z[2] = b[1] * y1 - b[3] * y2 + z[3]; z[3] = b[2] * y1 - b[4] * y2;
    return y2;
  }
  flush() { for (const z of this.z) for (let i = 0; i < 4; i++) if (Math.abs(z[i]) < 1e-30) z[i] = 0; }
}

// ---- Glue compressor ---------------------------------------------------------------------------------------------
// Slow attack, RMS detector through a 100 Hz high-pass (the kick doesn't pump it), gentle ratio, wide knee, and at
// most a few dB of reduction. Its threshold sits a few dB over the loudness target, so it only leans on the loud bits.
export class Glue {
  constructor(fs, o = {}) {
    this.fs = fs; this.ratio = o.ratio ?? 2; this.knee = o.knee ?? 8; this.maxGr = o.maxGr ?? 5; this.threshold = o.threshold ?? -14;
    this.hpA = Math.exp(-2 * Math.PI * 100 / fs); this.hx = new Float64Array(2); this.hy = new Float64Array(2);
    this.env = 0; this.envC = 1 - Math.exp(-1 / (0.03 * fs));
    this.att = 1 - Math.exp(-1 / (0.03 * fs)); this.rel = 1 - Math.exp(-1 / (0.35 * fs));
    this.gr = 0; this.gain = 1; this.tick = 0;
  }
  /** Feed one stereo sample's detector input; returns the gain to apply (updated every 8 samples). */
  step(l, r) {
    const a = this.hpA;
    const yl = a * (this.hy[0] + l - this.hx[0]); this.hx[0] = l; this.hy[0] = yl;
    const yr = a * (this.hy[1] + r - this.hx[1]); this.hx[1] = r; this.hy[1] = yr;
    this.env += ((yl * yl + yr * yr) * 0.5 - this.env) * this.envC;
    if ((++this.tick & 7) === 0) {
      const over = 10 * Math.log10(this.env + 1e-20) - this.threshold, k = this.knee, s = 1 - 1 / this.ratio;
      let want = over <= -k / 2 ? 0 : over >= k / 2 ? s * over : s * (over + k / 2) ** 2 / (2 * k);
      if (want > this.maxGr) want = this.maxGr;
      // attack/release per 8 samples
      const c = want > this.gr ? this.att : this.rel;
      this.gr += (want - this.gr) * (1 - (1 - c) ** 8);
      this.gain = dbToLin(-this.gr);
    }
    return this.gain;
  }
  flush() { for (let i = 0; i < 2; i++) { if (Math.abs(this.hy[i]) < 1e-30) this.hy[i] = 0; } }
}

// ---- Lookahead true-peak limiter ---------------------------------------------------------------------------------
export class Limiter {
  /** ceilingDb: the most any (inter-sample) peak may reach. lookMs: 3 to 5. */
  constructor(fs, o = {}) {
    this.fs = fs; this.ch = 2;
    this.setCeiling(o.ceiling ?? -1.5, o.knee ?? 2);
    const W = (this.W = Math.max(8, Math.round(((o.lookMs ?? 4) / 1000) * fs)));
    // The interpolator reports step n's in-between peaks TP_DELAY steps late: the hold and the delay cover that.
    this.H = W + TP_DELAY + 2; this.D = W + TP_DELAY - 1;
    this.W1 = Math.ceil(W / 2); this.W2 = W - this.W1 + 1;
    this.delay = [new Float64Array(this.D + 1), new Float64Array(this.D + 1)]; this.dPos = 0;
    this.tp = new TruePeak(2);
    // sliding-minimum deque
    const cap = this.H + 2; this.qv = new Float64Array(cap); this.qi = new Float64Array(cap); this.qh = 0; this.qt = 0; this.qn = 0; this.cap = cap; this.i = 0;
    this.b1 = new Float64Array(this.W1).fill(1); this.b2 = new Float64Array(this.W2).fill(1); this.s1 = this.W1; this.s2 = this.W2; this.p1 = 0; this.p2 = 0;
    this.state = 1; this.grSlow = 0; this.relC = 0; this.tick = 0; this.setRelease(60);
    this.grMax = 0; this.gain = 1; this.hot = 0;
  }
  get latency() { return this.D; }
  setCeiling(db, knee = this.kneeDb ?? 2) {
    this.ceilDb = db; this.kneeDb = knee; this.kneeLin = dbToLin(db - knee);
  }
  setRelease(ms) { this.relC = 1 - Math.exp(-1 / ((ms / 1000) * this.fs)); }
  need(p) {
    if (p <= this.kneeLin) return 1;
    const pd = linToDb(p), c = this.ceilDb, k = this.kneeDb;
    const gr = pd >= c + k ? pd - c : (pd - c + k) ** 2 / (4 * k);
    return dbToLin(-gr);
  }
  /** One stereo sample in, one out (written to out[0], out[1]); returns the gain applied. */
  run(l, r, out) {
    // detect
    let p = l < 0 ? -l : l; const ar = r < 0 ? -r : r; if (ar > p) p = ar;
    // Interpolate only while a sample within the interpolator's reach could put a peak near the knee.
    this.tp.write(0, l); this.tp.write(1, r);
    if (p * TP_BOUND > this.kneeLin) this.hot = TAPS + 1;
    if (this.hot > 0) { this.hot--; const tl = this.tp.read(0), tr = this.tp.read(1); if (tl > p) p = tl; if (tr > p) p = tr; }
    this.tp.step();
    const g = this.need(p);
    // sliding minimum over H steps
    const i = this.i++;
    while (this.qn && this.qv[(this.qt - 1 + this.cap) % this.cap] >= g) { this.qt = (this.qt - 1 + this.cap) % this.cap; this.qn--; }
    this.qv[this.qt] = g; this.qi[this.qt] = i; this.qt = (this.qt + 1) % this.cap; this.qn++;
    while (this.qi[this.qh] <= i - this.H) { this.qh = (this.qh + 1) % this.cap; this.qn--; }
    const held = this.qv[this.qh];
    // release: down at once, back up smoothly
    this.state = held < this.state ? held : this.state + (held - this.state) * this.relC;
    // triangular average
    this.s1 += this.state - this.b1[this.p1]; this.b1[this.p1] = this.state; this.p1 = (this.p1 + 1) % this.W1;
    const a1 = this.s1 / this.W1;
    this.s2 += a1 - this.b2[this.p2]; this.b2[this.p2] = a1; this.p2 = (this.p2 + 1) % this.W2;
    let gain = this.s2 / this.W2; if (gain > 1) gain = 1;
    // adaptive release: sustained limiting (a slow average of the reduction) slows the release down
    if ((++this.tick & 31) === 0) {
      const grDb = -linToDb(this.state);
      this.grSlow += (grDb - this.grSlow) * (1 - Math.exp(-32 / this.fs));
      const s = Math.min(1, Math.max(0, this.grSlow / 4));
      this.setRelease(40 + 460 * s);
      if ((this.tick & 4095) === 0) { this.s1 = 0; for (const v of this.b1) this.s1 += v; this.s2 = 0; for (const v of this.b2) this.s2 += v; }
    }
    // delay
    const dl = this.delay[0], dr = this.delay[1], q = this.dPos, n = this.D + 1;
    dl[q] = l; dr[q] = r; const o = (q + 1) % n; this.dPos = o;
    out[0] = dl[o] * gain; out[1] = dr[o] * gain;
    this.gain = gain; const gr = -linToDb(gain); if (gr > this.grMax) this.grMax = gr;
    return gain;
  }
}

// ---- Safety soft clip ---------------------------------------------------------------------------------------------
// Straight up to `start`, then a tanh knee that flattens out at `ceil`. The limiter keeps samples under `start`,
// so this only ever touches float rounding or a fault; it counts every time it acts.
export function softClip(x, start, ceil) {
  const a = x < 0 ? -x : x;
  if (a <= start) return x;
  const y = start + (ceil - start) * Math.tanh((a - start) / (ceil - start));
  return x < 0 ? -y : y;
}

// ---- The master -----------------------------------------------------------------------------------------------------
export const DEFAULTS = { target: -16, ceiling: -1, trim: 0, glue: true, follow: true, minGain: -24, maxGain: 18, lookMs: 4 };

export class BalabDsp {
  constructor(fs, o = {}) {
    this.fs = fs; this.o = { ...DEFAULTS, ...o };
    // The limiter aims half a dB under the ceiling: margin for the interpolator and for gain moving between samples.
    this.lim = new Limiter(fs, { ceiling: this.o.ceiling - 0.5, lookMs: this.o.lookMs });
    this.glue = new Glue(fs, { threshold: this.o.target + 3 });
    this.kw = new KWeight(fs, 2); this.loud = new Loudness(fs);
    this.lp = new Lowpass4(fs, Math.min(20000, 0.42 * fs));
    this.inMeter = { peak: 0, overs: 0 };
    this.out = new MeterDsp(fs, 2); this.metering = false;
    this.gainDb = this.o.trim; this.gainLin = dbToLin(this.gainDb); this.gainC = 1 - Math.exp(-1 / (0.05 * fs));
    this.clipStart = dbToLin(this.o.ceiling - 0.4); this.clipCeil = dbToLin(this.o.ceiling); this.clips = 0;
    this.o2 = [0, 0]; this.subs = 0; this.bypass = false;
  }
  get latency() { return this.lim.latency; }
  set(p) {
    if (p.target != null) { this.o.target = p.target; this.glue.threshold = p.target + 3; }
    if (p.ceiling != null) { this.o.ceiling = p.ceiling; this.lim.setCeiling(p.ceiling - 0.5); this.clipStart = dbToLin(p.ceiling - 0.4); this.clipCeil = dbToLin(p.ceiling); }
    if (p.trim != null) { this.o.trim = p.trim; this.gainDb = p.trim; }
    if (p.glue != null) this.o.glue = !!p.glue;
    if (p.follow != null) this.o.follow = !!p.follow;
    if (p.bypass != null) this.bypass = !!p.bypass;
  }
  /** The loudness follower, every 100 ms: steer the input gain so the short-term loudness at the limiter's input
   *  sits on the target. Slow (about a 4 s time constant, at most 1 dB/s up and 3 dB/s down), frozen in quiet
   *  passages and silence, so it never pumps. */
  follow() {
    if (!this.o.follow || this.loud.count < 10) return;
    const s = lufsOf(this.loud.mean(30));
    if (s < this.o.target - 24) return;
    const e = this.o.target - s;
    let step = e * 0.025;
    const up = 0.1, down = 0.3;
    if (step > up) step = up; if (step < -down) step = -down;
    this.gainDb = Math.min(this.o.maxGain, Math.max(this.o.minGain, this.gainDb + step));
  }
  process(inp, out, n) {
    const L = inp[0], R = inp[1] ?? inp[0], OL = out[0], OR = out[1] ?? out[0];
    if (!L) { for (let i = 0; i < n; i++) { OL[i] = 0; if (OR !== OL) OR[i] = 0; } return; }
    const target = dbToLin(this.gainDb), gc = this.gainC, o2 = this.o2, glueOn = this.o.glue;
    let g = this.gainLin;
    for (let i = 0; i < n; i++) {
      let l = L[i], r = R[i];
      const al = l < 0 ? -l : l, ar = r < 0 ? -r : r, m = al > ar ? al : ar;
      if (m > this.inMeter.peak) this.inMeter.peak = m;
      if (m > 1) this.inMeter.overs++;
      if (this.bypass) { OL[i] = l; if (OR !== OL) OR[i] = r; continue; }
      g += (target - g) * gc;
      l *= g; r *= g;
      l = this.lp.run(0, l); r = this.lp.run(1, r);
      if (glueOn) { const gg = this.glue.step(l, r); l *= gg; r *= gg; }
      const kl = this.kw.run(0, l), kr = this.kw.run(1, r);
      if (this.loud.add(kl * kl + kr * kr)) this.subs++;
      this.lim.run(l, r, o2);
      let yl = o2[0], yr = o2[1];
      const cl = yl < 0 ? -yl : yl, cr = yr < 0 ? -yr : yr;
      if (cl > this.clipStart) { yl = softClip(yl, this.clipStart, this.clipCeil); this.clips++; }
      if (cr > this.clipStart) { yr = softClip(yr, this.clipStart, this.clipCeil); this.clips++; }
      OL[i] = yl; if (OR !== OL) OR[i] = yr;
    }
    this.gainLin = g;
    while (this.subs > 0) { this.subs--; this.follow(); }
    this.kw.flush(); this.glue.flush(); this.lp.flush();
    if (this.metering) this.out.process(OR !== OL ? [OL, OR] : [OL], n);
  }
  report() {
    return { ...this.out.report(), inPeak: linToDb(this.inMeter.peak), inOvers: this.inMeter.overs, gain: this.gainDb,
      pre: lufsOf(this.loud.mean(30)), gr: -linToDb(this.lim.gain), grMax: this.lim.grMax, glue: this.glue.gr, clips: this.clips, latency: this.latency };
  }
  resetMeters() { this.out.reset(); this.inMeter.peak = 0; this.inMeter.overs = 0; this.lim.grMax = 0; this.clips = 0; }
}

// ---- AudioWorklet registration (only inside an AudioWorkletGlobalScope) --------------------------------------------
if (typeof registerProcessor === 'function') {
  const every = (fs) => Math.round(fs / 10 / 128); // reports about 10 times a second
  registerProcessor('balab-master', class extends AudioWorkletProcessor {
    constructor(opt) {
      super(); this.version = BALAB_VERSION;
      this.dsp = new BalabDsp(sampleRate, opt.processorOptions ?? {}); this.n = 0; this.every = every(sampleRate);
      this.port.onmessage = (e) => {
        const d = e.data ?? {};
        if (d.type === 'set') this.dsp.set(d);
        else if (d.type === 'meter') this.dsp.metering = !!d.on;
        else if (d.type === 'reset') this.dsp.resetMeters();
      };
    }
    process(inputs, outputs) {
      const out = outputs[0]; const n = out[0].length;
      this.dsp.process(inputs[0] ?? [], out, n);
      if (this.dsp.metering && ++this.n >= this.every) { this.n = 0; this.port.postMessage({ type: 'meter', ...this.dsp.report() }); }
      return true;
    }
  });
  registerProcessor('balab-meter', class extends AudioWorkletProcessor {
    constructor() {
      super(); this.dsp = new MeterDsp(sampleRate, 2); this.n = 0; this.every = every(sampleRate);
      this.port.onmessage = (e) => { if (e.data?.type === 'reset') this.dsp.reset(); };
    }
    process(inputs, outputs) {
      const inp = inputs[0] ?? [], out = outputs[0];
      for (let c = 0; c < out.length; c++) if (inp[c]) out[c].set(inp[c]); else if (inp[0]) out[c].set(inp[0]);
      if (inp.length) this.dsp.process(inp, inp[0].length);
      if (++this.n >= this.every) { this.n = 0; this.port.postMessage({ type: 'meter', ...this.dsp.report() }); }
      return true;
    }
  });
}
