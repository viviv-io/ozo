// The vocoder core: a channel vocoder plus its built-in talker and carriers, sample by sample with no Web Audio, so
// tests render the same code the worklet (processor.ts) runs.
//
// Talker (modulator): vovov (VoxSynth from modules/vox, rendered right here in the audio thread), or whatever arrives
// on the worklet's second input (the mic, a Pool file). A slow AGC brings any talker to the same working level.
// Carrier: a built-in saw, pulse or noise chord, a pipip pulse chord (pipip's own ChipCore), or whatever arrives on
// the first input (another engine played into the vocoder).
// Bands: 16-32 log-spaced band-pass pairs on the talker, envelope followers with attack and release, and matching
// band-pass pairs on the carrier, moved by band shift and formant shift. Unvoiced sounds (s, t, f: more energy
// above 4.5 kHz than below 1.5 kHz) add noise to the carrier, and the talker's own top end can pass through
// (sibilance). Freeze holds the envelopes. Alternate bands pan left and right (spread).
import { blep } from '../chip/processor.js';
import { ChipCore } from '../chip/processor.js';
import type { ChanOut } from '../chip/sequencer';
import { Ceiling, DcBlock, Rng, Svf, onePole } from '../engine/svf';
import { defaults, midiToHz } from '../engine/types';
import { STYLES } from '../../vox/data.gen';
import { VoxSynth } from '../../vox/dsp/synth';
import { BAND_COUNTS, PARAMS, VOX_STYLES } from './params';

const TAU = 4; // the core's adsr.ts time constant
const CHORD_VOICES = 8;
const CTRL = 64;

export type VocoderMessage =
  | { type: 'params'; values: Record<string, number> }
  | { type: 'on'; key: number; vel: number }
  | { type: 'off'; key: number }
  | { type: 'alloff' };

interface ChordVoice { key: number; on: boolean; env: number; att: number; rel: number; hz: number; ph: Float64Array; age: number; rng: Rng }

/** Saw, pulse or noise chord with a linear attack and an exponential release from wherever the level is. */
export class ChordCarrier {
  private v: ChordVoice[];
  constructor(private readonly sr: number) {
    this.v = Array.from({ length: CHORD_VOICES + 2 }, (_, i) => ({ key: -1, on: false, env: 0, att: 0, rel: 0, hz: 0, ph: Float64Array.from([Math.random(), Math.random(), Math.random()]), age: 0, rng: new Rng(77 + i) }));
  }
  get active(): number { return this.v.filter((x) => x.on || x.env > 1e-5).length; }
  noteOn(key: number, vel: number, attack: number): void {
    let x = this.v.find((s) => s.key === key && (s.on || s.env > 1e-5)) ?? this.v.find((s) => !s.on && s.env <= 1e-5);
    if (!x) {
      const held = this.v.filter((s) => s.on).sort((a, b) => b.age - a.age);
      if (held.length >= CHORD_VOICES) { held[0]!.on = false; held[0]!.rel = onePole(0.004, this.sr); }
      x = [...this.v].filter((s) => !s.on).sort((a, b) => a.env - b.env)[0]!;
    }
    x.key = key; x.on = true; x.age = 0; x.hz = midiToHz(key);
    x.att = (1 / Math.max(1, attack * this.sr)) * (0.4 + 0.6 * vel);
  }
  noteOff(key: number, release: number): void {
    for (const s of this.v) if (s.key === key && s.on) { s.on = false; s.rel = onePole(release / TAU, this.sr); }
  }
  allOff(): void { for (const s of this.v) if (s.on || s.env > 0) { s.on = false; s.rel = onePole(0.003, this.sr); } }
  /** One sample: kind 0 saw (three detuned), 1 pulse, 2 noise. */
  tick(kind: number, detune: number, width: number): number {
    let out = 0;
    const sr = this.sr;
    for (const s of this.v) {
      if (!s.on && s.env <= 1e-5) { s.env = 0; continue; }
      s.age++;
      if (s.on) s.env = Math.min(1, s.env + s.att); else s.env -= s.env * s.rel;
      let y = 0;
      if (kind === 2) y = s.rng.next() * 0.9;
      else if (kind === 1) {
        const dt = s.hz / sr, p = (s.ph[0]! + dt) % 1;
        s.ph[0] = p;
        y = (p < width ? 1 : -1) + blep(p, dt) - blep((p - width + 1) % 1, dt) + (1 - 2 * width) * 1; // remove the pulse's DC
        y *= 0.7;
      } else {
        for (let k = 0; k < 3; k++) {
          const cents = (k - 1) * detune * 18;
          const dt = (s.hz * 2 ** (cents / 1200)) / sr;
          let p = s.ph[k]! + dt; if (p >= 1) p -= 1;
          s.ph[k] = p;
          y += (2 * p - 1 - blep(p, dt)) * 0.577;
        }
      }
      out += y * s.env;
    }
    return out * 0.3;
  }
}

