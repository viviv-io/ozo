// Room: a small reverb with two modes.
//  - Plate: the figure-of-eight tank from Dattorro's 1997 "Effect Design, Part 1" paper, written here from the
//    published topology and delay lengths (given at 29761 Hz and scaled to the sample rate and Size): a band-limited
//    input through four allpass diffusers, then two tank halves feeding each other, each a modulated allpass, a delay,
//    damping, an allpass and a second delay. The output is the paper's seven signed taps per side.
//  - Room: a four-line feedback delay network (orthogonal Hadamard mix) behind two short input diffusers per side,
//    with short line lengths for a small-room density and two lines slowly modulated so it doesn't ring metallic.
// Decay is the RT60 in seconds: each loop's gain is set from its own length so the energy falls 60 dB in that time.
// Damping is a one-pole low-pass inside the loops. Switching mode crossfades the two engines over 60 ms.
import { DelayLine, type EffectDef, type EffectDsp, Lfo, OnePole, type ParamSpec, Smoother, smoothers, snapAll } from '../core';

const PAPER_SR = 29761;
const MAX_PRE_MS = 250;

export const ROOM_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Room', min: 0, max: 1, step: 1, default: 1, options: ['Plate', 'Room'] },
  { id: 'size', label: 'Size', group: 'Room', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'decay', label: 'Decay', group: 'Room', min: 0.2, max: 10, step: 0.01, default: 1.2, unit: 's', curve: 'log' },
  { id: 'damping', label: 'Damping', group: 'Room', min: 0, max: 1, step: 0.01, default: 0.4 },
  { id: 'predelay', label: 'Pre-delay', group: 'Room', min: 0, max: MAX_PRE_MS, step: 0.1, default: 10, unit: 'ms' },
];

/** Damping 0..1 to the loop low-pass corner: 18 kHz (open) down to about 1.1 kHz. */
export const dampHz = (d: number): number => 18000 * 0.06 ** d;
/** Loop gain for a loop of `len` samples so energy falls 60 dB in `rt` seconds. */
export const loopGain = (len: number, rt: number, sr: number): number => 10 ** ((-3 * len) / (rt * sr));

/** Lattice allpass on a fractional delay line; its line can be tapped for outputs. */
class Allpass {
  readonly line: DelayLine;
  constructor(maxSamples: number) { this.line = new DelayLine(maxSamples); }
  run(x: number, d: number, g: number): number {
    const dl = this.line.read(d);
    const v = x + g * dl;
    this.line.write(v);
    return dl - g * v;
  }
  clear(): void { this.line.clear(); }
}

// ---------- Plate (Dattorro tank) ----------

const IN_AP = [142, 107, 379, 277];
const IN_G = [0.75, 0.75, 0.625, 0.625];
// Tank half A: mod allpass, delay, allpass, delay. Half B the same.
const A = { ap1: 672, d1: 4453, ap2: 1800, d2: 3720 };
const B = { ap1: 908, d1: 4217, ap2: 2656, d2: 3163 };
const EXCURSION = 16;
type TapSrc = 'Ad1' | 'Aap2' | 'Ad2' | 'Bd1' | 'Bap2' | 'Bd2';
const TAPS_L: [TapSrc, number, number][] = [['Bd1', 266, 1], ['Bd1', 2974, 1], ['Bap2', 1913, -1], ['Bd2', 1996, 1], ['Ad1', 1990, -1], ['Aap2', 187, -1], ['Ad2', 1066, -1]];
const TAPS_R: [TapSrc, number, number][] = [['Ad1', 353, 1], ['Ad1', 3627, 1], ['Aap2', 1228, -1], ['Ad2', 2673, 1], ['Bd1', 2111, -1], ['Bap2', 335, -1], ['Bd2', 121, -1]];

interface Half { ap1: Allpass; d1: DelayLine; damp: OnePole; ap2: Allpass; d2: DelayLine; lfo: Lfo; len: typeof A; rate: number; g: number; out: number }
interface Tap { line: DelayLine; at: number; sign: number }

