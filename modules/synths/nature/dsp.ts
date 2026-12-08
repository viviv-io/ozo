// The nature bed core: living outdoor scenes, sample by sample, with no Web Audio, so tests run the same code the
// worklet (processor.ts) runs. Everything is synthesised; nothing is a recording and nothing loops:
//   water    brook bubbles (a sine whose pitch rises as it dies), lake lap, waves, rain ticks and a rain bed
//   birds    seeded species of FM chirps that call, and sometimes answer each other across the field; an owl at night
//   insects  crickets (pulse trains, chirp rate follows warmth: Dolbear's law), cicadas, a frog chorus at night
//   fire     crackle, log pops, hiss and embers
//   wind     two wandering band-passes with gusts, and leaves that rustle only in the gusts
//   thunder  rare low rolls when the weather is past stormy; frogs fall silent after one
// Schedulers run once per control block and fire events by Poisson chance, so there is no grid to hear. The noise
// floors are sasas's own parts (Pink, Brown, Crackle, Drift), imported, not copied. A small 4-line FDN holds the
// space; distance is a low-pass, less level and more reverb. A DC blocker and sasas's -1 dBFS ceiling sit on the out.
import { Ceiling, DcBlock, Rng, Svf, onePole } from '../engine/svf';
import { defaults } from '../engine/types';
import { Brown, Crackle, Drift, Pink } from '../texture/dsp';
import { type EventKind, PARAMS, activity } from './params';

const CTRL = 64;
/** The level of a played event when its layer's fader is lower. */
const PLAY = 0.7;
const gwOf = (water: number, waveW: number) => water * 0.9 * waveW;
const TAU = Math.PI * 2;

export interface NatureEvent { kind: EventKind; pan: number; near: number }

export type NatureMessage =
  | { type: 'params'; values: Record<string, number> }
  | { type: 'run'; on: boolean }
  | { type: 'on'; key: number; vel: number }
  | { type: 'off'; key: number }
  | { type: 'fire'; kind: EventKind; vel: number }
  | { type: 'alloff' };

const panL = (p: number) => Math.cos(((p + 1) * Math.PI) / 4);
const panR = (p: number) => Math.sin(((p + 1) * Math.PI) / 4);

interface Bubble { played: boolean; live: boolean; ph: number; f: number; rise: number; env: number; dec: number; gl: number; gr: number }
interface Species { f: number; span: number; notes: number; dur: number; gap: number; contour: number; fmR: number; fmI: number; rate: number; steps: number[]; owl: boolean }
interface BirdVoice {
  live: boolean; sp: Species; note: number; t: number; len: number; gapLen: number; inGap: boolean; ph: number; phm: number;
  gain: number; gl: number; gr: number; lp: Svf; send: number; mul: number; played: boolean;
}
interface Cricket { f: number; pulseHz: number; pulses: number; t: number; period: number; ph: number; g: number; lv: number; gl: number; gr: number }
interface Frog { live: boolean; t: number; len: number; hz: number; ph: number; f1: Svf; f2: Svf; gain: number; gl: number; gr: number }
interface Pop { played: boolean; env: number; dec: number; bp: Svf; gain: number; gl: number; gr: number; noise: number }
interface Wave { played: boolean; live: boolean; t: number; len: number; peak: number; lpL: Svf; lpR: Svf; pan: number }
interface Thunder { live: boolean; t: number; len: number; att: number; peak: number; lpL: Svf; lpR: Svf; wob: Drift }

/** A small 4-line feedback delay network with damping: the air the scene sits in. */
class Fdn {
  private lines: Float32Array[];
  private idx = [0, 0, 0, 0];
  private damp = [0, 0, 0, 0];
  private readonly g = 0.8;
  private readonly d: number;
  outL = 0; outR = 0;
  constructor(sr: number) {
    this.lines = [1117, 1361, 1559, 1801].map((n) => new Float32Array(Math.round((n * sr) / 48000)));
    this.d = onePole(1 / (TAU * 3800), sr);
  }
  tick(xl: number, xr: number): void {
    const o: number[] = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) { const ln = this.lines[i]!; o[i] = ln[this.idx[i]!]!; }
    // Hadamard mix
    const a = o[0]! + o[1]!, b = o[0]! - o[1]!, c = o[2]! + o[3]!, e = o[2]! - o[3]!;
    const m = [(a + c) * 0.5, (b + e) * 0.5, (a - c) * 0.5, (b - e) * 0.5];
    for (let i = 0; i < 4; i++) {
      this.damp[i]! += (m[i]! - this.damp[i]!) * this.d;
      const ln = this.lines[i]!;
      ln[this.idx[i]!] = this.damp[i]! * this.g + (i % 2 === 0 ? xl : xr);
      this.idx[i] = (this.idx[i]! + 1) % ln.length;
    }
    this.outL = o[0]! - o[2]! * 0.6;
    this.outR = o[1]! - o[3]! * 0.6;
  }
}

