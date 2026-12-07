// Space: a binaural-style panner for headphones. The input is summed to mono and placed at an azimuth, elevation and
// distance using simple cues instead of measured HRTFs:
//  - ITD, Woodworth's spherical-head formula: (a / c) * (theta + sin theta), theta the lateral angle. Each ear gets
//    half of it as a fractional (Hermite) delay around a fixed centre, so sweeping the azimuth glides click-free;
//  - ILD, a head-shadow shelf per ear (the one-pole/one-zero spherical-head model): lows pass, highs scaled by alpha,
//    which runs from 2 (+6 dB, ear facing the source) down to 0.1 (-20 dB, 150 degrees off the ear's axis);
//  - a pinna notch whose frequency rises with elevation (about 5.7 kHz at -45 degrees to 10.5 kHz at +60), fading out overhead;
//  - a gentle high cut for sources behind, so front and back differ;
//  - distance: level falls as 1/d^0.8 past 1 m, an air low-pass closes with distance, and a floor bounce plus two
//    side reflections (Room) stay at roughly the same level, so far sources sound further away rather than only quieter.
// Azimuth follows the broadcast Space convention (degrees, 0 ahead, + to the right).
import { DelayLine, type EffectDef, type EffectDsp, OnePole, type ParamSpec, Smoother, smoothers, snapAll } from '../core';

/** Head radius (m) and speed of sound (m/s) for the Woodworth ITD. */
export const HEAD_RADIUS = 0.0875;
export const SOUND_SPEED = 343;
/** Woodworth ITD in seconds for a lateral angle in radians (-pi/2..pi/2; + = source to the right, left ear later). */
export const woodworth = (lat: number): number => (HEAD_RADIUS / SOUND_SPEED) * (lat + Math.sin(lat));
/** Head-shadow shelf gain for an ear, from the angle (degrees) between the source and that ear's axis. */
export const shadowAlpha = (deg: number): number => 1.05 + 0.95 * Math.cos((Math.min(deg, 180) / 150) * Math.PI);
/** Corner of the head-shadow shelf: 2c / (2 pi a), about 1.25 kHz. */
export const SHADOW_HZ = (2 * SOUND_SPEED) / (2 * Math.PI * HEAD_RADIUS);
/** Pinna notch centre (Hz) for an elevation in degrees. */
export const pinnaHz = (el: number): number => 7400 * 2 ** (Math.max(-45, Math.min(60, el)) / 120);

export const SPACE_PARAMS: readonly ParamSpec[] = [
  { id: 'azimuth', label: 'Azimuth', group: 'Space', min: -180, max: 180, step: 0.1, default: 0, unit: '°' },
  { id: 'elevation', label: 'Elevation', group: 'Space', min: -45, max: 90, step: 0.1, default: 0, unit: '°' },
  { id: 'distance', label: 'Distance', group: 'Space', min: 0.5, max: 20, step: 0.01, default: 1.5, unit: 'm', curve: 'log' },
  { id: 'room', label: 'Room', group: 'Space', min: 0, max: 1, step: 0.01, default: 0.3 },
];

const MAX_ITD = 0.0008; // s, a little above Woodworth's 0.656 ms at 90 degrees
const FLOOR_H = 1.5;    // m, ears and source above the floor for the bounce

/** A TPT state-variable band-pass, enough for a partial notch (y = x - depth * k * bp). */
class Svf {
  private s1 = 0; private s2 = 0;
  constructor(private readonly sr: number) {}
  bp(x: number, hz: number, k: number): number {
    const g = Math.tan((Math.PI * Math.min(hz, this.sr * 0.45)) / this.sr);
    const a1 = 1 / (1 + g * (g + k));
    const v1 = a1 * (this.s1 + g * (x - this.s2));
    const v2 = this.s2 + g * v1;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    if (Math.abs(this.s1) < 1e-20) this.s1 = 0;
    if (Math.abs(this.s2) < 1e-20) this.s2 = 0;
    return v1;
  }
  clear(): void { this.s1 = 0; this.s2 = 0; }
}

class SpaceDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private line: DelayLine;       // mono, after pinna/rear/air colouring
  private erLine: DelayLine;     // mono, for the reflections
  private shadowL: OnePole; private shadowR: OnePole;
  private rear: OnePole; private air: OnePole; private erTone: OnePole;
  private pinna: Svf;
  private readonly centre: number;

  constructor(private readonly sr: number) {
    this.s = smoothers(sr, SPACE_PARAMS);
    this.s.azimuth!.setTime(sr, 60); this.s.elevation!.setTime(sr, 60); this.s.distance!.setTime(sr, 80);
    this.centre = MAX_ITD * sr * 0.5 + 3;
    this.line = new DelayLine(Math.ceil(this.centre * 2 + 8));
    this.erLine = new DelayLine(Math.ceil(0.05 * sr));
    this.shadowL = new OnePole(sr, SHADOW_HZ); this.shadowR = new OnePole(sr, SHADOW_HZ);
    this.rear = new OnePole(sr, 2500); this.air = new OnePole(sr, 20000); this.erTone = new OnePole(sr, 4000);
    this.pinna = new Svf(sr);
  }

  setParam(id: string, v: number): void {
    if (id === 'azimuth') {
      // Unwrap, so 170 -> -170 travels 20 degrees through the back, not 340 through the front.
      const cur = this.s.azimuth!.goal;
      let t = v;
      while (t - cur > 180) t -= 360;
      while (t - cur < -180) t += 360;
      this.s.azimuth!.set(t);
      return;
    }
    this.s[id]?.set(v);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const { sr, line, erLine } = this;
    const sAz = this.s.azimuth!, sEl = this.s.elevation!, sD = this.s.distance!, sRoom = this.s.room!;
    for (let i = 0; i < n; i++) {
      const az = (sAz.next() * Math.PI) / 180, el = (sEl.next() * Math.PI) / 180, dist = sD.next(), room = sRoom.next();
      const ce = Math.cos(el);
      const x = Math.sin(az) * ce;            // + right
      const front = Math.cos(az) * ce;        // + ahead
      const elDeg = (el * 180) / Math.PI;
      // Mono source, coloured for elevation (pinna), rear and air.
      let m = 0.5 * (l[i]! + r[i]!);
      const depth = 0.7 * Math.max(0, Math.min(1, (70 - elDeg) / 40)); // notch fades out towards overhead
      m -= depth * 1.4 * this.pinna.bp(m, pinnaHz(elDeg), 1.4);
      const back = Math.max(0, -front);
      if ((i & 7) === 0) this.air.setHz(22000 * Math.exp(-dist / 12));
      const rl = this.rear.lp(m); m = rl + (m - rl) * (1 - 0.45 * back);
      m = this.air.lp(m);
      line.write(m);
      // ITD: lateral angle from the interaural axis component.
      const itd = woodworth(Math.asin(Math.max(-1, Math.min(1, x)))) * sr;
      let a = line.readCubic(this.centre + 0.5 * itd);
      let b = line.readCubic(this.centre - 0.5 * itd);
      // ILD: each ear's head-shadow shelf from its angle to the source.
      const degL = (Math.acos(Math.max(-1, Math.min(1, -x))) * 180) / Math.PI;
      const degR = (Math.acos(Math.max(-1, Math.min(1, x))) * 180) / Math.PI;
      const la = this.shadowL.lp(a); a = la + shadowAlpha(degL) * (a - la);
      const lb = this.shadowR.lp(b); b = lb + shadowAlpha(degR) * (b - lb);
      // Distance: direct level, then reflections at a level that barely changes with distance.
      const g = 1 / Math.max(1, dist) ** 0.8;
      erLine.write(this.erTone.lp(m));
      const floor = ((Math.sqrt(dist * dist + 4 * FLOOR_H * FLOOR_H) - dist) / SOUND_SPEED) * sr;
      const er1 = erLine.read(Math.max(1, floor));
      const er2 = erLine.read(0.011 * sr + floor * 0.5), er3 = erLine.read(0.017 * sr + floor * 0.3);
      const ek = 0.35 * room;
      const fl = ek * er1 * (dist / Math.sqrt(dist * dist + 4 * FLOOR_H * FLOOR_H)) * g;
      const side = ek * 0.5 * Math.min(1, 0.25 + dist / 8);
      l[i] = 0.7 * (a * g + fl) + side * (0.8 * er2 + 0.3 * er3);
      r[i] = 0.7 * (b * g + fl) + side * (0.3 * er2 + 0.8 * er3);
    }
  }

  snap(): void { snapAll(this.s); this.air.setHz(22000 * Math.exp(-this.s.distance!.value / 12)); }
  reset(): void {
    this.line.clear(); this.erLine.clear(); this.pinna.clear();
    for (const f of [this.shadowL, this.shadowR, this.rear, this.air, this.erTone]) f.clear();
  }
}

export const SPACE: EffectDef = {
  type: 'space', name: 'Space', line: 'Places a sound around your head for headphones: azimuth, elevation and distance.',
  params: SPACE_PARAMS, tail: 0.1, create: (sr) => new SpaceDsp(sr),
};
