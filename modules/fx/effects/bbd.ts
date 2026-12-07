// Bucket-brigade delay: a model of an analog BBD chip, not a clean digital line. The chip has a fixed number of
// stages (buckets) and is clocked at clock = stages / (2 * time), so the delay time is set by the clock, never by
// moving a read point. The bucket line runs at that clock rate: every clock tick takes one sample of the (low-passed)
// input, the oldest bucket comes out, and the host rate is resampled in and out of the tick stream. Because of that:
//   - bandwidth follows the clock: the anti-alias filter before the chip and the reconstruction filter after it track
//     the clock, so longer times (slower clocks) and more stages at a fixed time sound darker;
//   - at long times the clock drops into the audio band, so a little aliasing and clock whine get through on purpose;
//   - a time change glides the clock, which bends the pitch like the real thing (no crossfade);
//   - the modulation (triangle or sine LFO) wobbles the clock for chorus, flanging and vibrato.
// Around the chip sits a compander: a 2:1 (in dB) compressor before it and a 1:2 expander after it, each following an
// average-rectified envelope (about 10 ms, like the classic compander chips). The chip adds a low hiss inside the
// line, which the expander pumps with the signal; the expander tracks slightly off, so it breathes a little.
// Feedback runs from after the expander back to before the compressor, through a DC blocker and a soft saturator, so
// it can self-oscillate (feedback above 1) and stay bounded, and every repeat passes the chip's filters again and gets
// darker. Older chips (the age control) lose a little level per stage, which also tames runaway at long settings.
// Output is fully wet (echoes only); the rack does dry/wet.
import { type EffectDef, type EffectDsp, DcBlock, type ParamSpec, SYNC_DIVISIONS, Smoother, dbToGain, flush, smoothers, snapAll } from '../core';
import { BUTTER4_Q, Rng, Svf } from './crushkit';
import { DELAY_SYNC } from './delay';
import { Glide, softClip } from './glide';

/** Stage counts offered: the sizes BBD chips came in. */
export const BBD_STAGES = [512, 1024, 2048, 4096] as const;
export const BBD_STAGE_LABELS = BBD_STAGES.map(String);
export const BBD_SHAPES = ['Triangle', 'Sine'] as const;

export const BBD_PARAMS: readonly ParamSpec[] = [
  { id: 'time', label: 'Time', group: 'Delay', min: 1, max: 2000, step: 0.1, default: 300, unit: 'ms', curve: 'log' },
  { id: 'sync', label: 'Sync', group: 'Delay', min: 0, max: DELAY_SYNC.length - 1, step: 1, default: 0, options: DELAY_SYNC },
  { id: 'stages', label: 'Stages', group: 'Chip', min: 0, max: BBD_STAGES.length - 1, step: 1, default: 3, options: BBD_STAGE_LABELS },
  { id: 'feedback', label: 'Feedback', group: 'Feedback', min: 0, max: 1.2, step: 0.01, default: 0.35 },
  { id: 'modRate', label: 'Mod rate', group: 'Modulation', min: 0.05, max: 10, step: 0.01, default: 0.5, unit: 'Hz', curve: 'log' },
  { id: 'modDepth', label: 'Mod depth', group: 'Modulation', min: 0, max: 1, step: 0.01, default: 0.1 },
  { id: 'modShape', label: 'Mod shape', group: 'Modulation', min: 0, max: BBD_SHAPES.length - 1, step: 1, default: 0, options: BBD_SHAPES },
  { id: 'age', label: 'Tone / age', group: 'Chip', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'noise', label: 'Noise', group: 'Chip', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'compander', label: 'Compander', group: 'Chip', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'On'] },
  { id: 'pingpong', label: 'Ping-pong', group: 'Stereo', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'spread', label: 'Spread', group: 'Stereo', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 6, step: 0.1, default: 0, unit: 'dB' },
];

/** Longest time the clock can be slowed to (1 bar at 40 BPM); longer synced times are clamped. */
const MAX_S = 6;
/** Bucket ring size: holds the most ticks any chip delays by (4096 stages = 2048 output ticks), plus slack. */
const RING = 4096, MASK = RING - 1;
/** Fastest clock, as a multiple of the host rate (16 ticks per host sample at most). Sets each chip's shortest time. */
const MAX_TICKS_PER_SAMPLE = 16;
/** Filter cutoff as a fraction of the clock: 0.35 for a new chip down to 0.18 at full age (tolerates some aliasing). */
const cutRatio = (age: number): number => 0.35 - 0.17 * age;
/** Highest cutoff the chip filters reach, however fast the clock. */
const MAX_CUT_HZ = 16000;
/**
 * DC group delay of the two 4-pole Butterworth filters (anti-alias plus reconstruction), in cycles of their cutoff:
 * a 2-pole section delays by 1 / (Q * w0), so two sections at Q 0.5412 and 1.3066 give 2.613 / w0 each.
 */