export class NatureCore {
  readonly sr: number;
  values: Record<string, number> = defaults(PARAMS);
  peak = 0;
  rms = 0;
  /** Events fired since the caller last drained them (trigger out). */
  events: NatureEvent[] = [];

  private rng: Rng;
  private seedNow = -1;
  private species: Species[] = [];
  private owl!: Species;
  private run = 0; private runTarget = 0;
  private readonly runK: number;
  private n = 0;
  private sm = { time: 0.1, near: 0.55, weather: 0.1, warmth: 0.5, water: 0, birds: 0, insects: 0, fire: 0, wind: 0, thunder: 0, room: 0.35, width: 0.85, level: 0.8 };
  private readonly smK: number;

  // noise floors (sasas's parts), one stream per side
  private pinkL = new Pink(); private pinkR = new Pink();
  private pink2L = new Pink(); private pink2R = new Pink();
  private brownL = new Brown(); private brownR = new Brown();
  private pink3L = new Pink(); private pink3R = new Pink(); private pink4L = new Pink(); private pink4R = new Pink();
  private brown2L = new Brown(); private brown2R = new Brown(); private brown3L = new Brown(); private brown3R = new Brown();
  private crkL: Crackle; private crkR: Crackle;
  private nL: Rng; private nR: Rng;

  // water
  private bubbles: Bubble[];
  private brookL: Svf; private brookR: Svf; private brookMove: Drift;
  private lapL: Svf; private lapR: Svf; private swell: Drift;
  private rainL: Svf; private rainR: Svf;
  private waves: Wave[];
  // birds
  private birds: BirdVoice[];
  private answer: { at: number; sp: Species; pan: number }[] = [];
  // insects
  private crickets: Cricket[];
  private cicL: Svf; private cicR: Svf; private cicSwell: Drift; private cicPh = 0;
  private frogs: Frog[];
  private frogQuiet = 0;
  // fire
  private pops: Pop[];
  private hissL: Svf; private hissR: Svf; private crkHpL: Svf; private crkHpR: Svf; private emberL: Svf; private emberR: Svf;
  private hissDrift: Drift; private emberDrift: Drift;
  // wind
  private w1L: Svf; private w1R: Svf; private w2L: Svf; private w2R: Svf; private leafL: Svf; private leafR: Svf;
  private wMove1: Drift; private wMove2: Drift; private gustL: Drift; private gustR: Drift;
  private gustBoost = 0;
  // thunder
  private thunders: Thunder[];
  // out
  private fdn: Fdn;
  private dcL: DcBlock; private dcR: DcBlock;
  private ceiling: Ceiling;
  // control-rate values
  private c = { brookW: 1, lapW: 0, waveW: 0, rain: 0, crick: 0, cicada: 0, frog: 0, chirpRate: 1.5, gustL: 0, gustR: 0, hiss: 0, ember: 0, swell: 0, bubbleCap: 48, crickCap: 12 };