class Plate {
  private inAp: Allpass[];
  private bw: OnePole;
  private half: Half[];
  private tapsL: Tap[]; private tapsR: Tap[];
  private readonly k: number;
  constructor(private readonly sr: number) {
    this.k = sr / PAPER_SR;
    const L = (n: number) => Math.ceil((n + EXCURSION) * this.k) + 8;
    this.inAp = IN_AP.map((n) => new Allpass(L(n)));
    this.bw = new OnePole(sr, 12000);
    this.half = [A, B].map((len, i) => {
      const lfo = new Lfo(sr); lfo.phase = i * 0.25;
      return { ap1: new Allpass(L(len.ap1)), d1: new DelayLine(L(len.d1)), damp: new OnePole(sr, 8000), ap2: new Allpass(L(len.ap2)), d2: new DelayLine(L(len.d2)), lfo, len, rate: i ? 0.83 : 1.07, g: 0.5, out: 0 };
    });
    const resolve = (list: [TapSrc, number, number][]): Tap[] => list.map(([src, at, sign]) => {
      const t = this.half[src[0] === 'A' ? 0 : 1]!;
      return { line: src.endsWith('ap2') ? t.ap2.line : src.endsWith('d1') ? t.d1 : t.d2, at, sign };
    });
    this.tapsL = resolve(TAPS_L); this.tapsR = resolve(TAPS_R);
  }
  /** One sample: mono in, stereo out written to o. scale: size factor on every length; ctl: refresh gains/filters. */
  run(x: number, scale: number, rt: number, hz: number, ctl: boolean, o: { l: number; r: number }): void {
    const sk = scale * this.k;
    let v = this.bw.lp(x);
    for (let i = 0; i < 4; i++) v = this.inAp[i]!.run(v, IN_AP[i]! * sk, IN_G[i]!);
    const a = this.half[0]!, b = this.half[1]!;
    const inA = v + b.out, inB = v + a.out;
    this.halfStep(a, inA, sk, rt, hz, ctl);
    this.halfStep(b, inB, sk, rt, hz, ctl);
    o.l = this.taps(this.tapsL, sk); o.r = this.taps(this.tapsR, sk);
  }
  private halfStep(t: Half, x: number, sk: number, rt: number, hz: number, ctl: boolean): void {
    const len = t.len;
    if (ctl) {
      t.g = Math.sqrt(loopGain((len.ap1 + len.d1 + len.ap2 + len.d2) * sk, rt, this.sr));
      t.damp.setHz(hz);
    }
    // Decay diffusion 1 (modulated, inverted sign as in the paper), delay, damping, decay, diffusion 2, delay, decay.
    let y = t.ap1.run(x, len.ap1 * sk + EXCURSION * this.k * (1 + t.lfo.next(t.rate)) * 0.5, -0.7);
    t.d1.write(y); y = t.d1.read(len.d1 * sk);
    y = t.damp.lp(y) * t.g;
    y = t.ap2.run(y, len.ap2 * sk, 0.5);
    t.d2.write(y);
    t.out = t.d2.read(len.d2 * sk) * t.g;
  }
  private taps(list: Tap[], sk: number): number {
    let s = 0;
    for (let i = 0; i < list.length; i++) { const t = list[i]!; s += t.sign * t.line.read(Math.max(1, t.at * sk)); }
    return 0.6 * s;
  }
  clear(): void {
    for (const a of this.inAp) a.clear();
    this.bw.clear();
    for (const t of this.half) { t.ap1.clear(); t.d1.clear(); t.damp.clear(); t.ap2.clear(); t.d2.clear(); t.out = 0; }
  }
}

// ---------- Room (FDN-4) ----------

const FDN_MS = [23.1, 29.7, 35.3, 41.9];
const DIFF_MS = [[3.1, 5.3], [3.7, 6.1]];
const FDN_MOD_MS = 0.25;

