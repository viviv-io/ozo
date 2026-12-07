// The texture core: layered noise and seven generators, sample by sample, with no Web Audio, so tests run the same
// code the worklet (processor.ts) runs. Stereo comes from independent noise streams per side (decorrelated), then
// a width control. Nothing here feeds back except bounded filters, so the level can't creep over hours: brown noise
// is a leaky integrator, drift is interpolated random targets (never a walk), and a DC blocker and a -1 dBFS
// ceiling sit on the output.
import { Ceiling, DcBlock, Rng, Svf, onePole } from '../engine/svf';
import { defaults, midiToHz } from '../engine/types';
import { PARAMS } from './params';

const TAU = 4; // the core's adsr.ts time constant: a stage is ~98% done when its time is up
const KEY_VOICES = 8;
const DROPS = 48;

/** Paul Kellet's refined pink filter on white noise (about -3 dB per octave, within 0.05 dB above 9 Hz). */
export class Pink {
  private b = new Float64Array(7);
  next(w: number): number {
    const b = this.b;
    b[0] = 0.99886 * b[0]! + w * 0.0555179;
    b[1] = 0.99332 * b[1]! + w * 0.0750759;
    b[2] = 0.969 * b[2]! + w * 0.153852;
    b[3] = 0.8665 * b[3]! + w * 0.3104856;
    b[4] = 0.55 * b[4]! + w * 0.5329522;
    b[5] = -0.7616 * b[5]! - w * 0.016898;
    const y = b[0]! + b[1]! + b[2]! + b[3]! + b[4]! + b[5]! + b[6]! + w * 0.5362;
    b[6] = w * 0.115926;
    return y * 0.105; // about white's RMS
  }
}

/** Brown (red) noise: a leaky integrator, so it never wanders off. */
export class Brown {
  private y = 0;
  next(w: number): number {
    this.y = 0.997 * this.y + 0.077 * w;
    return this.y;
  }
}

/** Velvet noise: one impulse of random sign at a random spot in each grid cell (density per second). */
export class Velvet {
  private left = 0;
  private at = 0;
  private sign = 1;
  constructor(private readonly sr: number) {}
  next(rng: Rng, density: number): number {
    if (this.left <= 0) {
      const cell = Math.max(1, Math.round(this.sr / Math.max(1, density)));
      this.left = cell;
      this.at = Math.floor(rng.unit() * cell);
      this.sign = rng.next() < 0 ? -1 : 1;
    }
    this.left--;
    return this.left === this.at ? this.sign : 0;
  }
}

/** Crackle: Poisson-timed clicks, each a short decaying burst (0.3-2 ms) at a log-uniform level from -26 dB to 0. */
export class Crackle {
  private env = 0;
  private dec = 0;
  private sign = 1;
  constructor(private readonly sr: number) {}
  next(rng: Rng, rate: number): number {
    if (rng.unit() < rate / this.sr) {
      this.env = Math.exp(Math.log(0.05) * rng.unit());
      this.dec = Math.exp(-1 / ((0.0003 + 0.0017 * rng.unit()) * this.sr));
      this.sign = rng.next() < 0 ? -1 : 1;
    }
    if (this.env < 1e-5) return 0;
    const x = this.env * this.sign * (0.6 + 0.4 * rng.next());
    this.env *= this.dec;
    return x;
  }
}

/** Smooth bounded random motion in [-1, 1]: a new random target every 1/rate seconds, eased with a cosine. */
export class Drift {
  private a = 0;
  private b = 0;
  private ph = 1;
  constructor(private readonly rng: Rng) { this.b = rng.next(); }
  /** Advance by `dt` periods (rate / sr per sample, or more at control rate). */
  next(dt: number): number {
    this.ph += dt;
    if (this.ph >= 1) { this.ph -= Math.floor(this.ph); this.a = this.b; this.b = this.rng.next(); }
    const w = 0.5 - 0.5 * Math.cos(Math.PI * this.ph);
    return this.a + (this.b - this.a) * w;
  }
}