  constructor(sr: number, seed = 4127) {
    this.sr = sr;
    this.rng = new Rng(seed * 2654435761);
    this.nL = new Rng(0x1234567 ^ seed); this.nR = new Rng(0x7654321 ^ (seed * 7919));
    this.runK = onePole(0.08, sr);
    this.smK = onePole(0.12, sr / CTRL);
    const d = (s: number) => new Drift(new Rng(s ^ seed));
    this.crkL = new Crackle(sr); this.crkR = new Crackle(sr);
    this.bubbles = Array.from({ length: 64 }, () => ({ played: false, live: false, ph: 0, f: 0, rise: 1, env: 0, dec: 0, gl: 0, gr: 0 }));
    this.brookL = new Svf(sr, 900, 1.2); this.brookR = new Svf(sr, 900, 1.2); this.brookMove = d(11);
    this.lapL = new Svf(sr, 320, 0.8); this.lapR = new Svf(sr, 320, 0.8); this.swell = d(12);
    this.rainL = new Svf(sr, 1600, 0.7); this.rainR = new Svf(sr, 1600, 0.7);
    this.waves = Array.from({ length: 2 }, () => ({ played: false, live: false, t: 0, len: 1, peak: 0, lpL: new Svf(sr, 300, 0.7), lpR: new Svf(sr, 300, 0.7), pan: 0 }));
    this.birds = Array.from({ length: 8 }, () => ({
      live: false, sp: null as unknown as Species, note: 0, t: 0, len: 1, gapLen: 1, inGap: false, ph: 0, phm: 0, gain: 0, gl: 0, gr: 0,
      lp: new Svf(sr, 10000, 0.7), send: 0, mul: 1, played: false,
    }));
    this.crickets = Array.from({ length: 12 }, () => ({ f: 4500, pulseHz: 30, pulses: 4, t: 0, period: sr, ph: 0, g: 0.05, lv: 0, gl: 0.7, gr: 0.7 }));
    this.cicL = new Svf(sr, 6200, 4); this.cicR = new Svf(sr, 5800, 4); this.cicSwell = d(21);
    this.frogs = Array.from({ length: 4 }, () => ({ live: false, t: 0, len: 1, hz: 100, ph: 0, f1: new Svf(sr, 500, 6), f2: new Svf(sr, 1300, 6), gain: 0, gl: 0, gr: 0 }));
    this.pops = Array.from({ length: 4 }, () => ({ played: false, env: 0, dec: 0, bp: new Svf(sr, 300, 8), gain: 0, gl: 0, gr: 0, noise: 0 }));
    this.hissL = new Svf(sr, 3500, 0.8); this.hissR = new Svf(sr, 3300, 0.8);
    this.crkHpL = new Svf(sr, 700, 0.7); this.crkHpR = new Svf(sr, 700, 0.7);
    this.emberL = new Svf(sr, 160, 0.7); this.emberR = new Svf(sr, 170, 0.7);
    this.hissDrift = d(31); this.emberDrift = d(32);
    this.w1L = new Svf(sr, 500, 3); this.w1R = new Svf(sr, 520, 3); this.w2L = new Svf(sr, 900, 3); this.w2R = new Svf(sr, 950, 3);
    this.leafL = new Svf(sr, 4500, 0.7); this.leafR = new Svf(sr, 4500, 0.7);
    this.wMove1 = d(41); this.wMove2 = d(42); this.gustL = d(43); this.gustR = d(44);
    this.thunders = Array.from({ length: 2 }, () => ({ live: false, t: 0, len: 1, att: 1, peak: 0, lpL: new Svf(sr, 400, 0.7), lpR: new Svf(sr, 400, 0.7), wob: d(51) }));
    this.fdn = new Fdn(sr);
    this.dcL = new DcBlock(sr); this.dcR = new DcBlock(sr);
    this.ceiling = new Ceiling(sr);
    this.reseed(seed);
  }

  get running(): boolean { return this.runTarget > 0; }
  get voices(): number {
    return this.bubbles.filter((b) => b.live).length + this.birds.filter((b) => b.live).length + this.frogs.filter((f) => f.live).length
      + this.crickets.filter((c) => c.lv > 0.01).length + this.thunders.filter((t) => t.live).length;
  }

  set(values: Record<string, number>): void {
    this.values = { ...this.values, ...values };
    const s = Math.round(this.values['seed'] ?? 4127);
    if (s !== this.seedNow) this.reseed(s);
  }
  setRun(on: boolean): void { this.runTarget = on ? 1 : 0; }

  /** New species and places from a seed: the same seed always gives the same scene. */
  private reseed(seed: number): void {
    this.seedNow = seed;
    const r = new Rng((seed * 40503) ^ 0x5bd1e995);
    const u = () => r.unit();
    this.species = Array.from({ length: 6 }, (_, i): Species => {
      const notes = 2 + Math.floor(u() * 6);
      return {
        f: 1900 * 2 ** (u() * 1.4), span: 0.7 + u() * 0.9, notes, dur: 0.04 + u() * 0.14 + (i === 1 ? 0.08 : 0), gap: 0.02 + u() * 0.1,
        contour: Math.floor(u() * 4), fmR: 1 + Math.floor(u() * 3), fmI: u() < 0.4 ? u() * 1.4 : 0, rate: 0.04 + u() * 0.16,
        steps: Array.from({ length: notes }, () => 0.86 + u() * 0.3), owl: false,
      };
    });
    this.owl = { f: 360 + u() * 120, span: 0.94, notes: 2 + Math.floor(u() * 3), dur: 0.32, gap: 0.22, contour: 1, fmR: 2, fmI: 0, rate: 0.05, steps: [1, 0.97, 0.94, 0.9], owl: true };
    this.crickets.forEach((c, i) => {
      c.f = 4100 + u() * 1100; c.pulseHz = 26 + u() * 16; c.pulses = 3 + Math.floor(u() * 3);
      c.t = Math.floor(u() * this.sr); c.period = this.sr; c.g = 0.012 + 0.03 * u();
      const p = (u() * 2 - 1) * 0.9; c.gl = panL(p); c.gr = panR(p); void i;
    });
  }

  private emit(kind: EventKind, pan: number, near: number): void { if (this.events.length < 64) this.events.push({ kind, pan, near }); }

  /** A key: event keys fire their event, any other key from C4 up calls a bird (species by pitch). */
  noteOn(key: number, vel = 0.8): void {
    const map: Record<number, EventKind> = { 60: 'bird', 62: 'bird', 64: 'owl', 72: 'cricket', 74: 'frog', 76: 'pop', 77: 'gust', 79: 'wave', 81: 'drip', 83: 'thunder' };
    const kind = map[key];
    if (kind === 'bird' || (!kind && key >= 48)) this.fire('bird', vel, key % this.species.length);
    else if (kind) this.fire(kind, vel);
  }
  noteOff(_key: number): void { /* events are one-shots */ }
  allOff(): void { for (const b of this.birds) b.live = false; for (const f of this.frogs) f.live = false; this.answer = []; }

