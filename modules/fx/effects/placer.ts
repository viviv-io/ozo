// Placer: early reflections that put a sound at a distance in a room, with no late tail (pair it with a reverb).
// A shoebox room and the image-source method: the source sits `distance` metres in front of the listener; each wall
// reflection is the sound from a mirror image of the source across that wall (two walls: an image of an image). For
// 16 images (all six first-order walls, ten second-order pairs) the path length gives the delay (speed of sound) and
// the 1/r level, the number of bounces gives the wall loss, the direction gives the pan, and the path length and
// bounces give a little air/absorption low-pass. The direct sound gets its own delay, level and air too.
//
// Geometry is recomputed every 16 samples from the smoothed params, and every tap's delay, gain, pan and filter
// coefficient ramps linearly between those points, so moving any control glides without clicks. Distance, room and height glide over 250 ms (a distance move
// bends the pitch a little, like a moving source).
import { DelayLine, type EffectDef, type EffectDsp, type ParamSpec, Smoother, smoothers, snapAll } from '../core';

const C = 343;
const CTL = 16;
const MAX_SEC = 0.5;

export const PLACER_PARAMS: readonly ParamSpec[] = [
  { id: 'distance', label: 'Distance', group: 'Placer', min: 0.3, max: 20, step: 0.01, default: 2, unit: 'm', curve: 'log' },
  { id: 'room', label: 'Room size', group: 'Placer', min: 0, max: 1, step: 0.01, default: 0.4 },
  { id: 'width', label: 'Width', group: 'Placer', min: 0, max: 1, step: 0.01, default: 0.8 },
  { id: 'height', label: 'Height', group: 'Placer', min: 0, max: 1, step: 0.01, default: 0.4 },
  { id: 'absorb', label: 'Absorption', group: 'Placer', min: 0, max: 1, step: 0.01, default: 0.35 },
  { id: 'direct', label: 'Direct', group: 'Placer', min: 0, max: 1, step: 0.01, default: 1 },
  { id: 'reflections', label: 'Reflections', group: 'Placer', min: 0, max: 1, step: 0.01, default: 0.8 },
];

/** Image indices (nx, ny, nz): 6 first order, then 10 second order (side+back/front, side+floor, front/back+floor, floor/ceiling twice). */
export const IMAGES: readonly (readonly [number, number, number])[] = [
  [-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1],
  [-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 1, 0], [-1, 0, -1], [1, 0, -1], [0, -1, -1], [0, 1, -1], [0, 0, -2], [0, 0, 2],
];

/** Image coordinate along one axis of length L for a source at s: n = 0 is the source; odd n mirror it. */
export const imageCoord = (n: number, L: number, s: number): number => n * L + (n % 2 !== 0 ? L - s : s);

export interface Geometry { W: number; D: number; H: number; src: [number, number, number]; lis: [number, number, number] }

/** The room and positions for the given settings (metres). The listener faces +y; the source is straight ahead. */
export function geometry(distance: number, room: number, height: number): Geometry {
  const W = 4 + 16 * room;
  const lis: [number, number, number] = [0.45 * W, 1.2 + 0.1 * W, 1.2];
  const D = Math.max(5 + 20 * room, lis[1] + distance + 1);
  const H = 2.4 + 5.6 * height;
  const src: [number, number, number] = [lis[0], lis[1] + distance, Math.min(H - 0.3, 1.2 + 0.8 * height)];
  return { W, D, H, src, lis };
}

export interface Reflection { delay: number; gain: number; pan: number; bounces: number; dist: number }

/** Every image's arrival (seconds), level (1/r times wall loss per bounce), pan (-1..1 from its azimuth) and bounces. */
export function reflections(g: Geometry, absorb: number): Reflection[] {
  const beta = 1 - 0.9 * absorb;
  return IMAGES.map(([nx, ny, nz]) => {
    const x = imageCoord(nx, g.W, g.src[0]) - g.lis[0], y = imageCoord(ny, g.D, g.src[1]) - g.lis[1], z = imageCoord(nz, g.H, g.src[2]) - g.lis[2];
    const dist = Math.hypot(x, y, z), bounces = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
    return { delay: dist / C, gain: beta ** bounces / Math.max(1, dist), pan: x / Math.max(1e-6, Math.hypot(x, y)), bounces, dist };
  });
}

/** Air and wall absorption as a one-pole corner (Hz) for a path of r metres and some bounces. */
export const airHz = (r: number, bounces: number, absorb: number): number =>
  Math.max(800, 20000 * Math.exp(-r / 40) * (1 - 0.45 * absorb) ** bounces);

const onePoleG = (hz: number, sr: number): number => { const w = Math.tan((Math.PI * Math.min(hz, sr * 0.49)) / sr); return w / (1 + w); };

class PlacerDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private all: Smoother[];
  private lineL: DelayLine; private lineR: DelayLine; private mono: DelayLine;
  private readonly n = IMAGES.length;
  // Per tap: current and per-sample step for delay (samples), gains L/R and filter coefficient; filter state.
  private d: Float64Array; private dd: Float64Array;
  private gl: Float64Array; private dgl: Float64Array;
  private gr: Float64Array; private dgr: Float64Array;
  private fc: Float64Array; private dfc: Float64Array;
  private st: Float64Array;
  // Direct: delay, gain, filter (stereo).
  private dir = { d: 0, dd: 0, g: 0, dg: 0, f: 0, df: 0, sl: 0, sr: 0 };
  private count = 0;
  private fresh = true;

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, PLACER_PARAMS);
    this.s.distance!.setTime(sr, 250); this.s.room!.setTime(sr, 250); this.s.height!.setTime(sr, 250);
    this.all = Object.values(this.s);
    const max = Math.ceil(MAX_SEC * sr) + 8;
    this.lineL = new DelayLine(max); this.lineR = new DelayLine(max); this.mono = new DelayLine(max);
    const f = () => new Float64Array(this.n);
    this.d = f(); this.dd = f(); this.gl = f(); this.dgl = f(); this.gr = f(); this.dgr = f(); this.fc = f(); this.dfc = f(); this.st = f();
  }
  setParam(id: string, v: number): void { this.s[id]?.set(v); }

  /** New targets from the smoothed params; ramps reach them over the next CTL samples (or jump, on the first call). */
  private control(): void {
    const s = this.s, sr = this.sr;
    const dist = s.distance!.value, absorb = s.absorb!.value, width = s.width!.value, refl = s.reflections!.value;
    const g = geometry(dist, s.room!.value, s.height!.value);
    const rs = reflections(g, absorb);
    const jump = this.fresh; this.fresh = false;
    const ramp = (cur: Float64Array, step: Float64Array, k: number, to: number) => {
      if (jump) { cur[k] = to; step[k] = 0; } else step[k] = (to - cur[k]!) / CTL;
    };
    const maxD = MAX_SEC * sr - 2;
    for (let k = 0; k < this.n; k++) {
      const r = rs[k]!;
      const p = Math.max(-1, Math.min(1, r.pan * width));
      const amp = r.gain * refl * 0.9;
      ramp(this.d, this.dd, k, Math.min(maxD, Math.max(1, r.delay * sr)));
      ramp(this.gl, this.dgl, k, amp * Math.sqrt(0.5 * (1 - p)));
      ramp(this.gr, this.dgr, k, amp * Math.sqrt(0.5 * (1 + p)));
      ramp(this.fc, this.dfc, k, onePoleG(airHz(r.dist, r.bounces, absorb), sr));
    }
    const o = this.dir;
    const td = Math.min(maxD, Math.max(1, (dist / C) * sr)), tg = s.direct!.value / Math.max(1, dist), tf = onePoleG(airHz(dist, 0, absorb), sr);
    if (jump) { o.d = td; o.g = tg; o.f = tf; o.dd = o.dg = o.df = 0; } else { o.dd = (td - o.d) / CTL; o.dg = (tg - o.g) / CTL; o.df = (tf - o.f) / CTL; }
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { lineL, lineR, mono, d, dd, gl, dgl, gr, dgr, fc, dfc, st, dir } = this;
    const all = this.all, nn = this.n;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < all.length; j++) all[j]!.next();
      if (this.count === 0) this.control();
      this.count = (this.count + 1) % CTL;
      // Direct: stereo, delayed, with air.
      dir.d += dir.dd; dir.g += dir.dg; dir.f += dir.df;
      const xl = lineL.read(dir.d), xr = lineR.read(dir.d);
      const vl = (xl - dir.sl) * dir.f, yl = vl + dir.sl; dir.sl = yl + vl;
      const vr = (xr - dir.sr) * dir.f, yr = vr + dir.sr; dir.sr = yr + vr;
      let ol = yl * dir.g, or = yr * dir.g;
      for (let k = 0; k < nn; k++) {
        d[k]! += dd[k]!; gl[k]! += dgl[k]!; gr[k]! += dgr[k]!; fc[k]! += dfc[k]!;
        const x = mono.read(d[k]!);
        const v = (x - st[k]!) * fc[k]!, y = v + st[k]!; st[k] = y + v;
        ol += y * gl[k]!; or += y * gr[k]!;
      }
      // Write after reading, so a read of d samples is a delay of exactly d.
      lineL.write(l[i]!); lineR.write(r[i]!); mono.write(0.5 * (l[i]! + r[i]!));
      if (Math.abs(dir.sl) < 1e-20) dir.sl = 0;
      if (Math.abs(dir.sr) < 1e-20) dir.sr = 0;
      l[i] = ol; r[i] = or;
    }
    for (let k = 0; k < nn; k++) if (Math.abs(st[k]!) < 1e-20) st[k] = 0;
  }

  snap(): void { snapAll(this.s); this.fresh = true; this.count = 0; }
  reset(): void {
    this.lineL.clear(); this.lineR.clear(); this.mono.clear(); this.st.fill(0);
    this.dir.sl = 0; this.dir.sr = 0; this.fresh = true; this.count = 0;
  }
}

export const PLACER: EffectDef = {
  type: 'placer', name: 'Placer', line: 'Early reflections that set a sound back in a room, with no reverb tail.',
  params: PLACER_PARAMS, tail: MAX_SEC, create: (sr) => new PlacerDsp(sr),
};
