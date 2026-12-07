// Multi-tap delay: four taps off one delay line, each with its own time (free in ms, or a note value when Sync is
// on), level, pan, a one-pole filter and a pitch shift. The taps' sum feeds back into the line.
//
// Pitch: each tap reads the line through two heads whose extra delay ramps across a 40 ms window, half a window
// apart, crossfaded with sin^2/cos^2 (each head is silent at the moment it jumps back). The ramp speed sets the
// pitch ratio. At 0 semitones the tap reads the line directly (no comb); between 0 and half a semitone the two
// paths blend.
//
// Feedback is the taps' sum divided by the sum of their levels, so the loop gain can't pass `feedback` (< 1) however
// many taps are up; it is DC-blocked and soft-clipped before going back in. For long tap times the per-pass gain is
// also capped so a loop never rings longer than MAX_RING (20 s) to -60 dB.
import { DcBlock, DelayLine, type EffectDef, type EffectDsp, OnePole, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, Smoother, smoothers, snapAll } from '../core';

export const TAPS = 4;
/** Longest a feedback loop may ring (to -60 dB), in seconds: feedback is capped per pass for long loop times. */
export const MAX_RING = 20;
/** Highest per-pass loop gain for a loop of `sec` seconds so it falls 60 dB within MAX_RING. */
export const ringCap = (sec: number): number => 10 ** ((-3 * sec) / MAX_RING);
const MAX_SEC = 4;
const PITCH_WIN_MS = 40;

const DEF_TAPS = [
  { ms: 125, div: 2, level: 0.8, pan: -0.6, cutoff: 12000 },
  { ms: 250, div: 5, level: 0.6, pan: 0.6, cutoff: 8000 },
  { ms: 375, div: 6, level: 0.45, pan: -0.3, cutoff: 5000 },
  { ms: 500, div: 8, level: 0.3, pan: 0.3, cutoff: 3000 },
];

export const MULTITAP_PARAMS: readonly ParamSpec[] = [
  { id: 'sync', label: 'Sync', group: 'Multitap', min: 0, max: 1, step: 1, default: 0, options: ['Free', 'Sync'] },
  { id: 'filter', label: 'Filter', group: 'Multitap', min: 0, max: 1, step: 1, default: 0, options: ['Low-pass', 'High-pass'] },
  { id: 'feedback', label: 'Feedback', group: 'Multitap', min: 0, max: 0.8, step: 0.01, default: 0.3 },
  ...DEF_TAPS.flatMap((t, k): ParamSpec[] => {
    const g = `Tap ${k + 1}`, p = `t${k + 1}.`;
    return [
      { id: `${p}time`, label: 'Time', group: g, min: 1, max: 2000, step: 0.1, default: t.ms, unit: 'ms', curve: 'log' },
      { id: `${p}div`, label: 'Note', group: g, min: 0, max: SYNC_LABELS.length - 1, step: 1, default: t.div, options: SYNC_LABELS },
      { id: `${p}level`, label: 'Level', group: g, min: 0, max: 1, step: 0.01, default: t.level },
      { id: `${p}pan`, label: 'Pan', group: g, min: -1, max: 1, step: 0.01, default: t.pan },
      { id: `${p}cutoff`, label: 'Cutoff', group: g, min: 20, max: 20000, step: 1, default: t.cutoff, unit: 'Hz', curve: 'log' },
      { id: `${p}pitch`, label: 'Pitch', group: g, min: -12, max: 12, step: 0.01, default: 0, unit: 'st' },
    ];
  }),
];

class Tap {
  readonly delay: Smoother;       // samples
  readonly level: Smoother;
  readonly pan: Smoother;
  readonly cutoff: Smoother;
  readonly pitch: Smoother;       // semitones
  readonly filt: OnePole;
  phase = 0;                      // 0..1 across the pitch window
  constructor(sr: number, s: Record<string, Smoother>, k: number) {
    const p = `t${k + 1}.`;
    this.delay = new Smoother(sr, (DEF_TAPS[k]!.ms / 1000) * sr, 120);
    this.level = s[`${p}level`]!; this.pan = s[`${p}pan`]!; this.cutoff = s[`${p}cutoff`]!; this.pitch = s[`${p}pitch`]!;
    this.filt = new OnePole(sr, DEF_TAPS[k]!.cutoff);
  }
}

class MultitapDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private line: DelayLine;
  private taps: Tap[];
  private dc: DcBlock;
  private bpm = 120;
  private readonly win: number;
  private readonly maxD: number;
  private readonly raw: Record<string, number> = {};

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, MULTITAP_PARAMS);
    this.s.filter!.setTime(sr, 40);
    for (const p of MULTITAP_PARAMS) this.raw[p.id] = p.default;
    this.win = (PITCH_WIN_MS / 1000) * sr;
    this.maxD = MAX_SEC * sr;
    this.line = new DelayLine(this.maxD + this.win + 8);
    this.taps = Array.from({ length: TAPS }, (_, k) => new Tap(sr, this.s, k));
    this.dc = new DcBlock(sr);
  }

  private retime(): void {
    const sync = this.raw.sync! >= 0.5;
    this.taps.forEach((t, k) => {
      const p = `t${k + 1}.`;
      const sec = sync ? (SYNC_DIVISIONS[Math.round(this.raw[`${p}div`]!)]!.beats * 60) / this.bpm : this.raw[`${p}time`]! / 1000;
      t.delay.set(Math.min(this.maxD, Math.max(1, sec * this.sr)));
    });
  }

  setParam(id: string, v: number): void {
    this.raw[id] = v;
    this.s[id]?.set(v);
    if (id === 'sync' || id.endsWith('.time') || id.endsWith('.div')) this.retime();
  }
  setTempo(bpm: number): void { this.bpm = Math.max(20, Math.min(400, bpm)); this.retime(); }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { line, taps, win } = this;
    const fb = this.s.feedback!, mode = this.s.filter!;
    // Cap the loop gain by the longest sounding tap, so long delays at high feedback still die within MAX_RING.
    let longest = 0;
    for (const t of taps) if (t.level.goal > 0 || t.level.value > 0) longest = Math.max(longest, t.delay.value, t.delay.goal);
    const cap = ringCap(longest / this.sr);
    for (let i = 0; i < n; i++) {
      const hp = mode.next(), f = Math.min(fb.next(), cap);
      let outL = 0, outR = 0, sum = 0, levels = 0;
      for (let k = 0; k < TAPS; k++) {
        const t = taps[k]!;
        const d = t.delay.next(), lv = t.level.next(), pn = t.pan.next(), st = t.pitch.next(), fc = t.cutoff.next();
        if ((i & 7) === 0) t.filt.setHz(fc); // filter coefficient at control rate; the cutoff itself glides per sample
        // Direct read, and the two-head pitched read when the tap is shifted.
        let x = line.read(d);
        const amt = Math.min(1, Math.abs(st) * 2);
        if (amt > 0) {
          const ratio = 2 ** (st / 12);
          t.phase += (1 - ratio) / win;
          t.phase -= Math.floor(t.phase);
          const pb = t.phase + 0.5 - (t.phase >= 0.5 ? 1 : 0);
          const base = Math.max(1, d - win * 0.5);
          const ga = Math.sin(Math.PI * t.phase) ** 2, gb = 1 - ga;
          const shifted = ga * line.readCubic(base + t.phase * win) + gb * line.readCubic(base + pb * win);
          x += (shifted - x) * amt;
        } else t.phase = 0;
        const lp = t.filt.lp(x);
        const y = (lp + (x - 2 * lp) * hp) * lv; // hp = 0: low-pass, 1: high-pass (x - lp), crossfaded
        sum += y; levels += lv;
        outL += y * Math.sqrt(0.5 * (1 - pn)); outR += y * Math.sqrt(0.5 * (1 + pn)); // equal-power pan
      }
      const back = Math.tanh(this.dc.run((f * sum) / Math.max(1, levels)));
      line.write(0.5 * (l[i]! + r[i]!) + back);
      l[i] = outL; r[i] = outR;
    }
  }

  snap(): void { snapAll(this.s); for (const t of this.taps) t.delay.setNow(t.delay.goal); }
  reset(): void { this.line.clear(); this.dc.clear(); for (const t of this.taps) { t.filt.clear(); t.phase = 0; } }
}

export const MULTITAP: EffectDef = {
  type: 'multitap', name: 'Multitap', line: 'Four panned delay taps, each with its own time, filter and pitch, feeding back together.',
  params: MULTITAP_PARAMS, tail: MAX_RING, create: (sr) => new MultitapDsp(sr),
};