  /** Fire one event now. `vel` is closeness (1 is right here). */
  fire(kind: EventKind, vel = 0.8, which = -1): void {
    const pan = this.rng.next() * 0.8;
    const near = Math.max(0, Math.min(1, vel));
    switch (kind) {
      case 'bird': this.startCall(this.species[which >= 0 ? which : Math.floor(this.rng.unit() * this.species.length)]!, pan, near, true); break;
      case 'owl': this.startCall(this.owl, pan, near, true); break;
      case 'cricket': { const c = this.crickets[Math.floor(this.rng.unit() * 4)]!; c.lv = Math.max(c.lv, 0.8 + 0.2 * near); c.t = 0; this.emit('cricket', 0, near); break; }
      case 'frog': this.startFrog(pan, near, true); break;
      case 'pop': this.startPop(pan, 0.5 + 0.5 * near, true); break;
      case 'gust': this.gustBoost = Math.max(this.gustBoost, 0.6 + 0.4 * near); this.emit('gust', 0, near); break;
      case 'wave': this.playWater = 1; this.startWave(0.6 + 0.4 * near, true); break;
      case 'drip': this.playWater = 1; this.spawnBubble(700 + this.rng.unit() * 700, 0.018, 0.25 + 0.35 * near, pan, 2.5, true); this.emit('drip', pan, near); break;
      case 'thunder': this.startThunder(0.5 + 0.5 * near, true); break;
      case 'bubble': this.spawnBubble(500 + this.rng.unit() * 1500, 0.008, 0.15, pan, 1.5); break;
    }
  }

  private spawnBubble(f: number, tau: number, amp: number, pan: number, rise: number, played = false): void {
    const cap = this.c.bubbleCap;
    let slot: Bubble | null = null;
    for (let i = 0; i < cap; i++) { const b = this.bubbles[i]!; if (!b.live) { slot = b; break; } }
    if (!slot) { // the quietest one makes way
      let q = this.bubbles[0]!;
      for (let i = 1; i < cap; i++) if (this.bubbles[i]!.env < q.env) q = this.bubbles[i]!;
      slot = q;
    }
    slot.played = played; slot.live = true; slot.ph = 0; slot.f = f; slot.rise = Math.exp(rise / this.sr); slot.env = amp;
    slot.dec = Math.exp(-1 / (tau * this.sr)); slot.gl = panL(pan); slot.gr = panR(pan);
  }

  private startCall(sp: Species, pan: number, near: number, played = false): void {
    const v = this.birds.find((b) => !b.live) ?? (played ? this.birds.reduce((a, b) => (a.t > b.t ? a : b)) : null);
    if (!v) return;
    const d = 1 - near; // 0 close, 1 far
    v.played = played; v.live = true; v.sp = sp; v.note = 0; v.t = 0; v.inGap = false; v.ph = 0; v.phm = 0;
    v.mul = 0.97 + this.rng.unit() * 0.06; // ±3 % pitch per call
    v.len = Math.max(8, Math.round(sp.dur * (0.85 + 0.3 * this.rng.unit()) * this.sr));
    v.gapLen = Math.max(8, Math.round(sp.gap * (0.85 + 0.3 * this.rng.unit()) * this.sr));
    v.gain = (sp.owl ? 0.28 : 0.2) / (1 + 4 * d);
    v.gl = panL(pan); v.gr = panR(pan);
    v.lp.set(11000 * (1 - d) + 1800 * d, 0.7);
    v.send = 0.12 + 0.6 * d;
    this.emit(sp.owl ? 'owl' : 'bird', pan, near);
  }

  private startFrog(pan: number, near: number, played = false): void {
    const f = this.frogs.find((x) => !x.live);
    if (!f) return;
    f.live = true; f.t = 0; f.len = Math.round((0.12 + this.rng.unit() * 0.2) * this.sr); f.hz = 80 + this.rng.unit() * 70; f.ph = 0;
    f.f1.set(380 + this.rng.unit() * 300, 6); f.f2.set(1050 + this.rng.unit() * 500, 7);
    f.gain = 0.5 / (1 + 3 * (1 - near)); f.gl = panL(pan); f.gr = panR(pan);
    if (played) this.frogQuiet = 0;
    this.emit('frog', pan, near);
  }