/** One side of the stereo field: its own noise streams and filters. */
class Side {
  readonly rng: Rng;
  readonly pink = new Pink();
  readonly pinkB = new Pink();
  readonly brown = new Brown();
  readonly velvet: Velvet;
  readonly crackle: Crackle;
  readonly vinylCrackle: Crackle;
  readonly lp: Svf; readonly hp: Svf;
  readonly wind1: Svf; readonly wind2: Svf;
  readonly windMove1: Drift; readonly windMove2: Drift; readonly gust: Drift;
  readonly rainHp: Svf; readonly rainLp: Svf;
  readonly crackleHp: Svf; readonly hissHp: Svf; readonly rumble: Svf;
  readonly roomLp: Svf; readonly modes: Svf[];
  readonly tapeHp: Svf; readonly tapeLp: Svf;
  readonly levelDrift: Drift[];
  readonly toneDrift: Drift;
  readonly dc: DcBlock;
  readonly wow: Float32Array = new Float32Array(8192);

  constructor(sr: number, seed: number) {
    this.rng = new Rng(seed);
    const d = () => new Drift(new Rng(this.rng.next() * 1e9));
    this.velvet = new Velvet(sr);
    this.crackle = new Crackle(sr);
    this.vinylCrackle = new Crackle(sr);
    this.lp = new Svf(sr, 12000, 0.6); this.hp = new Svf(sr, 20, 0.6);
    this.wind1 = new Svf(sr, 500, 4); this.wind2 = new Svf(sr, 800, 4);
    this.windMove1 = d(); this.windMove2 = d(); this.gust = d();
    this.rainHp = new Svf(sr, 1200, 0.7); this.rainLp = new Svf(sr, 9000, 0.7);
    this.crackleHp = new Svf(sr, 400, 0.7); this.hissHp = new Svf(sr, 3500, 0.7); this.rumble = new Svf(sr, 28, 0.9);
    this.roomLp = new Svf(sr, 400, 0.6);
    this.modes = [57, 93, 141].map((f) => new Svf(sr, f, 5));
    this.tapeHp = new Svf(sr, 900, 0.6); this.tapeLp = new Svf(sr, 8000, 0.6);
    this.levelDrift = Array.from({ length: 8 }, d);
    this.toneDrift = d();
    this.dc = new DcBlock(sr);
  }
}

interface KeyVoice { note: number; on: boolean; env: number; att: number; rel: number; f1: Svf; f2: Svf; rng: Rng; age: number }
interface Drop { live: boolean; ph: number; f: number; glide: number; env: number; dec: number; gl: number; gr: number }

export type TextureMessage =
  | { type: 'params'; values: Record<string, number> }
  | { type: 'run'; on: boolean }
  | { type: 'on'; key: number; vel: number }
  | { type: 'off'; key: number }
  | { type: 'alloff' };

const GEN = ['wind', 'rain', 'vinyl', 'room', 'tape', 'sub', 'hum'] as const;
const NOISE = ['white', 'pink', 'brown', 'velvet', 'crackle'] as const;
const CTRL = 32;

export class TextureCore {
  readonly sr: number;
  values: Record<string, number> = defaults(PARAMS);
  /** Last block's peak and RMS after the ceiling. */
  peak = 0;
  rms = 0;
  private L: Side; private R: Side;
  private shared = new Rng(0x51ab);
  private keys: KeyVoice[];
  private drops: Drop[];
  private run = 0;
  private runTarget = 0;
  private readonly runK: number;
  private readonly smoothK: number;
  /** Smoothed levels: 5 noise, 7 generators. */
  private lv = new Float64Array(12);
  private n = 0;
  private wowW = 0;
  private wowPh = 0;
  private humPh = 0;
  private subPh = 0;
  private subHz = 41.2;
  private subTarget = 41.2;
  private subLp: Svf;
  private brownMono = new Brown();
  private ceiling: Ceiling;
  // control-rate values
  private c = { lp: 12000, hp: 20, w1: 500, w2: 800, gustL: 1, gustR: 1, drift: [0, 0, 0, 0, 0, 0, 0, 0] as number[] };
  private lastKey: number | null = null;

  constructor(sr: number, seed = 1) {
    this.sr = sr;
    this.L = new Side(sr, 0x1234567 ^ seed);
    this.R = new Side(sr, 0x7654321 ^ (seed * 7919));
    this.runK = onePole(0.06, sr);
    this.smoothK = onePole(0.03, sr);
    this.subLp = new Svf(sr, 70, 1);
    this.ceiling = new Ceiling(sr);
    this.keys = Array.from({ length: KEY_VOICES + 2 }, (_, i) => ({
      note: -1, on: false, env: 0, att: 0, rel: 0, f1: new Svf(sr, 440, 10), f2: new Svf(sr, 440, 10), rng: new Rng(991 + i * 31), age: 0,
    }));
    this.drops = Array.from({ length: DROPS }, () => ({ live: false, ph: 0, f: 0, glide: 1, env: 0, dec: 0, gl: 0, gr: 0 }));
  }

