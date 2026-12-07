// Dynamics: a feed-forward compressor and a lookahead brickwall limiter.
//
// Compressor: the detector reads each side through a high-pass (so the low end doesn't pump the mix), blends the
// sides by the stereo link, and works in dB: a static curve (threshold, ratio, quadratic soft knee) gives the target
// gain reduction, which an attack/release one-pole follows. Makeup (manual or automatic) and a parallel mix inside.
//
// Limiter: the gain each sample needs (ceiling / peak) goes through a sliding minimum over the lookahead window, a
// release (instant down, exponential back up) and then two moving averages in series whose lengths add up to the same
// window (a triangular average: the gain moves in smooth curves, not straight ramps with corners), while the audio is
// delayed by the window. Every value in that average is at most the need of the oldest sample in the window, which
// is the one being output, so the output peak can never pass the ceiling (sample peak). A final clamp is a safety
// net for float rounding only; the tests count how often it acts (never).
import { type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush, smoothCoef } from '../core';
import { Duck } from './drive';
import { Svf } from './filter';

// ---- Compressor ----------------------------------------------------------------------------------------------------
export const COMPRESSOR_PARAMS: readonly ParamSpec[] = [
  { id: 'threshold', label: 'Threshold', group: 'Compressor', min: -60, max: 0, step: 0.1, default: -18, unit: 'dB' },
  { id: 'ratio', label: 'Ratio', group: 'Compressor', min: 1, max: 20, step: 0.01, default: 4, unit: ':1', curve: 'log' },
  { id: 'knee', label: 'Knee', group: 'Compressor', min: 0, max: 24, step: 0.1, default: 6, unit: 'dB' },
  { id: 'attack', label: 'Attack', group: 'Compressor', min: 0.1, max: 100, step: 0.1, default: 10, unit: 'ms', curve: 'log' },
  { id: 'release', label: 'Release', group: 'Compressor', min: 10, max: 2000, step: 1, default: 150, unit: 'ms', curve: 'log' },
  { id: 'makeup', label: 'Makeup', group: 'Output', min: 0, max: 18, step: 0.1, default: 0, unit: 'dB' },
  { id: 'autoMakeup', label: 'Auto makeup', group: 'Output', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'link', label: 'Stereo link', group: 'Detector', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'scHp', label: 'Sidechain HP', group: 'Detector', min: 20, max: 500, step: 1, default: 20, unit: 'Hz', curve: 'log' },
  { id: 'mix', label: 'Mix', group: 'Output', min: 0, max: 1, step: 0.01, default: 1 },
];

/**
 * Static curve: gain reduction in dB (>= 0) for a detector level in dB. Below the knee nothing; inside it a quadratic
 * that meets both straight lines with matching slope; above it the ratio line.
 */
export function gainReduction(levelDb: number, thr: number, ratio: number, knee: number): number {
  const over = levelDb - thr, slope = 1 - 1 / ratio;
  if (knee > 0 && Math.abs(over) <= knee / 2) { const z = over + knee / 2; return (slope * z * z) / (2 * knee); }
  return over > 0 ? over * slope : 0;
}

const DB = 20 / Math.LN10; // 20*log10(x) = DB * ln(x)

class CompressorDsp implements EffectDsp {
  private readonly sThr: Smoother; private readonly sRatio: Smoother; private readonly sKnee: Smoother;
  private readonly sMakeup: Smoother; private readonly sLink: Smoother; private readonly sMix: Smoother;
  private readonly sHp: Smoother;
  private atk: number; private rel: number;
  private autoMakeup = 0; private makeupDb = 0; private thrDb = -18; private ratioV = 4;
  private grL = 0; private grR = 0;
  private readonly hpL = new Svf(); private readonly hpR = new Svf();
  private hpG = 0; private hpCount = 0;

