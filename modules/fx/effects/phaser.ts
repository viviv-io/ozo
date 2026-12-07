// Flanger and phaser in one. Phaser: a chain of first-order allpass stages swept by an LFO and summed with the input,
// so notches move through the spectrum (4, 6, 8 or 12 stages; all 12 always run and the chosen tap is crossfaded, so
// changing stages never clicks). Flanger: a short swept delay summed with the input (a moving comb). Through-zero:
// the swept delay crosses a fixed reference delay, so the comb passes through zero (this mode adds the reference delay
// as latency). Rate in Hz or synced to the tempo; feedback either polarity, at most 95% and soft-clipped in the loop.
// Output is the summed (notched) signal, so it already contains the input; the rack's mix thins the effect.
import { type EffectDef, type EffectDsp, DelayLine, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, Smoother, flush, smoothers, snapAll } from '../core';
import { Glide, softClip } from './glide';

export const PHASER_MODES = ['Flanger', 'Phaser', 'Through-zero'] as const;
export const PHASER_SYNC = ['Off', ...SYNC_LABELS] as const;
export const PHASER_STAGES = ['4', '6', '8', '12'] as const;
const STAGE_COUNTS = [4, 6, 8, 12] as const;

export const PHASER_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Phaser', min: 0, max: 2, step: 1, default: 1, options: PHASER_MODES },
  { id: 'rate', label: 'Rate', group: 'Phaser', min: 0.02, max: 10, step: 0.01, default: 0.4, unit: 'Hz', curve: 'log' },
  { id: 'sync', label: 'Sync', group: 'Phaser', min: 0, max: PHASER_SYNC.length - 1, step: 1, default: 0, options: PHASER_SYNC },
  { id: 'depth', label: 'Depth', group: 'Phaser', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'feedback', label: 'Feedback', group: 'Phaser', min: -0.95, max: 0.95, step: 0.01, default: 0.3 },
  { id: 'stages', label: 'Stages', group: 'Phaser', min: 0, max: 3, step: 1, default: 0, options: PHASER_STAGES },
  { id: 'phase', label: 'Stereo phase', group: 'Phaser', min: 0, max: 180, step: 1, default: 90, unit: '°' },
  { id: 'centre', label: 'Centre', group: 'Phaser', min: 100, max: 4000, step: 1, default: 800, unit: 'Hz', curve: 'log' },
];

const TAU = 2 * Math.PI;
/** Phaser sweep: +-2 octaves around the centre at depth 1. Flanger: +-1.5 octaves of delay. */
const PH_OCT = 2, FL_OCT = 1.5;
/** Feedback never goes past this, whatever the param says. */
const FB_LIMIT = 0.95;

/** One side: 12 allpass states, a delay line for the flanger modes, and the last outputs for feedback. */
class Side {
  ap = new Float64Array(12);
  phFb = 0;
  line: DelayLine;
  constructor(maxSamples: number) { this.line = new DelayLine(maxSamples); }
  clear(): void { this.ap.fill(0); this.phFb = 0; this.line.clear(); }
}

class PhaserDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private bpm = 120;
  private phase = 0;
  private sides: [Side, Side];
  private wMode: Smoother[]; private wStage: Smoother[];
  private logCentre: Glide; private depth: Glide; private offset: Glide;
  private readonly sr: number;

  constructor(sr: number) {
    this.sr = sr;
    this.s = smoothers(sr, PHASER_PARAMS);
    const max = Math.ceil(0.04 * sr) + 8; // 40 ms: covers 10 ms * 2^1.5 plus the through-zero reference
    this.sides = [new Side(max), new Side(max)];
    this.wMode = [0, 1, 2].map((k) => new Smoother(sr, k === 1 ? 1 : 0, 40));
    this.wStage = [0, 1, 2, 3].map((k) => new Smoother(sr, k === 0 ? 1 : 0, 40));
    this.logCentre = new Glide(sr, Math.log2(800), 200);
    this.depth = new Glide(sr, 0.7, 200);
    this.offset = new Glide(sr, 0.25, 200);
    this.retarget();
  }

  setParam(id: string, v: number): void { this.s[id]?.set(v); this.retarget(); }
  setTempo(bpm: number): void { if (bpm > 0 && Number.isFinite(bpm)) this.bpm = bpm; }

  private retarget(): void {
    const mode = Math.round(this.s.mode!.goal), st = Math.round(this.s.stages!.goal);
    this.wMode.forEach((w, k) => w.set(k === mode ? 1 : 0));
    this.wStage.forEach((w, k) => w.set(k === st ? 1 : 0));
    this.logCentre.set(Math.log2(this.s.centre!.goal));
    this.depth.set(this.s.depth!.goal);
    this.offset.set(this.s.phase!.goal / 360);
  }

  /** LFO rate in Hz: free, or one cycle per synced note length. */
  private rateHz(): number {
    const sync = Math.round(this.s.sync!.goal);
    return sync > 0 ? this.bpm / 60 / SYNC_DIVISIONS[sync - 1]!.beats : this.s.rate!.value;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s, sr = this.sr, msToS = sr / 1000;
    const fbS = s.feedback!, rate = s.rate!;
    const [wF, wP, wT] = this.wMode as [Smoother, Smoother, Smoother];
    const ws = this.wStage;
    const nyq = 0.45 * sr;
    for (let i = 0; i < n; i++) {
      rate.next();
      const hz = this.rateHz();
      const fb = Math.max(-FB_LIMIT, Math.min(FB_LIMIT, fbS.next()));
      const lc = this.logCentre.next(), dep = this.depth.next(), off = this.offset.next();
      const mF = wF.next(), mP = wP.next(), mT = wT.next();
      const g4 = ws[0]!.next(), g6 = ws[1]!.next(), g8 = ws[2]!.next(), g12 = ws[3]!.next();
      const centre = 2 ** lc;
      for (let c = 0; c < 2; c++) {
        const side = this.sides[c]!;
        const x = c === 0 ? l[i]! : r[i]!;
        const lfo = Math.sin(TAU * (this.phase + (c === 0 ? 0 : off)));
        let y = 0;

        if (mP > 1e-6) {
          // All stages share one swept corner frequency; the chosen stage count's tap is the output.
          const fc = Math.min(nyq, Math.max(20, centre * 2 ** (dep * PH_OCT * lfo)));
          const t = Math.tan((Math.PI * fc) / sr), a = (t - 1) / (t + 1);
          const ap = side.ap;
          let v = x + fb * softClip(side.phFb), tap = 0;
          for (let k = 0; k < 12; k++) {
            const o = a * v + ap[k]!;
            ap[k] = flush(v - a * o);
            v = o;
            if (k === 3) tap += g4 * v; else if (k === 5) tap += g6 * v; else if (k === 7) tap += g8 * v; else if (k === 11) tap += g12 * v;
          }
          side.phFb = tap;
          y += mP * 0.5 * (x + tap);
        } else if (side.phFb !== 0) side.ap.fill(0), side.phFb = 0;

        let lineFb = 0;
        if (mF > 1e-6 || mT > 1e-6) {
          const baseMs = 1000 / centre;
          if (mF > 1e-6) {
            const d = Math.max(2, baseMs * 2 ** (dep * FL_OCT * lfo) * msToS);
            const v = side.line.readCubic(d);
            y += mF * 0.5 * (x + v);
            lineFb += mF * v;
          }
          if (mT > 1e-6) {
            // Reference at the base delay; the swept tap crosses it (through zero) at depth 1.
            const ref = baseMs * msToS + 2;
            const v = side.line.readCubic(Math.max(2, ref + dep * (ref - 2) * lfo));
            const dry = side.line.readCubic(ref);
            y += mT * 0.5 * (dry + v);
            lineFb += mT * v;
          }
        }
        side.line.write(flush(x + fb * softClip(lineFb)));
        if (c === 0) l[i] = y; else r[i] = y;
      }
      this.phase += hz / sr; if (this.phase >= 1) this.phase -= 1;
    }
  }

  snap(): void {
    snapAll(this.s); this.retarget();
    for (const w of [...this.wMode, ...this.wStage]) w.setNow(w.goal);
    this.logCentre.snap(); this.depth.snap(); this.offset.snap();
  }

  reset(): void { this.sides[0].clear(); this.sides[1].clear(); this.phase = 0; }
}

export const PHASER: EffectDef = {
  type: 'phaser', name: 'Phaser', line: 'Phaser (4 to 12 stages), flanger and through-zero flanger, free or synced.',
  params: PHASER_PARAMS, tail: 1, create: (sr) => new PhaserDsp(sr),
};
