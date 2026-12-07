// CHIPCRUSH: a crusher matched to pipip, the chip engine (modules/synths/chip). Four modes:
// - 4-bit: the 16-level grid of pipip's stepped triangle and wave channel (level v in 0..15 plays as v / 7.5 - 1).
// - 8-bit: pipip's 8-bit sample grid (samples.ts q8: round(x * 127) / 127, 255 levels, zero included).
// - NES-ish: pipip has no DAC model, so this is a documented approximation of the NES pulse mixer: the signal is
//   mapped to the sum of two 4-bit pulse levels (0..30) and played through the well-known non-linear pulse-DAC curve
//   95.88 / (8128 / n + 100), centred so silence is silent. The curve squashes the top, so it adds even harmonics
//   (and some DC, which a blocker removes in this mode only).
// - Amiga-ish: pipip's Amiga chip rate (chips.ts, 22050 Hz hold), its 8-bit grid, then an output filter. pipip has
//   no filter here either, so this follows the classic Amiga 500 shape: a fixed one-pole low-pass near 4.4 kHz and
//   the switchable "LED" two-pole Butterworth near 3.3 kHz.
// Volume snaps to the mode's chip volume steps (chips.ts snapVol) and glides over pipip's GLIDE_SECONDS, like its
// channel levels. Mode changes crossfade over 10 ms.
//
// processor.js is not imported: it registers the 'chip-core' worklet processor when loaded in a worklet scope, and
// the FX worklet must not do that. Its numbers are mirrored here and checked against it in chipcrush.test.ts.
import { DcBlock, type EffectDef, type EffectDsp, OnePole, type ParamSpec, Smoother, dbToGain, smoothers, snapAll } from '../core';
import { CHIPS, type Chip, snapVol } from '../../synths/chip/chips';
import { q8 } from '../../synths/chip/samples';
import { Svf } from './crushkit';

/** Mirrors processor.js GLIDE_SECONDS (its level glide). Checked in the test. */
export const PIPIP_GLIDE_SECONDS = 0.0015;
/** Mirrors the 4-bit grid of processor.js tri4 and samples.ts tableFrom: level v (0..15) plays as v / 7.5 - 1. */
export const PIPIP_4BIT_TOP = 15;
const HALF4 = PIPIP_4BIT_TOP / 2;

/** pipip's 4-bit quantiser: nearest of the 16 levels its triangle and wave channel can play. */
export function chip4(x: number): number {
  let v = Math.round((x + 1) * HALF4);
  if (v < 0) v = 0; else if (v > PIPIP_4BIT_TOP) v = PIPIP_4BIT_TOP;
  return v / HALF4 - 1;
}

/** NES pulse-DAC curve (approximation, see header): output for a summed pulse level n in 0..30. */
export const nesPulse = (n: number): number => (n <= 0 ? 0 : 95.88 / (8128 / n + 100));
const NES_TOP = nesPulse(30), NES_MID = nesPulse(15);
/** NES-ish: two 4-bit pulse levels' worth of steps through the non-linear DAC, centred (0 in, 0 out). */
export function chipNes(x: number): number {
  let n = Math.round((x + 1) * 15);
  if (n < 0) n = 0; else if (n > 30) n = 30;
  return (2 * (nesPulse(n) - NES_MID)) / NES_TOP;
}

export const CHIP_MODES = ['4-bit', '8-bit', 'NES-ish', 'Amiga-ish'] as const;
/** Which pipip chip each mode borrows its volume steps from. */
export const MODE_CHIP: readonly Chip[] = [CHIPS.gb, CHIPS.amiga, CHIPS.nes, CHIPS.amiga];
/** Amiga-ish output filter (approximation): fixed one-pole, and the LED two-pole. */
export const AMIGA_RC_HZ = 4400, AMIGA_LED_HZ = 3300;

export const CHIPCRUSH_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Chip', min: 0, max: 3, step: 1, default: 0, options: CHIP_MODES },
  { id: 'drive', label: 'Drive', group: 'Chip', min: 0, max: 18, step: 0.1, default: 0, unit: 'dB' },
  { id: 'rate', label: 'Clock', group: 'Chip', min: 1000, max: 48000, step: 1, default: 48000, unit: 'Hz', curve: 'log' },
  { id: 'led', label: 'LED filter', group: 'Amiga', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },
  { id: 'volume', label: 'Volume', group: 'Output', min: 0, max: 1, step: 0.01, default: 1 },
];

const MODE_FADE_MS = 10;