  constructor(private readonly sr: number) {
    this.sThr = new Smoother(sr, -18); this.sRatio = new Smoother(sr, 4); this.sKnee = new Smoother(sr, 6);
    this.sMakeup = new Smoother(sr, 1); this.sLink = new Smoother(sr, 1); this.sMix = new Smoother(sr, 1);
    this.sHp = new Smoother(sr, Math.log2(20));
    this.atk = smoothCoef(sr, 10); this.rel = smoothCoef(sr, 150);
  }
  private updateMakeup(): void {
    // Auto makeup gives back half the reduction a full-scale signal would get: louder, without jumping to 0 dBFS.
    const auto = this.autoMakeup ? gainReduction(0, this.thrDb, this.ratioV, 0) / 2 : 0;
    this.sMakeup.set(dbToGain(this.makeupDb + auto));
  }
  setParam(id: string, v: number): void {
    switch (id) {
      case 'threshold': this.thrDb = v; this.sThr.set(v); this.updateMakeup(); break;
      case 'ratio': this.ratioV = v; this.sRatio.set(v); this.updateMakeup(); break;
      case 'knee': this.sKnee.set(v); break;
      // Attack and release are times, not levels: a new value only changes how fast the next move goes.
      case 'attack': this.atk = smoothCoef(this.sr, v); break;
      case 'release': this.rel = smoothCoef(this.sr, v); break;
      case 'makeup': this.makeupDb = v; this.updateMakeup(); break;
      case 'autoMakeup': this.autoMakeup = v; this.updateMakeup(); break;
      case 'link': this.sLink.set(v); break;
      case 'scHp': this.sHp.set(Math.log2(v)); break;
      case 'mix': this.sMix.set(v); break;
    }
  }
  process(l: Float32Array, r: Float32Array, n: number): void {
    const hl = this.hpL, hr = this.hpR;
    for (let i = 0; i < n; i++) {
      const hpOct = this.sHp.next();
      if (--this.hpCount <= 0) { this.hpG = Math.tan((Math.PI * 2 ** hpOct) / this.sr); this.hpCount = 16; }
      const a = l[i]!, b = r[i]!;
      hl.tick(a, this.hpG, Math.SQRT2); hr.tick(b, this.hpG, Math.SQRT2);
      const da = Math.abs(hl.hp), db = Math.abs(hr.hp);
      const link = this.sLink.next(), m = Math.max(da, db);
      const la = DB * Math.log(link * m + (1 - link) * da + 1e-10);
      const lb = DB * Math.log(link * m + (1 - link) * db + 1e-10);
      const thr = this.sThr.next(), ratio = this.sRatio.next(), knee = this.sKnee.next();
      const ta = gainReduction(la, thr, ratio, knee), tb = gainReduction(lb, thr, ratio, knee);
      this.grL = flush(this.grL + (ta - this.grL) * (ta > this.grL ? this.atk : this.rel));
      this.grR = flush(this.grR + (tb - this.grR) * (tb > this.grR ? this.atk : this.rel));
      const mk = this.sMakeup.next(), mix = this.sMix.next();
      const ga = Math.exp(-this.grL / DB) * mk, gb = Math.exp(-this.grR / DB) * mk;
      l[i] = a * (1 - mix + mix * ga); r[i] = b * (1 - mix + mix * gb);
    }
  }
  snap(): void {
    for (const s of [this.sThr, this.sRatio, this.sKnee, this.sMakeup, this.sLink, this.sMix, this.sHp]) s.setNow(s.goal);
    this.hpCount = 0;
  }
  reset(): void { this.grL = 0; this.grR = 0; this.hpL.clear(); this.hpR.clear(); }
  /** For meters and tests: the current gain reduction in dB (left, right). */
  get reduction(): [number, number] { return [this.grL, this.grR]; }
}

export const COMPRESSOR: EffectDef = {
  type: 'compressor', name: 'Compressor', line: 'Feed-forward compressor: soft knee, sidechain high-pass, stereo link, makeup and mix.',
  params: COMPRESSOR_PARAMS, tail: 0, create: (sr) => new CompressorDsp(sr),
};

// ---- Limiter -------------------------------------------------------------------------------------------------------
export const LIMITER_PARAMS: readonly ParamSpec[] = [
  { id: 'input', label: 'Input', group: 'Limiter', min: 0, max: 24, step: 0.1, default: 0, unit: 'dB' },
  { id: 'ceiling', label: 'Ceiling', group: 'Limiter', min: -12, max: 0, step: 0.1, default: -0.3, unit: 'dB' },
  { id: 'release', label: 'Release', group: 'Limiter', min: 1, max: 1000, step: 1, default: 80, unit: 'ms', curve: 'log' },
  { id: 'lookahead', label: 'Lookahead', group: 'Limiter', min: 1.5, max: 5, step: 0.1, default: 3, unit: 'ms' },
];

class LimiterDsp implements EffectDsp {
  private readonly sIn: Smoother; private readonly sCeil: Smoother;
  private rel: number;
  private readonly duck: Duck;
  private readonly cap: number;
  private len = 0; // window length in samples
  private lookMs = 3;
  // Audio delay (len - 1 samples), the window of gains for the moving average, and the sliding-min deque.
  private readonly dl: Float64Array; private readonly dr: Float64Array; private readonly dc: Float64Array;
  private readonly win: Float64Array; private readonly win2: Float64Array;
  private l1 = 1; private l2 = 1; private sum2 = 0;
  /** Samples where the safety clamp changed the output (should stay 0: the gain path alone holds the ceiling). */
  clamped = 0;
  private readonly qIdx: Float64Array; private readonly qVal: Float64Array;
  private qHead = 0; private qTail = 0;
  private t = 0; private sum = 0; private rg = 1; private resync = 0;

