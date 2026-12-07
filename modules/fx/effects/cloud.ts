// Cloud delay: a stereo delay whose feedback loop runs through a chain of six modulated allpass diffusers, so each
// repeat smears a little more until the echoes turn into a wash. Per channel: input + feedback -> delay (time) ->
// diffusers (lengths scaled by size, coefficient from diffusion, each slowly wobbled by its own LFO for mod) -> tone
// low-pass -> DC block -> soft clip -> back. The two channels' feedback is rotated into each other (an orthogonal mix,
// so it keeps energy) to spread the wash across the stereo field. Output is the loop, fully wet.
//
// Every block in the loop has gain <= 1 (allpass, one-pole low-pass, rotation), so the loop gain is at most
// `feedback` (< 1) and the tail always dies; for long times the gain is capped so it rings at most MAX_RING (20 s).
import { DcBlock, DelayLine, type EffectDef, type EffectDsp, OnePole, type ParamSpec, SYNC_DIVISIONS, SYNC_LABELS, Smoother, smoothers, snapAll } from '../core';
import { MAX_RING, ringCap } from './multitap';

const MAX_SEC = 4;
/** Diffuser lengths at size 1, in ms; mutually prime-ish, different per channel. */
const AP_MS_L = [4.7, 7.3, 11.9, 17.3, 23.9, 31.1];
const AP_MS_R = [5.3, 8.1, 12.7, 18.7, 25.3, 33.7];
const AP_RATES = [0.31, 0.47, 0.23, 0.61, 0.37, 0.53];
const MOD_MS = 1.2;
const ROT = 0.45; // radians of L/R feedback rotation

export const CLOUD_PARAMS: readonly ParamSpec[] = [
  { id: 'time', label: 'Time', group: 'Cloud', min: 20, max: 2000, step: 0.1, default: 350, unit: 'ms', curve: 'log' },
  { id: 'sync', label: 'Sync', group: 'Cloud', min: 0, max: 1, step: 1, default: 0, options: ['Free', 'Sync'] },
  { id: 'div', label: 'Note', group: 'Cloud', min: 0, max: SYNC_LABELS.length - 1, step: 1, default: 6, options: SYNC_LABELS },
  { id: 'feedback', label: 'Feedback', group: 'Cloud', min: 0, max: 0.85, step: 0.01, default: 0.5 },
  { id: 'size', label: 'Size', group: 'Cloud', min: 0, max: 1, step: 0.01, default: 0.6 },
  { id: 'diffusion', label: 'Diffusion', group: 'Cloud', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'mod', label: 'Mod', group: 'Cloud', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'tone', label: 'Tone', group: 'Cloud', min: 500, max: 20000, step: 1, default: 7000, unit: 'Hz', curve: 'log' },
];

/** A sine LFO as a rotating phasor (two multiplies a sample instead of a sin call), renormalised every block. */
class Phasor {
  private s: number; private c: number; private readonly ws: number; private readonly wc: number;
  constructor(sr: number, hz: number, phase: number) {
    this.s = Math.sin(2 * Math.PI * phase); this.c = Math.cos(2 * Math.PI * phase);
    this.ws = Math.sin((2 * Math.PI * hz) / sr); this.wc = Math.cos((2 * Math.PI * hz) / sr);
  }
  next(): number { const s = this.s * this.wc + this.c * this.ws; this.c = this.c * this.wc - this.s * this.ws; this.s = s; return s; }
  renorm(): void { const k = 1 / Math.hypot(this.s, this.c); this.s *= k; this.c *= k; }
}

/** A lattice allpass on a fractional delay line: v = x + g*v[n-D]; y = v[n-D] - g*v. */
class Allpass {
  readonly line: DelayLine;
  constructor(maxSamples: number) { this.line = new DelayLine(maxSamples); }
  run(x: number, d: number, g: number): number {
    const dl = this.line.read(d);
    const v = x + g * dl;
    this.line.write(v);
    return dl - g * v;
  }
}