  get running(): boolean { return this.runTarget > 0; }
  get activeKeys(): number { return this.keys.filter((k) => k.env > 1e-4 || k.on).length; }

  set(values: Record<string, number>): void { this.values = { ...this.values, ...values }; }

  /** Start or stop the bed, with a 60 ms fade either way. */
  setRun(on: boolean): void { this.runTarget = on ? 1 : 0; }

  noteOn(key: number, vel = 0.8): void {
    this.lastKey = key;
    if (this.values['sub.track']! > 0) { let f = midiToHz(key); while (f > 82) f /= 2; while (f < 27) f *= 2; this.subTarget = f; }
    let v = this.keys.find((k) => k.note === key && (k.on || k.env > 1e-4));
    if (!v) v = this.keys.find((k) => !k.on && k.env <= 1e-4);
    if (!v) {
      // all busy: fade the oldest quickly and take the quietest free-ish slot
      const held = this.keys.filter((k) => k.on).sort((a, b) => b.age - a.age);
      if (held.length >= KEY_VOICES) { held[0]!.on = false; held[0]!.rel = onePole(0.005, this.sr); }
      v = [...this.keys].filter((k) => !k.on).sort((a, b) => a.env - b.env)[0]!;
    }
    const f = midiToHz(key);
    v.note = key; v.on = true; v.age = 0;
    v.att = 1 / Math.max(1, this.values['keys.attack']! * this.sr) * (0.4 + 0.6 * vel);
    const q = this.values['keys.res']!;
    v.f1.set(f, q); v.f2.set(f, q);
  }

  noteOff(key: number): void {
    for (const k of this.keys) if (k.note === key && k.on) { k.on = false; k.rel = onePole(this.values['keys.release']! / TAU, this.sr); }
  }

  allOff(): void { for (const k of this.keys) { if (k.on || k.env > 0) { k.on = false; k.rel = onePole(0.003, this.sr); } } }

  private control(): void {
    const v = this.values, sr = this.sr, dt = (v['motion.rate']! * CTRL) / sr, drift = v['motion.drift']!;
    for (const s of [this.L, this.R]) {
      for (let i = 0; i < 8; i++) this.c.drift[i] = s.levelDrift[i]!.next(dt); // L and R take turns: last one wins for shared
      const tone = s.toneDrift.next(dt) * drift * 1.5;
      s.lp.set(v['tone.lp']! * 2 ** tone, 0.6);
      s.hp.set(v['tone.hp']!, 0.6);
      const wmove = dt * 3;
      const c1 = v['wind.center']! * 2 ** (s.windMove1.next(wmove) * 1.1);
      const c2 = v['wind.center']! * 1.7 * 2 ** (s.windMove2.next(wmove * 1.3) * 0.9);
      const q = v['wind.res']!;
      s.wind1.set(c1, q); s.wind2.set(c2, q * 0.8);
      const g = s.gust.next(wmove * 0.8);
      const gust = 1 - v['wind.gust']! * (0.5 - 0.5 * g) * 0.95;
      if (s === this.L) this.c.gustL = gust; else this.c.gustR = gust;
      s.roomLp.set(v['room.tone']!, 0.6);
      s.tapeLp.set(v['tape.tone']!, 0.6);
    }
    for (const k of this.keys) if (k.on || k.env > 1e-4) { const f = midiToHz(k.note); const q = v['keys.res']!; k.f1.set(f, q); k.f2.set(f, q); }
    if (!(v['sub.track']! > 0)) this.subTarget = v['sub.freq']!;
  }