class Fdn {
  private lines: DelayLine[];
  private damp: OnePole[];
  private diff: Allpass[][];
  private lfo: Lfo[];
  private y = [0, 0, 0, 0];
  private g = [0.5, 0.5, 0.5, 0.5];
  constructor(private readonly sr: number) {
    const ms = sr / 1000;
    this.lines = FDN_MS.map((m) => new DelayLine(Math.ceil((m + FDN_MOD_MS * 2) * ms) + 8));
    this.damp = FDN_MS.map(() => new OnePole(sr, 8000));
    this.diff = DIFF_MS.map((pair) => pair.map((m) => new Allpass(Math.ceil(m * ms) + 8)));
    this.lfo = [new Lfo(sr), new Lfo(sr)]; this.lfo[1]!.phase = 0.4;
  }
  run(inL: number, inR: number, scale: number, rt: number, hz: number, setHz: boolean, o: { l: number; r: number }): void {
    const ms = this.sr / 1000;
    let a = inL, b = inR;
    for (let i = 0; i < 2; i++) { a = this.diff[0]![i]!.run(a, DIFF_MS[0]![i]! * ms * scale, 0.6); b = this.diff[1]![i]!.run(b, DIFF_MS[1]![i]! * ms * scale, 0.6); }
    const y = this.y;
    for (let i = 0; i < 4; i++) {
      let len = FDN_MS[i]! * ms * scale;
      if (i === 0) len += FDN_MOD_MS * ms * (1 + this.lfo[0]!.next(0.41));
      if (i === 3) len += FDN_MOD_MS * ms * (1 + this.lfo[1]!.next(0.29));
      if (setHz) { this.damp[i]!.setHz(hz); this.g[i] = loopGain(len, rt, this.sr); }
      y[i] = this.damp[i]!.lp(this.lines[i]!.read(len)) * this.g[i]!;
    }
    // Hadamard mix (orthogonal, x 1/2), plus the input.
    const s0 = y[0]! + y[1]!, d0 = y[0]! - y[1]!, s1 = y[2]! + y[3]!, d1 = y[2]! - y[3]!;
    this.lines[0]!.write(0.5 * (s0 + s1) + a);
    this.lines[1]!.write(0.5 * (d0 + d1) + b);
    this.lines[2]!.write(0.5 * (s0 - s1) + a);
    this.lines[3]!.write(0.5 * (d0 - d1) - b);
    o.l = 0.5 * (y[0]! - y[2]! + 0.5 * y[1]!); o.r = 0.5 * (y[1]! - y[3]! + 0.5 * y[2]!);
  }
  clear(): void {
    for (const l of this.lines) l.clear();
    for (const d of this.damp) d.clear();
    for (const p of this.diff) for (const a of p) a.clear();
    this.y = [0, 0, 0, 0];
  }
}

class RoomDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private plate: Plate; private fdn: Fdn;
  private preL: DelayLine; private preR: DelayLine;
  private plateLive = false; private roomLive = true;
  private o1 = { l: 0, r: 0 }; private o2 = { l: 0, r: 0 };

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, ROOM_PARAMS);
    this.s.mode!.setTime(sr, 60); this.s.size!.setTime(sr, 300); this.s.predelay!.setTime(sr, 100);
    this.plate = new Plate(sr); this.fdn = new Fdn(sr);
    const pre = Math.ceil((MAX_PRE_MS / 1000) * sr) + 8;
    this.preL = new DelayLine(pre); this.preR = new DelayLine(pre);
  }
  setParam(id: string, v: number): void { this.s[id]?.set(v); }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const s = this.s, ms = this.sr / 1000;
    for (let i = 0; i < n; i++) {
      const mode = s.mode!.next(), size = s.size!.next(), rt = s.decay!.next(), hz = dampHz(s.damping!.next()), pre = s.predelay!.next();
      const setHz = (i & 7) === 0;
      this.preL.write(l[i]!); this.preR.write(r[i]!);
      const pd = Math.max(1, pre * ms);
      const xl = this.preL.read(pd), xr = this.preR.read(pd);
      let ol = 0, or = 0;
      if (mode < 1) {
        this.plateLive = true;
        this.plate.run(0.5 * (xl + xr), 0.45 + 0.55 * size, rt, hz, setHz, this.o1);
        ol += this.o1.l * (1 - mode) * 0.5; or += this.o1.r * (1 - mode) * 0.5;
      } else if (this.plateLive) { this.plate.clear(); this.plateLive = false; }
      if (mode > 0) {
        this.roomLive = true;
        this.fdn.run(xl, xr, 0.35 + 0.65 * size, rt, hz, setHz, this.o2);
        ol += this.o2.l * mode; or += this.o2.r * mode;
      } else if (this.roomLive) { this.fdn.clear(); this.roomLive = false; }
      l[i] = ol; r[i] = or;
    }
  }

  snap(): void { snapAll(this.s); }
  reset(): void { this.plate.clear(); this.fdn.clear(); this.preL.clear(); this.preR.clear(); }
}

export const ROOM: EffectDef = {
  type: 'room', name: 'Room', line: 'A small plate or room reverb: size, decay, damping and pre-delay.',
  params: ROOM_PARAMS, tail: 10, create: (sr) => new RoomDsp(sr),
};