  constructor(private readonly sr: number) {
    this.sIn = new Smoother(sr, 1); this.sCeil = new Smoother(sr, dbToGain(-0.3), 50); // slower: a ceiling move is a big gain move
    this.rel = smoothCoef(sr, 80);
    this.duck = new Duck(sr, 4, 0);
    this.cap = Math.ceil((5 * sr) / 1000) + 2;
    this.dl = new Float64Array(this.cap); this.dr = new Float64Array(this.cap); this.dc = new Float64Array(this.cap); this.win = new Float64Array(this.cap); this.win2 = new Float64Array(this.cap);
    this.qIdx = new Float64Array(this.cap + 1); this.qVal = new Float64Array(this.cap + 1);
    this.setLook(3); this.clear();
  }
  private setLook(ms: number): void { this.lookMs = ms; this.len = Math.max(2, Math.min(this.cap - 1, Math.round((ms * this.sr) / 1000)));
    // Two boxes of l1 and l2 samples in series span l1 + l2 - 1 = len samples.
    this.l1 = Math.floor((this.len + 1) / 2); this.l2 = this.len + 1 - this.l1;
  }
  private clear(): void {
    this.dl.fill(0); this.dr.fill(0); this.dc.fill(this.sCeil?.value ?? 1); this.win.fill(1); this.win2.fill(1);
    this.qHead = this.qTail = 0; this.t = 0; this.sum = this.l1; this.sum2 = this.l2; this.rg = 1; this.resync = 0;
  }
  setParam(id: string, v: number): void {
    switch (id) {
      case 'input': this.sIn.set(dbToGain(v)); break;
      case 'ceiling': this.sCeil.set(dbToGain(v)); break;
      case 'release': this.rel = smoothCoef(this.sr, v); break;
      // A new lookahead changes the latency: duck, rebuild the window, come back.
      case 'lookahead': if (v !== this.lookMs) this.duck.request(() => { this.setLook(v); this.clear(); }); break;
    }
  }
  /** Latency in samples (the audio delay). */
  get latency(): number { return this.len - 1; }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const cap = this.cap, qc = cap + 1, L = this.len;
    for (let i = 0; i < n; i++) {
      const g = this.sIn.next(), ceil = this.sCeil.next();
      const a = l[i]! * g, b = r[i]! * g;
      const pk = Math.max(Math.abs(a), Math.abs(b));
      const need = pk > ceil ? ceil / pk : 1;
      const t = this.t;
      // Sliding minimum of `need` over the last L samples (monotonic deque of increasing values).
      while (this.qTail !== this.qHead && this.qVal[(this.qTail - 1 + qc) % qc]! >= need) this.qTail = (this.qTail - 1 + qc) % qc;
      this.qIdx[this.qTail] = t; this.qVal[this.qTail] = need; this.qTail = (this.qTail + 1) % qc;
      while (this.qIdx[this.qHead]! <= t - L) this.qHead = (this.qHead + 1) % qc;
      const h = this.qVal[this.qHead]!;
      // Release: drop at once to the window minimum, recover exponentially.
      this.rg = Math.min(h, this.rg + (1 - this.rg) * this.rel);
      // Two moving averages in series (l1 then l2 samples), spanning the same L samples.
      const L1 = this.l1, L2 = this.l2;
      const w1 = t % L1; this.sum += this.rg - this.win[w1]!; this.win[w1] = this.rg;
      const m1 = this.sum / L1;
      const w2 = t % L2; this.sum2 += m1 - this.win2[w2]!; this.win2[w2] = m1;
      if (++this.resync >= 65536) {
        this.resync = 0; let s = 0, s2 = 0;
        for (let k = 0; k < L1; k++) s += this.win[k]!;
        for (let k = 0; k < L2; k++) s2 += this.win2[k]!;
        this.sum = s; this.sum2 = s2;
      }
      const gain = Math.min(1, this.sum2 / L2);
      // Audio delayed by L - 1 samples: the oldest sample of the window.
      const d = t % cap, rd = (t - (L - 1) + cap * 4) % cap;
      this.dl[d] = a; this.dr[d] = b; this.dc[d] = ceil;
      const oa = this.dl[rd]! * gain, ob = this.dr[rd]! * gain;
      // The ceiling travels with its sample: while the ceiling glides, each sample is held to the value it was
      // measured against (so a falling ceiling is followed L - 1 samples late, never clipped against).
      const lim = this.dc[rd]!;
      const duck = this.duck.next();
      if (Math.abs(oa) > lim * (1 + 1e-9) || Math.abs(ob) > lim * (1 + 1e-9)) this.clamped++;
      l[i] = Math.max(-lim, Math.min(lim, oa)) * duck;
      r[i] = Math.max(-lim, Math.min(lim, ob)) * duck;
      this.t = t + 1;
      if (this.t >= 1e15) this.clear(); // never in practice; keeps the index exact
    }
    this.rg = flush(this.rg);
  }
  snap(): void { this.duck.settle(); this.sIn.setNow(this.sIn.goal); this.sCeil.setNow(this.sCeil.goal); }
  reset(): void { this.duck.settle(); this.clear(); }
}

export const LIMITER: EffectDef = {
  type: 'limiter', name: 'Limiter', line: 'Lookahead brickwall limiter: the output never passes the ceiling.',
  params: LIMITER_PARAMS, tail: 0, create: (sr) => new LimiterDsp(sr),
};