  private spawnDrop(): void {
    const d = this.drops.find((x) => !x.live);
    if (!d) return;
    const r = this.shared, size = this.values['rain.size']!;
    d.live = true; d.ph = 0;
    d.f = (5200 - 3600 * size) * (0.7 + 0.6 * r.unit());
    d.glide = 1 - (0.00002 + 0.00004 * r.unit()) * (48000 / this.sr);
    d.env = Math.exp(Math.log(0.08) * r.unit()) * 0.3;
    d.dec = Math.exp(-1 / ((0.002 + 0.01 * size * r.unit() + 0.002) * this.sr));
    const p = r.unit();
    d.gl = Math.cos((p * Math.PI) / 2); d.gr = Math.sin((p * Math.PI) / 2);
  }

  /** Fill one block of stereo output. */
  process(outL: Float32Array, outR: Float32Array): void {
    const v = this.values, sr = this.sr, n = outL.length, lv = this.lv;
    const targets = [
      v['noise.white']!, v['noise.pink']!, v['noise.brown']!, v['noise.velvet']!, v['noise.crackle']!,
      ...GEN.map((g) => v[`${g}.level`]!),
    ];
    const width = v['out.width']!, drift = v['motion.drift']!, wow = v['motion.wow']!;
    const vRate = v['noise.velvetRate']!, cRate = v['noise.crackleRate']!;
    const rainBed = v['rain.bed']!, rainDensity = v['rain.density']!;
    const vCrackleRate = 0.5 + 40 * v['vinyl.crackle']! ** 2, vHiss = v['vinyl.hiss']!, vRumble = v['vinyl.rumble']!;
    const windMake = 1.6 * Math.sqrt(v['wind.res']!);
    const humF = v['hum.mains']! > 0 ? 60 : 50, buzz = v['hum.buzz']!;
    const subNoise = v['sub.noise']!;
    const keysLevel = v['keys.level']!, keysMake = 0.9 * Math.sqrt(v['keys.res']!);
    let sum2 = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      if (this.n % CTRL === 0) this.control();
      this.n++;
      this.run += (this.runTarget - this.run) * this.runK;
      for (let j = 0; j < 12; j++) lv[j] += (targets[j]! - lv[j]!) * this.smoothK;
      const run = this.run;
      const dr = this.c.drift;
      // shared (mono) parts
      let mono = 0;
      if (run > 1e-5 && lv[10]! > 1e-4) { // sub
        this.subHz += (this.subTarget - this.subHz) * 0.0005;
        this.subPh += this.subHz / sr; if (this.subPh >= 1) this.subPh -= 1;
        const nz = this.subLp.tick(this.brownMono.next(this.shared.next())) * 3;
        mono += lv[10]! * 0.3 * ((1 - subNoise) * Math.sin(2 * Math.PI * this.subPh) + subNoise * nz);
      }
      if (run > 1e-5 && lv[11]! > 1e-4) { // hum: harmonics by sine recurrence
        this.humPh += humF / sr; if (this.humPh >= 1) this.humPh -= 1;
        const x = 2 * Math.PI * this.humPh, c2 = 2 * Math.cos(x);
        let s0 = 0, s1 = Math.sin(x), h = 0;
        for (let k = 1; k <= 13; k++) {
          const a = k === 1 ? 0.55 : k === 2 ? 1 : k === 3 ? 0.3 : k === 4 ? 0.12 : (k % 2 ? buzz / k * 2.2 : buzz / (k * 3));
          h += a * s1;
          const s2 = c2 * s1 - s0; s0 = s1; s1 = s2;
        }
        mono += lv[11]! * 0.07 * h;
      }
      // keys: pitched resonant noise
      let keys = 0;
      if (keysLevel > 0) {
        for (const k of this.keys) {
          if (!k.on && k.env <= 1e-4) { if (k.env !== 0) k.env = 0; continue; }
          k.age++;
          if (k.on) k.env = Math.min(1, k.env + k.att); else k.env -= k.env * k.rel;
          k.f1.tick(k.rng.next()); k.f2.tick(k.f1.bp);
          keys += k.f2.bp * k.env;
        }
        keys *= keysLevel * keysMake * 0.7;
      }
      // rain drops
      let dl = 0, drr = 0;
      if (run > 1e-5 && lv[6]! > 1e-4) {
        if (this.shared.unit() < rainDensity / sr) this.spawnDrop();
        for (const d of this.drops) {
          if (!d.live) continue;
          d.ph += d.f / sr; if (d.ph >= 1) d.ph -= 1;
          d.f *= d.glide;
          const x = Math.sin(2 * Math.PI * d.ph) * d.env;
          d.env *= d.dec;
          if (d.env < 1e-5) d.live = false;
          dl += x * d.gl; drr += x * d.gr;
        }
      }
      // wow phase
      this.wowPh += 0.55 / sr; if (this.wowPh >= 1) this.wowPh -= 1;
      for (let side = 0; side < 2; side++) {
        const s = side ? this.R : this.L;
        let x = 0;
        if (run > 1e-5) {
          const w = s.rng.next() * 0.9;
          const pink = s.pink.next(w);
          const brown = s.brown.next(w);
          const dk = drift * 0.45;
          if (lv[0]! > 1e-4) x += lv[0]! * 0.35 * w * (1 + dk * dr[0]!);
          if (lv[1]! > 1e-4) x += lv[1]! * 1.0 * pink * (1 + dk * dr[1]!);
          if (lv[2]! > 1e-4) x += lv[2]! * 0.5 * brown * (1 + dk * dr[2]!);
          if (lv[3]! > 1e-4) x += lv[3]! * 0.5 * s.velvet.next(s.rng, vRate);
          if (lv[4]! > 1e-4) x += lv[4]! * 0.6 * s.crackle.next(s.rng, cRate);
          if (lv[5]! > 1e-4) { // wind
            const p2 = s.pinkB.next(s.rng.next() * 0.9);
            s.wind1.tick(p2); s.wind2.tick(p2);
            x += lv[5]! * windMake * 0.5 * (s.wind1.bp + 0.6 * s.wind2.bp) * (side ? this.c.gustR : this.c.gustL) * (1 + dk * dr[3]!) * 2;
          }
          if (lv[6]! > 1e-4) { // rain bed + drops
            s.rainHp.tick(pink); s.rainLp.tick(s.rainHp.hp);
            x += lv[6]! * 1.6 * (rainBed * 0.5 * s.rainLp.lp + (side ? drr : dl));
          }
          if (lv[7]! > 1e-4) { // vinyl
            s.crackleHp.tick(s.vinylCrackle.next(s.rng, vCrackleRate));
            s.hissHp.tick(w);
            s.rumble.tick(brown);
            x += lv[7]! * (0.7 * s.crackleHp.hp + vHiss * 0.12 * s.hissHp.hp + vRumble * 1.2 * s.rumble.lp);
          }
          if (lv[8]! > 1e-4) { // room tone
            s.roomLp.tick(pink);
            let m = 0; for (const f of s.modes) { f.tick(brown); m += f.bp; }
            x += lv[8]! * (0.35 * s.roomLp.lp + 0.25 * m) * (1 + dk * dr[4]!);
          }
          if (lv[9]! > 1e-4) { // tape hiss
            s.tapeHp.tick(w); s.tapeLp.tick(s.tapeHp.hp);
            x += lv[9]! * 0.33 * s.tapeLp.lp * (1 + 0.04 * drift * dr[5]!);
          }
          x = (x + mono) * run;
        }
        x += keys;
        // tone
        s.lp.tick(x); s.hp.tick(s.lp.lp);
        x = s.hp.hp;
        // wow: a short modulated delay (pitch wobble on anything tonal)
        const buf = s.wow, mask = buf.length - 1;
        buf[this.wowW & mask] = x;
        const dly = 0.004 * sr + wow * 0.0016 * sr * (Math.sin(2 * Math.PI * this.wowPh) + 0.25 * dr[6]!);
        const rp = this.wowW - dly, ri = Math.floor(rp), fr = rp - ri;
        const a = buf[ri & mask]!, b = buf[(ri + 1) & mask]!;
        x = a + (b - a) * fr;
        if (side) outR[i] = s.dc.tick(x); else outL[i] = s.dc.tick(x);
      }
      this.wowW++;
      // width, then the ceiling
      const m = (outL[i]! + outR[i]!) * 0.5, sd = (outL[i]! - outR[i]!) * 0.5 * width;
      let l = m + sd, r = m - sd;
      const g = this.ceiling.gain(l, r);
      l *= g; r *= g;
      outL[i] = l; outR[i] = r;
      sum2 += l * l + r * r;
      const p = Math.max(Math.abs(l), Math.abs(r)); if (p > peak) peak = p;
    }
    this.peak = peak;
    this.rms = Math.sqrt(sum2 / (2 * n));
  }
}

export { NOISE };