const FILTER_DELAY = (2 * (1 / BUTTER4_Q[0] + 1 / BUTTER4_Q[1])) / (2 * Math.PI);
/** Compander: unity-gain reference level and envelope time (average rectifier, about 10 ms like the classic chips). */
const REF = 0.3, ENV_MS = 10;
/** Compressor and expander gain limits (+20 dB up, +12 dB of expansion). */
const MAX_COMP = 10, MAX_EXP = 4;

/** Soft saturation for the bucket charge and the loop: linear to 0.6, then bends smoothly to a ceiling of 1. */
function sat(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.6) return x;
  const y = 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4);
  return x < 0 ? -y : y;
}

/** One bucket-brigade chip: a ring of buckets clocked at `inc` ticks per host sample. */
class Chip {
  private readonly ring = new Float32Array(RING);
  private w = 0; private ph = 0; private xPrev = 0; private o0 = 0; private o1 = 0;
  /** Flips every tick: the two-phase clock that leaks into the output. */
  parity = 1;

  /**
   * Push one host sample `x`; returns the chip output at this host instant. Each tick inside this sample stores the
   * input at the tick's exact time (linear between host samples) and passes the bucket `d` ticks old to the output,
   * which is read between the last two ticks (first-order hold, one tick of extra delay).
   */
  step(x: number, inc: number, d: number): number {
    const ph0 = this.ph;
    let ph = ph0 + inc;
    if (ph >= 1) {
      const xp = this.xPrev, dx = x - xp, inv = 1 / inc, ring = this.ring;
      let k = 1;
      while (ph >= 1) {
        ring[this.w] = sat(xp + dx * ((k - ph0) * inv));
        this.o0 = this.o1; this.o1 = ring[(this.w - d) & MASK]!;
        this.w = (this.w + 1) & MASK;
        ph -= 1; k++; this.parity = -this.parity;
      }
    }
    this.ph = ph; this.xPrev = x;
    return this.o0 + (this.o1 - this.o0) * ph;
  }

  clear(): void { this.ring.fill(0); this.w = 0; this.ph = 0; this.xPrev = 0; this.o0 = 0; this.o1 = 0; this.parity = 1; }
}

/** One side: compressor, anti-alias filter, chip, hiss, reconstruction filter, expander. */
class Side {
  readonly chip = new Chip();
  readonly aa: Svf[]; readonly rec: Svf[];
  readonly dc: DcBlock;
  envC = 0; envE = 0; back = 0;
  constructor(sr: number) {
    this.aa = [new Svf(sr, 8000, BUTTER4_Q[0]), new Svf(sr, 8000, BUTTER4_Q[1])];
    this.rec = [new Svf(sr, 8000, BUTTER4_Q[0]), new Svf(sr, 8000, BUTTER4_Q[1])];
    this.dc = new DcBlock(sr);
  }
  setCut(hz: number): void {
    this.aa[0]!.setHz(hz, BUTTER4_Q[0]); this.aa[1]!.setHz(hz, BUTTER4_Q[1]);
    this.rec[0]!.setHz(hz, BUTTER4_Q[0]); this.rec[1]!.setHz(hz, BUTTER4_Q[1]);
  }
  clear(): void {
    this.chip.clear(); for (const f of [...this.aa, ...this.rec]) f.clear(); this.dc.clear();
    this.envC = 0; this.envE = 0; this.back = 0;
  }
}

class BbdDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private bpm = 120;
  private stagesIdx = 3; private pendingStages = -1;
  /** Ducks the output while the chip is swapped for one with another stage count. */
  private duck: Smoother;
  private tL: Glide; private tR: Glide;
  private L: Side; private R: Side;
  private lfoPh = 0;
  private rng = new Rng(0x6bbd);
  private readonly sr: number;
  private readonly envCoef: number;
  private cutCount = 0;

  constructor(sr: number) {
    this.sr = sr;
    this.s = smoothers(sr, BBD_PARAMS);
    this.s.pingpong!.setTime(sr, 60); this.s.compander!.setTime(sr, 60); this.s.modShape!.setTime(sr, 60);
    this.duck = new Smoother(sr, 1, 8);
    // The clock glides: about 250 ms to settle, so a time change bends the pitch.
    this.tL = new Glide(sr, 300, 250); this.tR = new Glide(sr, 300, 250);
    this.L = new Side(sr); this.R = new Side(sr);
    this.envCoef = 1 - Math.exp(-1000 / (ENV_MS * sr));
    this.retime();
  }

  setParam(id: string, v: number): void {
    if (id === 'stages') {
      const k = Math.max(0, Math.min(BBD_STAGES.length - 1, Math.round(v)));
      if (k !== this.stagesIdx) { this.pendingStages = k; this.duck.set(0); }
      return;
    }
    this.s[id]?.set(v);
    if (id === 'time' || id === 'sync' || id === 'spread') this.retime();
  }

  setTempo(bpm: number): void { if (bpm > 0 && Number.isFinite(bpm)) { this.bpm = bpm; this.retime(); } }

  private retime(): void {
    const sync = Math.round(this.s.sync!.goal);
    const left = Math.min(MAX_S * 1000, sync > 0 ? SYNC_DIVISIONS[sync - 1]!.beats * 60000 / this.bpm : this.s.time!.goal);
    this.tL.set(left); this.tR.set(Math.min(MAX_S * 1000, left * (1 + 0.06 * this.s.spread!.goal)));
  }

  /**
   * Clock in ticks per host sample for a total delay of `ms`, so the echo lands on the set time: the chip delays by
   * d + 1 ticks (buckets plus the output hold), and the filters add FILTER_DELAY cycles of their cutoff.
   */
  private clockFor(ms: number, d: number, ratio: number): { inc: number; cut: number } {
    const sr = this.sr, t = Math.max(1e-4, ms / 1000);
    const capCut = Math.min(MAX_CUT_HZ, 0.45 * sr);
    let f = (d + 1 + FILTER_DELAY / ratio) / t;
    let cut = ratio * f;
    if (cut > capCut) { cut = capCut; f = (d + 1) / Math.max(1e-5, t - FILTER_DELAY / capCut); }
    const fMax = MAX_TICKS_PER_SAMPLE * sr;
    if (f > fMax) f = fMax;
    return { inc: f / sr, cut: Math.min(cut, ratio * f, capCut) };
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s, sr = this.sr, ec = this.envCoef, L = this.L, R = this.R, rng = this.rng;
    const fb = s.feedback!, pp = s.pingpong!, rate = s.modRate!, depth = s.modDepth!, shape = s.modShape!;
    const age = s.age!, nz = s.noise!, cmp = s.compander!, spread = s.spread!, outDb = s.output!;
    const stages = BBD_STAGES[this.stagesIdx]!, d = stages / 2;
    for (let i = 0; i < n; i++) {
      // A pending stage change waits until the output has ducked, then swaps the chip and fades back in.
      if (this.pendingStages >= 0 && this.duck.value < 1e-3) {
        this.stagesIdx = this.pendingStages; this.pendingStages = -1;
        L.chip.clear(); R.chip.clear(); this.duck.set(1);
        this.process(l.subarray(i), r.subarray(i), n - i);
        return;
      }
      const g = fb.next(), p = pp.next(), a = age.next(), nAmt = nz.next(), cm = cmp.next(), sp = spread.next();
      const dep = depth.next(), sh = shape.next(), hz = rate.next(), og = dbToGain(outDb.next()) * this.duck.next();

      // Modulation: a triangle/sine blend wobbling the delay time (and so the clock), up to 8 ms or 0.9 of the time.
      const tri = (ph: number): number => (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph);
      const lfo = (ph: number): number => tri(ph) + (Math.sin(2 * Math.PI * ph) - tri(ph)) * sh;
      let phR = this.lfoPh + 0.5 * sp; if (phR >= 1) phR -= 1;
      const tl = this.tL.next(), tr = this.tR.next(), dd = dep * dep;
      const msL = tl + dd * Math.min(8, 0.9 * tl) * lfo(this.lfoPh);
      const msR = tr + dd * Math.min(8, 0.9 * tr) * lfo(phR);
      this.lfoPh += hz / sr; if (this.lfoPh >= 1) this.lfoPh -= 1;

      const ratio = cutRatio(a);
      const cl = this.clockFor(msL, d, ratio), cr = this.clockFor(msR, d, ratio);
      // Retune the chip filters every 8 samples (cheap, and far finer than the clock moves).
      if ((this.cutCount++ & 7) === 0) { L.setCut(cl.cut); R.setCut(cr.cut); }

      // Chip character from age: hiss level, clock whine at slow clocks, per-stage level loss, expander mistracking.
      const hiss = nAmt * (0.002 + 0.004 * a);
      const lossGain = dbToGain(-6 * a * a * (stages / 4096));
      const mistrack = 1.03 + 0.04 * a;

      // Input and ping-pong routing (the input goes in on the left only; the repeats cross sides).
      const xl = l[i]!, xr = r[i]!, mono = 0.5 * (xl + xr);
      const inL = xl + (mono - xl) * p, inR = xr * (1 - p);
      const backL = L.back + (R.back - L.back) * p, backR = R.back + (L.back - R.back) * p;

      const yl = this.side(L, sat(inL + g * backL), cl.inc, d, cm, ec, hiss, lossGain, mistrack, rng);
      const yr = this.side(R, sat(inR + g * backR), cr.inc, d, cm, ec, hiss, lossGain, mistrack, rng);
      l[i] = softClip(yl * og); r[i] = softClip(yr * og);
    }
  }

  /** One side through compressor, chip and expander; stores the feedback tap and returns the echo. */
  private side(S: Side, x: number, inc: number, d: number, cm: number, ec: number, hiss: number, loss: number,
    mistrack: number, rng: Rng): number {
    // Compressor: gain = sqrt(REF / envelope), so levels in dB are halved around REF.
    S.envC += (Math.abs(x) - S.envC) * ec;
    const gc = Math.min(MAX_COMP, Math.sqrt(REF / Math.max(S.envC, 1e-6)));
    let u = x * (1 + (gc - 1) * cm);
    u = S.aa[1]!.lp(S.aa[0]!.lp(u));
    let v = S.chip.step(u, inc, d);
    // Hiss inside the line, and a little two-phase clock leaking through once the clock is slow (under ~20 kHz).
    const clockHz = inc * this.sr;
    const whine = clockHz < 20000 ? 0.0004 * hiss / 0.006 * (1 - clockHz / 20000) : 0;
    v += hiss * rng.tri() * 2.45 + whine * S.chip.parity;
    v = S.rec[1]!.lp(S.rec[0]!.lp(v)) * loss;
    // Expander: gain = (envelope / REF) ^ mistrack, the inverse of the compressor give or take a little.
    S.envE += (Math.abs(v) - S.envE) * ec * 0.85;
    const ge = Math.min(MAX_EXP, (S.envE / REF) ** mistrack);
    const y = S.dc.run(v * (1 + (ge - 1) * cm));
    S.back = flush(y);
    return y;
  }

  snap(): void {
    snapAll(this.s); this.retime(); this.tL.snap(); this.tR.snap();
    if (this.pendingStages >= 0) { this.stagesIdx = this.pendingStages; this.pendingStages = -1; }
    this.duck.setNow(1);
    this.cutCount = 0;
  }

  reset(): void {
    this.L.clear(); this.R.clear(); this.lfoPh = 0; this.rng.seed(0x6bbd); this.cutCount = 0;
  }
}