/** pipip's chip voice as a carrier: four pulse channels with 4-bit volume steps that fall in steps on release. */
export class PipipCarrier {
  private core: ChipCore;
  private ch: { key: number; v: number; on: boolean; hz: number }[] = Array.from({ length: 4 }, () => ({ key: -1, v: 0, on: false, hz: 440 }));
  private tickLen: number;
  private untilTick = 0;
  private bufL = new Float32Array(1);
  private bufR = new Float32Array(1);
  private dirty = false;
  constructor(private readonly sr: number) {
    this.core = new ChipCore(sr, 4);
    this.core.setOutput({ bits: 8, gain: 1 });
    this.tickLen = Math.round(sr / 60);
  }
  noteOn(key: number, vel: number): void {
    let c = this.ch.find((x) => x.key === key) ?? this.ch.find((x) => !x.on && x.v === 0) ?? this.ch.find((x) => !x.on) ?? this.ch[0]!;
    c.key = key; c.on = true; c.hz = midiToHz(key); c.v = Math.max(1, Math.round(15 * (0.5 + 0.5 * vel))) / 15;
    this.dirty = true;
  }
  noteOff(key: number): void { for (const c of this.ch) if (c.key === key) c.on = false; }
  allOff(): void { for (const c of this.ch) { c.on = false; c.v = 0; } this.dirty = true; }
  tick(width: number, release: number): number {
    if (this.untilTick-- <= 0) {
      this.untilTick = this.tickLen;
      const fall = 1 / Math.max(1, release * 60 / 4); // volume steps lost per tick
      for (const c of this.ch) if (!c.on && c.v > 0) { c.v = Math.max(0, Math.floor((c.v - fall) * 15) / 15); }
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      const states: ChanOut[] = this.ch.map((c) => ({
        wave: 0, f: c.hz, v: c.v, duty: width, noise: 0, trig: false, sample: -1, ring: false, sync: false, filt: false, cutoff: 20000, res: 0,
      }));
      this.core.push(this.core.frame, states);
    }
    this.core.process(this.bufL, this.bufR);
    return this.bufL[0]! * 0.35;
  }
}

/** The band bank: analysis on the talker, synthesis on the carrier. */
class Bands {
  n = 0;
  an: Svf[] = []; an2: Svf[] = []; sy: Svf[] = []; sy2: Svf[] = [];
  env = new Float64Array(32);
  gl = new Float64Array(32); gr = new Float64Array(32);
  key = '';
  constructor(private readonly sr: number) {}
  configure(n: number, lo: number, hi: number, qMul: number, formant: number, spread: number): void {
    const key = [n, lo, hi, qMul, formant, spread].join(',');
    if (key === this.key) return;
    this.key = key;
    if (this.n !== n) {
      this.n = n;
      const mk = () => Array.from({ length: n }, () => new Svf(this.sr));
      this.an = mk(); this.an2 = mk(); this.sy = mk(); this.sy2 = mk();
      this.env.fill(0);
    }
    const r = (hi / lo) ** (1 / (n - 1));
    const q = Math.min(60, Math.max(0.7, (Math.sqrt(r) / (r - 1)) * qMul * 1.4));
    const fs = 2 ** (formant / 12);
    for (let i = 0; i < n; i++) {
      const f = lo * r ** i;
      this.an[i]!.set(f, q); this.an2[i]!.set(f, q);
      this.sy[i]!.set(f * fs, q); this.sy2[i]!.set(f * fs, q);
      const p = spread * (i % 2 ? 1 : -1) * 0.9;
      this.gl[i] = Math.sqrt(1 - p); this.gr[i] = Math.sqrt(1 + p);
    }
  }
}