export class ChipCrushDsp implements EffectDsp {
  private s: Record<string, Smoother>;
  private gain: Smoother; private vol: Smoother; private period: Smoother; private led: Smoother;
  private mode = 0; private prev = 0;
  /** Linear mode crossfade 0..1 (linear spreads the change evenly; a one-pole would put half of it in 1.5 ms). */
  private fade = 1; private readonly fadeStep: number;
  private volRaw = 1;
  private phase = 1e9; private aPhase = 1;
  private readonly held = [0, 0]; private readonly aHeld = [0, 0];
  private readonly rc: OnePole[]; private readonly ledF: Svf[]; private readonly dc: DcBlock[];
  private readonly aRate: number;

  constructor(private readonly sr: number, ms = 20) {
    this.s = smoothers(sr, CHIPCRUSH_PARAMS, ms);
    this.gain = new Smoother(sr, 1, ms);
    this.vol = new Smoother(sr, 1, ms > 0 ? PIPIP_GLIDE_SECONDS * 5000 : 0);
    this.period = new Smoother(sr, 1, ms);
    this.led = new Smoother(sr, 0, ms);
    this.fadeStep = ms > 0 ? 1 / ((MODE_FADE_MS / 1000) * sr) : 1;
    this.rc = [new OnePole(sr, AMIGA_RC_HZ), new OnePole(sr, AMIGA_RC_HZ)];
    this.ledF = [new Svf(sr, AMIGA_LED_HZ), new Svf(sr, AMIGA_LED_HZ)];
    this.dc = [new DcBlock(sr), new DcBlock(sr)];
    this.aRate = CHIPS.amiga.rate;
  }

  setParam(id: string, v: number): void {
    this.s[id]?.set(v);
    if (id === 'drive') this.gain.set(dbToGain(v));
    else if (id === 'rate') this.period.set(Math.max(1, this.sr / v));
    else if (id === 'led') this.led.set(v >= 0.5 ? 1 : 0);
    else if (id === 'volume') { this.volRaw = v; this.vol.set(snapVol(MODE_CHIP[this.mode]!, v)); }
    else if (id === 'mode') {
      const m = Math.max(0, Math.min(3, Math.round(v)));
      if (m !== this.mode) {
        // Start the incoming mode's filters clean (the crossfade hides the start), then fade it in.
        if (m === 2) for (const d of this.dc) d.clear();
        if (m === 3) for (const x of [...this.rc, ...this.ledF]) x.clear();
        this.prev = this.mode; this.mode = m; this.fade = 0;
      }
      this.vol.set(snapVol(MODE_CHIP[m]!, this.volRaw));
    }
  }

  /** One channel through one mode. Amiga keeps its own filter state, so it runs only while audible. */
  private shape(mode: number, c: number, x: number, tick: boolean, aTick: boolean, led: number): number {
    if (mode === 3) {
      if (aTick) this.aHeld[c] = q8(x);
      const y = this.rc[c]!.lp(this.aHeld[c]!);
      const z = this.ledF[c]!.lp(y);
      return y + (z - y) * led;
    }
    if (tick) this.held[c] = x;
    const h = this.held[c]!;
    if (mode === 0) return chip4(h);
    if (mode === 1) return q8(h);
    return this.dc[c]!.run(chipNes(h));
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      const g = this.gain.next(), vol = this.vol.next(), per = this.period.next(), led = this.led.next();
      const f = this.fade = Math.min(1, this.fade + this.fadeStep);
      this.phase += 1;
      const tick = this.phase >= per;
      if (tick) this.phase = this.phase - per >= per ? 0 : this.phase - per;
      // pipip's Amiga clock, no faster than the Clock knob.
      this.aPhase += Math.min(this.aRate, this.sr / per) / this.sr;
      const aTick = this.aPhase >= 1;
      if (aTick) this.aPhase -= Math.floor(this.aPhase);
      for (let c = 0; c < 2; c++) {
        const buf = c === 0 ? l : r;
        let x = buf[i]! * g;
        x = x > 1 ? 1 : x < -1 ? -1 : x; // the DAC's range
        let y = this.shape(this.mode, c, x, tick, aTick, led);
        if (f < 1) y = y * f + this.shape(this.prev, c, x, tick, aTick, led) * (1 - f);
        buf[i] = y * vol;
      }
    }
  }

  snap(): void {
    snapAll(this.s);
    for (const x of [this.gain, this.vol, this.period, this.led]) x.setNow(x.goal);
    this.fade = 1;
    this.prev = this.mode;
  }

  reset(): void {
    this.phase = 1e9; this.aPhase = 1;
    this.held[0] = this.held[1] = 0; this.aHeld[0] = this.aHeld[1] = 0;
    for (const x of [...this.rc, ...this.ledF, ...this.dc]) x.clear();
  }
}

export const CHIPCRUSH: EffectDef = {
  type: 'chipcrush', name: 'Chip crush', line: "pipip's chip grids: 4-bit, 8-bit, an NES-ish DAC curve and Amiga-ish 22 kHz with its filter.",
  params: CHIPCRUSH_PARAMS, tail: 0, create: (sr) => new ChipCrushDsp(sr),
};