  private startPop(pan: number, amp: number, played = false): void {
    const p = this.pops.find((x) => x.env < 1e-4) ?? this.pops[0]!;
    p.env = 1; p.dec = Math.exp(-1 / ((0.004 + this.rng.unit() * 0.01) * this.sr)); p.bp.reset(); p.bp.set(170 + this.rng.unit() * 380, 9);
    p.played = played; if (played) this.playFire = true; p.gain = amp * 0.9; p.gl = panL(pan * 0.5); p.gr = panR(pan * 0.5); p.noise = 0.35;
    this.emit('pop', pan, played ? 1 : 0.7);
  }

  private startWave(peak: number, played = false): void {
    const w = this.waves.find((x) => !x.live) ?? (played ? this.waves[0]! : null);
    if (!w) return;
    w.played = played; w.live = true; w.t = 0; w.len = Math.round((6 + this.rng.unit() * 8) * this.sr); w.peak = peak; w.pan = this.rng.next() * 0.5;
    this.emit('wave', w.pan, peak);
  }

  private startThunder(peak: number, played = false): void {
    const t = this.thunders.find((x) => !x.live) ?? (played ? this.thunders[0]! : null);
    if (!t) return;
    t.live = true; t.t = 0; t.len = Math.round((3 + this.rng.unit() * 5) * this.sr); t.att = Math.round((0.08 + this.rng.unit() * 0.5) * this.sr); t.peak = peak;
    this.frogQuiet = (4 + this.rng.unit() * 4) * this.sr; // frogs stop on a thunderclap and come back one by one
    this.emit('thunder', 0, peak);
  }

  /** Once per control block: smooth the macros, run the schedulers. */
  private control(): void {
    const v = this.values, s = this.sm, k = this.smK;
    const lv = (id: string) => v[id] ?? 0;
    s.time += (lv('scene.time') - s.time) * k; s.near += (lv('scene.near') - s.near) * k; s.weather += (lv('scene.weather') - s.weather) * k;
    s.warmth += (lv('scene.warmth') - s.warmth) * k; s.room += (lv('space.room') - s.room) * k; s.width += (lv('out.width') - s.width) * k;
    s.level += (lv('out.level') - s.level) * k;
    const xy = { time: s.time, near: s.near, weather: s.weather, warmth: s.warmth };
    for (const id of ['water', 'birds', 'insects', 'fire', 'wind', 'thunder'] as const) s[id] += (lv(`${id}.level`) * activity(id, xy) - s[id]) * k;

    const c = this.c, dt = CTRL / this.sr, r = this.rng, light = lv('quality') >= 1;
    c.bubbleCap = light ? 24 : 48; c.crickCap = light ? 6 : 12;
    const shore = lv('water.shore');
    c.brookW = Math.max(0, 1 - 2 * shore); c.lapW = Math.max(0, 1 - Math.abs(shore - 0.5) * 2); c.waveW = Math.max(0, 2 * shore - 1);
    c.rain = Math.max(0, (s.weather - 0.35) / 0.65);
    const night = Math.max(0, Math.min(1, (s.time - 0.45) / 0.3));
    c.crick = s.insects * night; c.cicada = s.insects * (1 - night) * Math.max(0, s.warmth - 0.3) * 1.4;
    c.frog = s.insects * night * Math.min(1, lv('water.level') * 1.5);
    c.chirpRate = 0.7 + 2.3 * s.warmth; // Dolbear: warmer, faster
    c.swell = this.swell.next(0.12 * dt);
    c.gustL = this.gustL.next(0.2 * dt); c.gustR = this.gustR.next(0.2 * dt);
    c.hiss = 0.6 + 0.4 * this.hissDrift.next(0.3 * dt); c.ember = 0.7 + 0.3 * this.emberDrift.next(0.08 * dt);
    this.gustBoost *= Math.exp(-dt / 2.5);
    const m1 = this.wMove1.next(0.07 * dt), m2 = this.wMove2.next(0.09 * dt);
    this.w1L.set(480 * 2 ** (m1 * 0.9), 3); this.w1R.set(500 * 2 ** (m1 * 0.85), 3);
    this.w2L.set(950 * 2 ** (m2 * 0.8), 3); this.w2R.set(1000 * 2 ** (m2 * 0.8), 3);
    const bm = this.brookMove.next(0.15 * dt); this.brookL.set(900 * 2 ** (bm * 0.6), 1.2); this.brookR.set(950 * 2 ** (bm * 0.55), 1.2);
    const chance = (perSec: number) => r.unit() < perSec * dt;

    // water: brook bubbles, lake clunks, waves, rain ticks
    if (s.water > 0.001) {
      const brook = (60 + 340 * s.near) * c.brookW * s.water;
      let nb = brook * dt; while (nb > 0) { if (r.unit() < Math.min(1, nb)) this.spawnBubble(380 * 2 ** (r.unit() * 2.6), 0.003 + r.unit() * 0.012, 0.04 + 0.18 * r.unit() ** 2, r.next() * 0.9, 0.5 + 2.5 * r.unit()); nb -= 1; }
      if (chance(0.7 * c.lapW * s.water)) this.spawnBubble(120 + r.unit() * 140, 0.03, 0.12 * s.water, r.next() * 0.6, 0.3);
      if (c.waveW > 0.05 && !this.waves.some((w) => w.live && w.t < w.len * 0.6) && chance(0.35)) this.startWave(0.5 + 0.5 * r.unit());
      if (c.rain > 0) { let nr = (20 + 380 * c.rain) * dt; while (nr > 0) { if (r.unit() < Math.min(1, nr)) this.spawnBubble(2500 * 2 ** (r.unit() * 1.3), 0.0012 + r.unit() * 0.002, 0.03 + 0.08 * r.unit(), r.next(), 0); nr -= 1; } }
    }
    // birds: each species calls by chance, faster at dawn and when close; an answer may follow
    if (s.birds > 0.001) {
      for (const sp of this.species) if (chance(sp.rate * 3 * s.birds)) this.startCall(sp, r.next() * 0.9, Math.min(1, r.unit() * (0.4 + s.near)));
      if (chance(0.06 * s.birds * night * night * 3)) this.startCall(this.owl, r.next() * 0.8, r.unit() * 0.5);
    }
    for (let i = this.answer.length - 1; i >= 0; i--) {
      const a = this.answer[i]!;
      if ((a.at -= CTRL) <= 0) { this.answer.splice(i, 1); if (s.birds > 0.001) this.startCall(a.sp, a.pan, Math.min(1, r.unit() * (0.3 + s.near))); }
    }
    // insects: how many crickets sing follows the scene; frogs in loose choruses, quiet after thunder
    const want = Math.round(c.crickCap * Math.min(1, c.crick * 1.3));
    for (let i = 0; i < this.crickets.length; i++) { const cr = this.crickets[i]!; const target = i < want ? 1 : 0; cr.lv += (target - cr.lv) * 0.02; }
    if (this.frogQuiet > 0) this.frogQuiet -= CTRL;
    else if (c.frog > 0.01 && chance(0.4 + 1.6 * c.frog)) this.startFrog(r.next() * 0.9, Math.min(1, r.unit() * (0.3 + s.near)));
    // fire: pops now and then
    if (s.fire > 0.001 && chance((0.15 + 0.45 * s.warmth) * Math.min(1, s.fire * 1.5))) this.startPop(r.next() * 0.6, 0.4 + 0.6 * r.unit());
    // thunder: rare, only past stormy
    if (s.thunder > 0.001 && chance(s.thunder / 16)) this.startThunder(0.5 + 0.5 * r.unit());
    this.crkRate = 6 + 60 * s.warmth;
    this.playFire = this.pops.some((p) => p.played && p.env > 1e-4);
    this.playWater = this.bubbles.some((b) => b.live && b.played) || this.waves.some((w) => w.live && w.played) ? 1 : 0;
  }
  private crkRate = 30;
  private playWater = 0;
  private playFire = false;