export class VocoderCore {
  readonly sr: number;
  values: Record<string, number> = defaults(PARAMS);
  peak = 0;
  rms = 0;
  /** True while the envelopes are held. */
  frozen = false;
  readonly vox: VoxSynth;
  private chord: ChordCarrier;
  private pipip: PipipCarrier;
  private bands: Bands;
  private held = new Set<number>();
  private voxNote: number | null = null;
  private style = -1;
  private voxL = new Float32Array(128);
  private voxR = new Float32Array(128);
  private n = 0;
  private agcLevel = 0;
  private agcGain = 1;
  private modHp: Svf; private modLp: Svf;
  private hf = 0; private lf = 0; private u = 0;
  private noise = new Rng(4242);
  private dcL: DcBlock; private dcR: DcBlock;
  private ceiling: Ceiling;
  private atk = 0; private rel = 0;
  private catchArmed = false;
  private catchCount = 0;
  private outGain = 1;

  constructor(sr: number) {
    this.sr = sr;
    this.vox = new VoxSynth(sr);
    this.chord = new ChordCarrier(sr);
    this.pipip = new PipipCarrier(sr);
    this.bands = new Bands(sr);
    this.modHp = new Svf(sr, 4500, 0.7);
    this.modLp = new Svf(sr, 1500, 0.7);
    this.dcL = new DcBlock(sr); this.dcR = new DcBlock(sr);
    this.ceiling = new Ceiling(sr);
    this.control();
  }

  get carrierIsBuiltin(): boolean { return this.values['car.source']! < 4; }
  get activeCarrier(): number { return this.chord.active; }

  set(values: Record<string, number>): void {
    const freezeWas = this.values['voc.freeze'];
    this.values = { ...this.values, ...values };
    const fz = this.values['voc.freeze']!;
    if (fz !== freezeWas) { this.frozen = fz === 1; this.catchArmed = fz === 2 && this.held.size > 0; this.catchCount = 0; }
    this.control();
  }

  private control(): void {
    const v = this.values;
    const si = v['mod.style']!;
    if (si !== this.style) {
      this.style = si;
      const st = STYLES.find((s) => s.id === VOX_STYLES[si]?.id) ?? STYLES[0]!;
      this.vox.setStyle(st);
      this.vox.setControls({ mode: 'poly', layers: false, stutter: false, gate: false, reverb: 0 });
    }
    this.bands.configure(BAND_COUNTS[v['voc.bands']!] ?? 24, v['voc.low']!, v['voc.high']!, v['voc.q']!, v['voc.formant']!, v['voc.spread']!);
    this.atk = onePole(v['voc.attack']! / 1000, this.sr);
    this.rel = onePole(v['voc.release']! / 1000, this.sr);
    this.outGain = 10 ** (v['voc.gain']! / 20);
  }

  private carrierKey(key: number): number { return key + 12 * this.values['car.oct']!; }

  noteOn(key: number, vel = 0.8): void {
    const v = this.values, first = this.held.size === 0;
    this.held.add(key);
    if (first && v['voc.freeze'] === 2) { this.frozen = false; this.catchArmed = true; this.catchCount = 0; }
    const ck = this.carrierKey(key), src = v['car.source']!;
    if (src < 3) this.chord.noteOn(ck, vel, v['car.attack']!);
    else if (src === 3) this.pipip.noteOn(ck, vel);
    if (v['mod.source'] === 0) {
      if (v['mod.notes'] === 0) this.vox.noteOn(key, vel);
      else if (first) { this.voxNote = v['mod.note']!; this.vox.noteOn(this.voxNote, 0.8); }
    }
  }

  noteOff(key: number): void {
    this.held.delete(key);
    const ck = this.carrierKey(key);
    this.chord.noteOff(ck, this.values['car.release']!);
    this.pipip.noteOff(ck);
    if (this.values['mod.notes'] === 0) this.vox.noteOff(key);
    else if (this.held.size === 0 && this.voxNote !== null) { this.vox.noteOff(this.voxNote); this.voxNote = null; }
  }

  allOff(): void {
    this.held.clear();
    this.chord.allOff();
    this.pipip.allOff();
    this.vox.allOff();
    this.voxNote = null;
  }