const syncIdx = (label: string): number => DELAY_SYNC.indexOf(label as (typeof DELAY_SYNC)[number]);

/** Starting points for the BBD's classic jobs. Values are only the params that differ from the defaults. */
export const BBD_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Thick chorus', why: 'A short, wobbling double that thickens pads, guitars and keys; mix it in at about half.',
    values: { time: 7, stages: 1, feedback: 0, modRate: 0.6, modDepth: 0.45, modShape: 0, age: 0.15, noise: 0.2, spread: 1 } },
  { name: 'Jet sweep', why: 'A slow flanger sweep with resonance from feedback; set the rack mix near half so the comb shows.',
    values: { time: 1.5, stages: 0, feedback: 0.7, modRate: 0.15, modDepth: 0.85, modShape: 1, age: 0.1, noise: 0.15 } },
  { name: 'Warble', why: 'Pitch vibrato with no dry signal, for a seasick lead or a worn-tape feel; run the rack fully wet.',
    values: { time: 4, stages: 0, feedback: 0, modRate: 5.5, modDepth: 0.55, modShape: 1, age: 0.2, noise: 0.15 } },
  { name: 'Slapback', why: 'One quick, warm repeat behind a vocal or guitar, like a small room bouncing back.',
    values: { time: 110, stages: 2, feedback: 0.1, modDepth: 0.05, age: 0.2 } },
  { name: 'Long dark echo', why: 'Long repeats that get murkier each time round, sitting behind the mix without fighting it.',
    values: { time: 650, stages: 3, feedback: 0.55, modRate: 0.4, modDepth: 0.15, age: 0.6, noise: 0.4 } },
  { name: 'Bouncing echo', why: 'Eighth-note repeats that hop between left and right, for width on a sparse part.',
    values: { sync: syncIdx('1/8'), stages: 3, feedback: 0.5, pingpong: 1, modDepth: 0.08, age: 0.35 } },
  { name: 'Runaway dub', why: 'Feedback past the edge so the echo feeds itself into a bounded howl; pull feedback down to let it die.',
    values: { time: 420, stages: 3, feedback: 1.12, modRate: 0.3, modDepth: 0.2, age: 0.4, noise: 0.35 } },
];

export const BBD: EffectDef = {
  type: 'bbd', name: 'Bucket delay', line: "wobow's bucket-brigade delay: clock-tracked darkness, compander hiss, chorus wobble, bounded runaway.",
  params: BBD_PARAMS, tail: 16, create: (sr) => new BbdDsp(sr),
};