  /** Fill one block (any length). */
  process(L: Float32Array, R: Float32Array): void {
    const sr = this.sr, s = this.sm, c = this.c;
    let pk = 0, acc = 0;
    for (let i = 0; i < L.length; i++) {
      if (this.n++ % CTRL === 0) this.control();
      this.run += (this.runTarget - this.run) * this.runK;
      let l = 0, r = 0, sl = 0, sr2 = 0;
      const wl = this.nL.next(), wr = this.nR.next();

      // ---- water
      if (s.water > 0.0005 || c.rain > 0 || this.playWater > 0) {
        let bl = 0, br = 0;
        for (let j = 0; j < c.bubbleCap; j++) {
          const b = this.bubbles[j]!; if (!b.live) continue;
          b.ph += (TAU * b.f) / sr; if (b.ph > TAU) b.ph -= TAU;
          const y = Math.sin(b.ph) * b.env;
          if (b.played) { l += y * b.gl * PLAY; r += y * b.gr * PLAY; sl += y * 0.3 * b.gl; sr2 += y * 0.3 * b.gr; }
          else { bl += y * b.gl; br += y * b.gr; }
          b.f *= b.rise; b.env *= b.dec; if (b.env < 1e-4) b.live = false;
        }
        const pL = this.pinkL.next(wl), pR = this.pinkR.next(wr);
        this.brookL.tick(pL); this.brookR.tick(pR);
        const floor = 0.18 * c.brookW;
        this.lapL.tick(this.brownL.next(wl)); this.lapR.tick(this.brownR.next(wr));
        const lap = 0.9 * c.lapW * (0.35 + 0.65 * c.swell * c.swell);
        let wvL = 0, wvR = 0;
        for (const w of this.waves) {
          if (!w.live) continue;
          const u = w.t / w.len;
          const env = u < 0.6 ? Math.sin((u / 0.6) * Math.PI * 0.5) ** 2 : Math.exp(-(u - 0.6) * 7);
          w.lpL.set(250 + 3200 * env, 0.7); w.lpR.set(260 + 3100 * env, 0.7);
          const fizz = u > 0.55 ? env * 0.25 : 0;
          const yl = (w.lpL.tick(this.pink2L.next(wl)) * 1.6 + fizz * wl * 0.3) * env * w.peak * panL(w.pan);
          const yr = (w.lpR.tick(this.pink2R.next(wr)) * 1.6 + fizz * wr * 0.3) * env * w.peak * panR(w.pan);
          if (w.played) { l += yl * PLAY; r += yr * PLAY; } else { wvL += yl; wvR += yr; }
          if (++w.t >= w.len) w.live = false;
        }
        this.rainL.tick(pL); this.rainR.tick(pR);
        const rainBed = 0.5 * c.rain;
        const gw = s.water;
        const wvOut = gwOf(gw, c.waveW);
        l += (bl * 0.95 + this.brookL.bp * floor + this.lapL.lp * lap) * gw + wvL * wvOut + this.rainL.hp * rainBed + bl * 0.3 * c.rain;
        r += (br * 0.95 + this.brookR.bp * floor + this.lapR.lp * lap) * gw + wvR * wvOut + this.rainR.hp * rainBed + br * 0.3 * c.rain;
        sl += bl * 0.15; sr2 += br * 0.15;
      }

      // ---- birds
      for (const v of this.birds) {
        if (!v.live) continue;
        if (v.inGap) {
          if (++v.t >= v.gapLen) { v.inGap = false; v.t = 0; v.note++; if (v.note >= v.sp.notes) this.endCall(v); }
          continue;
        }
        const u = v.t / v.len, sp = v.sp;
        let fm: number;
        switch (sp.contour) {
          case 0: fm = 1 + (sp.span - 1) * u; break;
          case 1: fm = sp.span - (sp.span - 1) * u; break;
          case 2: fm = 1 + (sp.span - 1) * 0.5 * (1 + Math.sin(TAU * 6 * u)); break;
          default: fm = 1 + (sp.span - 1) * u * u;
        }
        const f = sp.f * fm * (sp.steps[v.note] ?? 1) * v.mul;
        v.ph += (TAU * f) / sr; v.phm += (TAU * f * sp.fmR) / sr;
        if (v.ph > TAU) v.ph -= TAU; if (v.phm > TAU) v.phm -= TAU;
        const e = Math.sin(Math.PI * u); const env = e * e;
        const y = v.lp.tick(Math.sin(v.ph + sp.fmI * Math.sin(v.phm)) * env * v.gain) * (v.played ? Math.max(s.birds, PLAY) : s.birds) * 3;
        l += y * v.gl; r += y * v.gr; sl += y * v.send * v.gl; sr2 += y * v.send * v.gr;
        if (++v.t >= v.len) { v.t = 0; v.inGap = true; }
      }

      // ---- insects
      if (c.crick > 0.0005 || this.crickets.some((x) => x.lv > 0.01)) {
        for (let j = 0; j < c.crickCap; j++) {
          const cr = this.crickets[j]!; if (cr.lv < 0.002) continue;
          if (++cr.t >= cr.period) { cr.t = 0; cr.period = Math.round((sr / c.chirpRate) * (0.9 + 0.2 * this.rng.unit())); }
          const pos = (cr.t * cr.pulseHz) / sr, pi = Math.floor(pos);
          cr.ph += (TAU * cr.f) / sr; if (cr.ph > TAU) cr.ph -= TAU;
          if (pi < cr.pulses) {
            const e = Math.sin(Math.PI * (pos - pi));
            const y = Math.sin(cr.ph) * e * e * cr.g * cr.lv * 3.6;
            l += y * cr.gl; r += y * cr.gr; sl += y * 0.25 * cr.gl; sr2 += y * 0.25 * cr.gr;
          }
        }
      }
      if (c.cicada > 0.001) {
        this.cicPh += (TAU * 170) / sr; if (this.cicPh > TAU) this.cicPh -= TAU;
        const am = 0.55 + 0.45 * Math.sin(this.cicPh), sw = 0.5 + 0.5 * this.cicSwell.next(0.25 / sr);
        this.cicL.tick(wl); this.cicR.tick(wr);
        const g = c.cicada * 0.09 * am * sw;
        l += this.cicL.bp * g; r += this.cicR.bp * g;
      }
      for (const f of this.frogs) {
        if (!f.live) continue;
        f.ph += f.hz / sr; let x = 0; if (f.ph >= 1) { f.ph -= 1; x = 1; }
        const e = Math.sin((Math.PI * f.t) / f.len);
        f.f1.tick(x); f.f2.tick(x);
        const y = (f.f1.bp + 0.6 * f.f2.bp) * e * f.gain * (0.4 + s.insects);
        l += y * f.gl; r += y * f.gr; sl += y * 0.3 * f.gl; sr2 += y * 0.3 * f.gr;
        if (++f.t >= f.len) f.live = false;
      }

      // ---- fire
      if (s.fire > 0.0005 || this.playFire) {
        this.crkHpL.tick(this.crkL.next(this.nL, this.crkRate)); this.crkHpR.tick(this.crkR.next(this.nR, this.crkRate));
        const crack = 0.45;
        this.hissL.tick(this.pink3L.next(wl)); this.hissR.tick(this.pink3R.next(wr));
        this.emberL.tick(this.brown2L.next(wr)); this.emberR.tick(this.brown2R.next(wl));
        let pl = 0, pr = 0;
        for (const p of this.pops) {
          if (p.env < 1e-4) continue;
          const y = p.bp.tick((this.rng.unit() < 0.5 ? 1 : -1) * p.env) * p.gain + this.nL.next() * p.env * p.noise;
          const pg = p.played ? PLAY / Math.max(s.fire, 0.05) : 1;
          pl += y * p.gl * pg; pr += y * p.gr * pg; p.env *= p.dec;
        }
        const g = Math.max(s.fire, 0.05);
        const fg = s.fire / g;
        l += (this.crkHpL.hp * crack + this.hissL.bp * 0.05 * c.hiss + this.emberL.lp * 0.5 * c.ember) * g * fg + pl * g;
        r += (this.crkHpR.hp * crack + this.hissR.bp * 0.05 * c.hiss + this.emberR.lp * 0.5 * c.ember) * g * fg + pr * g;
        sl += pl * 0.2 * g; sr2 += pr * 0.2 * g;
      }

      // ---- wind
      const windG = Math.max(s.wind, this.gustBoost * 0.8);
      if (windG > 0.0005) {
        const pL = this.pink4L.next(wr), pR = this.pink4R.next(wl);
        const gL = Math.max(0, 0.45 + 0.55 * c.gustL) + this.gustBoost, gR = Math.max(0, 0.45 + 0.55 * c.gustR) + this.gustBoost;
        this.w1L.tick(pL); this.w2L.tick(pL); this.w1R.tick(pR); this.w2R.tick(pR);
        this.leafL.tick(wl); this.leafR.tick(wr);
        l += ((this.w1L.bp + this.w2L.bp * 0.7) * 0.85 * gL + this.leafL.hp * 0.08 * gL * gL * gL) * windG;
        r += ((this.w1R.bp + this.w2R.bp * 0.7) * 0.85 * gR + this.leafR.hp * 0.08 * gR * gR * gR) * windG;
      }

      // ---- thunder
      for (const t of this.thunders) {
        if (!t.live) continue;
        const u = t.t / t.len;
        const env = t.t < t.att ? t.t / t.att : Math.exp(-((t.t - t.att) / (t.len - t.att)) * 4);
        if (t.t % CTRL === 0) { const cut = 60 + 900 * Math.exp(-u * 4); t.lpL.set(cut, 0.8); t.lpR.set(cut * 1.05, 0.8); }
        const rumble = 0.6 + 0.4 * t.wob.next(4 / sr);
        const y = env * rumble * t.peak * 1.6 * Math.max(0.3, s.thunder + 0.4);
        const yl = t.lpL.tick(this.brown3L.next(wl)) * y, yr = t.lpR.tick(this.brown3R.next(wr)) * y;
        l += yl; r += yr; sl += yl * 0.4; sr2 += yr * 0.4;
        if (++t.t >= t.len) t.live = false;
      }

      // ---- space, width, safety
      this.fdn.tick(sl * 0.5, sr2 * 0.5);
      l += this.fdn.outL * s.room; r += this.fdn.outR * s.room;
      const mid = (l + r) * 0.5, side = (l - r) * 0.5 * s.width;
      l = mid + side; r = mid - side;
      l = this.dcL.tick(l) * s.level * this.run; r = this.dcR.tick(r) * s.level * this.run;
      const g = this.ceiling.gain(l, r);
      l *= g; r *= g;
      L[i] = l; R[i] = r;
      const a = Math.max(Math.abs(l), Math.abs(r)); if (a > pk) pk = a;
      acc += l * l + r * r;
    }
    this.peak = pk;
    this.rms = Math.sqrt(acc / (2 * Math.max(1, L.length)));
  }

  private endCall(v: BirdVoice): void {
    v.live = false;
    if (!v.sp.owl && this.answer.length < 4 && this.rng.unit() < 0.35) {
      // another bird answers from elsewhere in the field
      const other = this.species[Math.floor(this.rng.unit() * this.species.length)]!;
      this.answer.push({ at: Math.round((0.3 + this.rng.unit() * 1.2) * this.sr), sp: this.rng.unit() < 0.5 ? v.sp : other, pan: -Math.sign(v.gr - v.gl) * (0.3 + 0.6 * this.rng.unit()) });
    }
  }
}