  /**
   * One block. `carIn` and `modIn` are the worklet's inputs (mono-summed here); either may be empty.
   */
  process(outL: Float32Array, outR: Float32Array, carIn?: readonly Float32Array[], modIn?: readonly Float32Array[]): void {
    const v = this.values, n = outL.length, sr = this.sr, b = this.bands, N = b.n;
    if (this.voxL.length < n) { this.voxL = new Float32Array(n); this.voxR = new Float32Array(n); }
    const modSrc = v['mod.source']!, carSrc = v['car.source']!;
    const useVox = modSrc === 0;
    if (useVox || this.vox.activeVoices > 0) this.vox.process(this.voxL.subarray(0, n), this.voxR.subarray(0, n));
    const shift = v['voc.shift']!, unv = v['voc.unvoiced']!, sib = v['voc.sibilance']!;
    const dry = v['car.dry']!, mon = v['mod.monitor']!, detune = v['car.detune']!, width = v['car.width']!, release = v['car.release']!;
    const comp = (82 / Math.sqrt(N)) * v['voc.q']! ** 0.75 * (carSrc === 2 ? 7 : 1) * this.outGain;
    const agcLvlK = onePole(0.3, sr), agcUp = onePole(1.0, sr), agcDown = onePole(0.05, sr), fol = onePole(0.01, sr);
    const env = b.env, an = b.an, an2 = b.an2, sy = b.sy, sy2 = b.sy2, gl = b.gl, gr = b.gr;
    let sum2 = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      this.n++;
      // talker
      let m = 0;
      if (useVox) m = (this.voxL[i]! + this.voxR[i]!) * 0.5;
      else if (modIn && modIn.length) { for (const ch of modIn) m += ch[i] ?? 0; m /= modIn.length; }
      const a = Math.abs(m);
      this.agcLevel += (a - this.agcLevel) * agcLvlK;
      if (this.agcLevel > 2e-4) {
        const want = Math.min(8, Math.max(0.25, 0.12 / this.agcLevel));
        this.agcGain += (want - this.agcGain) * (want > this.agcGain ? agcUp : agcDown);
      }
      m *= this.agcGain;
      // carrier
      let c = 0;
      if (carSrc < 3) c = this.chord.tick(carSrc, detune, width);
      else if (carSrc === 3) c = this.pipip.tick(width, release);
      else if (carIn && carIn.length) { for (const ch of carIn) c += ch[i] ?? 0; c /= carIn.length; c *= 1.5; }
      // unvoiced detection
      this.modHp.tick(m); this.modLp.tick(m);
      this.hf += (Math.abs(this.modHp.hp) - this.hf) * fol;
      this.lf += (Math.abs(this.modLp.lp) - this.lf) * fol;
      const uu = this.hf / (this.hf + this.lf + 1e-6);
      this.u += ((uu > 0.35 ? (uu - 0.35) / 0.65 : 0) - this.u) * fol;
      const carrierLevel = carSrc < 4 ? Math.min(1, this.chord.active + (carSrc === 3 ? 1 : 0)) : 1;
      c += this.noise.next() * unv * this.u * 0.35 * carrierLevel;
      // bands
      let L = 0, R = 0;
      const frozen = this.frozen;
      for (let k = 0; k < N; k++) {
        if (!frozen) {
          an[k]!.tick(m); an2[k]!.tick(an[k]!.bp);
          const r = Math.abs(an2[k]!.bp), e = env[k]!;
          env[k] = e + (r - e) * (r > e ? this.atk : this.rel);
        }
      }
      for (let k = 0; k < N; k++) {
        const s = k - shift;
        if (s < 0 || s >= N) continue;
        sy[k]!.tick(c); sy2[k]!.tick(sy[k]!.bp);
        const y = sy2[k]!.bp * env[s]!;
        L += y * gl[k]!; R += y * gr[k]!;
      }
      // catch a vowel: freeze once the talker has sounded for 350 ms
      if (this.catchArmed) {
        if (this.agcLevel * this.agcGain > 0.03) this.catchCount++;
        if (this.catchCount > 0.35 * sr) { this.frozen = true; this.catchArmed = false; }
      }
      const extra = sib * this.modHp.hp * 0.6 + dry * c + mon * m * 0.5;
      let l = this.dcL.tick(L * comp + extra), r = this.dcR.tick(R * comp + extra);
      const g = this.ceiling.gain(l, r);
      l *= g; r *= g;
      outL[i] = l; outR[i] = r;
      sum2 += l * l + r * r;
      const p = Math.max(Math.abs(l), Math.abs(r)); if (p > peak) peak = p;
      if (this.n % CTRL === 0 && this.values['voc.freeze'] === 1) this.frozen = true;
    }
    this.peak = peak;
    this.rms = Math.sqrt(sum2 / (2 * n));
  }
}