class Chain {
  readonly line: DelayLine;
  readonly aps: Allpass[];
  readonly lfos: Phasor[];
  readonly tone: OnePole;
  readonly dc: DcBlock;
  out = 0;
  readonly apSum: number;
  constructor(sr: number, readonly ms: number[]) {
    this.apSum = ms.reduce((a, b) => a + b, 0);
    this.line = new DelayLine(MAX_SEC * sr + 8);
    this.aps = ms.map((m) => new Allpass(Math.ceil(((m + MOD_MS * 2) / 1000) * sr) + 8));
    this.lfos = ms.map((_, k) => new Phasor(sr, AP_RATES[k]!, k / ms.length));
    this.tone = new OnePole(sr, 7000);
    this.dc = new DcBlock(sr);
  }
  clear(): void { this.line.clear(); for (const a of this.aps) a.line.clear(); this.tone.clear(); this.dc.clear(); this.out = 0; }
}

class CloudDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private a: Chain; private b: Chain;
  private delay: Smoother;
  private bpm = 120;
  private raw = { time: 350, sync: 0, div: 6 };
  private readonly msToS: number;

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, CLOUD_PARAMS);
    this.s.size!.setTime(sr, 150);
    this.msToS = sr / 1000;
    this.a = new Chain(sr, AP_MS_L); this.b = new Chain(sr, AP_MS_R);
    this.delay = new Smoother(sr, 0.35 * sr, 120);
  }

  private retime(): void {
    const sec = this.raw.sync >= 0.5 ? (SYNC_DIVISIONS[Math.round(this.raw.div)]!.beats * 60) / this.bpm : this.raw.time / 1000;
    this.delay.set(Math.min(MAX_SEC * this.sr, Math.max(1, sec * this.sr)));
  }
  setParam(id: string, v: number): void {
    if (id === 'time' || id === 'sync' || id === 'div') { this.raw[id] = v; this.retime(); }
    this.s[id]?.set(v);
  }
  setTempo(bpm: number): void { this.bpm = Math.max(20, Math.min(400, bpm)); this.retime(); }

  private step(c: Chain, x: number, d: number, scale: number, g: number, modS: number, tone: boolean, hz: number): number {
    // The diffusers add their own delay, so the main delay is shortened by it: echoes start at `time`.
    let y = c.line.read(Math.max(1, d - c.apSum * scale * this.msToS));
    c.line.write(x);
    for (let k = 0; k < c.aps.length; k++) {
      const len = c.ms[k]! * scale * this.msToS + modS * (1 + c.lfos[k]!.next());
      y = c.aps[k]!.run(y, Math.max(1, len), g);
    }
    if (tone) c.tone.setHz(hz);
    return c.dc.run(c.tone.lp(y));
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { a, b } = this;
    const sFb = this.s.feedback!, sSize = this.s.size!, sDif = this.s.diffusion!, sMod = this.s.mod!, sTone = this.s.tone!;
    const cr = Math.cos(ROT), sn = Math.sin(ROT);
    const cap = ringCap(Math.max(this.delay.value, this.delay.goal) / this.sr);
    for (let i = 0; i < n; i++) {
      const fb = Math.min(sFb.next(), cap), size = sSize.next(), dif = sDif.next(), mod = sMod.next(), hz = sTone.next(), d = this.delay.next();
      const scale = 0.15 + 0.85 * size, g = 0.72 * dif, modS = mod * MOD_MS * this.msToS * 0.5;
      // Rotated feedback from last sample's loop outputs.
      const fa = Math.tanh(fb * (cr * a.out + sn * b.out)), fbb = Math.tanh(fb * (cr * b.out - sn * a.out));
      const tone = (i & 7) === 0;
      a.out = this.step(a, l[i]! + fa, d, scale, g, modS, tone, hz);
      b.out = this.step(b, r[i]! + fbb, d, scale, g, modS, tone, hz);
      l[i] = a.out; r[i] = b.out;
    }
    for (const p of a.lfos) p.renorm();
    for (const p of b.lfos) p.renorm();
  }

  snap(): void { snapAll(this.s); this.delay.setNow(this.delay.goal); this.a.tone.setHz(this.s.tone!.value); this.b.tone.setHz(this.s.tone!.value); }
  reset(): void { this.a.clear(); this.b.clear(); }
}

export const CLOUD: EffectDef = {
  type: 'cloud', name: 'Cloud', line: 'A delay whose echoes blur through diffusers into a wash.',
  params: CLOUD_PARAMS, tail: MAX_RING, create: (sr) => new CloudDsp(sr),
};
