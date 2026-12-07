// An offline render of ozo fm's core voices for tests and tools (never shipped in the page): pipip's ChipCore, two
// wubuw Sub37Cores (the meld) and tumut's DrumCore, the same cores the AudioWorklets run, driven by the composer
// exactly as the page drives them, through the page's bus filters (RBJ biquads, the same curves as Web Audio's).
// The pads and sasas are left out (they are Web Audio graphs or other worklets); both sit under 6-7 kHz low-passes.
// With `colour` set, phrases get the colour pass (colour.ts) and the breaks layer plays through its own filters (the
// rendered loop, as the worker makes it); the atmosphere return is left out (it is low-passed at 5.5 kHz).
import { CHIPS } from '../synths/chip/chips';
import { ChipCore } from '../synths/chip/processor.js';
import { SAMPLES } from '../synths/chip/samples';
import { Sequencer } from '../synths/chip/sequencer';
import { defaults } from '../synths/engine/types';
import { DrumCore } from '../synths/drums/processor.js';
import { VOICE_IDS, voiceValues } from '../synths/drums/params';
import { PARAMS, PRESETS } from '../synths/sub37/params';
import { Sub37Core } from '../synths/sub37/processor.js';
import { Composer, ROWS, songOf, type Phrase } from './compose';
import { blendAt } from './genres';
import { renderPlan } from './breakRender';
import type { AtmosLevel, BreakPlan } from './colour';
import { withColour } from './moments';
import type { Stereo } from '../synths/drums/breaks';
import { kitValues } from './layers';
import { autoMeld, meldAt, wubParams } from './meld';

export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(type: 'lowpass' | 'highpass' | 'highshelf', f: number, sr: number, q = 0.707, gainDb = 0) {
    const w = (2 * Math.PI * f) / sr, cw = Math.cos(w), sw = Math.sin(w), A = 10 ** (gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'highshelf') {
      const al = (sw / 2) * Math.sqrt(2), sa = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cw + sa); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sa);
      a0 = (A + 1) - (A - 1) * cw + sa; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sa;
    } else {
      const al = sw / (2 * q);
      if (type === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; } else { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
      a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

export interface Rendered { sr: number; mix: Float32Array; seconds: number; renderMs: number; phrases: Phrase[] }

/** Render `seconds` of ozo fm at the puck `at` (mono mix), as the page would play it, with the page's bus filters. */
export function renderFm(seconds: number, at: { x: number; y: number }, o: { seed?: number; sr?: number; filters?: boolean; colour?: AtmosLevel } = {}): Rendered {
  const sr = o.sr ?? 48000, seed = o.seed ?? 7, filters = o.filters !== false;
  const comp = new Composer(seed, at);
  comp.setBlend(blendAt(at));
  const write = () => (o.colour === undefined ? comp.next() : withColour(comp.next(), seed, o.colour));
  const slots: [Phrase, Phrase] = [write(), write()];
  const breakAt: { frame: number; plan: BreakPlan; dur: number }[] = [];
  const phrases = [...slots];
  const chip = new ChipCore(sr, 4);
  chip.setSamples([...SAMPLES]);
  chip.setOutput({ pans: CHIPS.nes.channels.map((c) => c.pan), bits: 0, rate: 0 });
  const seq = new Sequencer(songOf(slots[0], slots[1]));
  const acidVals = { ...defaults(PARAMS), ...PRESETS.find((p) => p.name === 'Rubber Acid')!.values, 'aenv.vel': 0.35 };
  const subs = [new Sub37Core(sr, acidVals, 1), new Sub37Core(sr, acidVals, 2)];
  const subGain = [1, 0];
  const drums = new DrumCore(sr, 11);
  let kit = '';
  const setKit = (name: string) => { if (name === kit) return; kit = name; const v = kitValues(name); VOICE_IDS.forEach((id, i) => drums.setParams(i, voiceValues(v, id))); drums.setMix({ drive: v['mix.drive'] ?? 0, crush: 0 }); };

  // Plan: ticks into the chip core; wubuw and tumut events by frame.
  const events: { frame: number; f: () => void }[] = [];
  let t = 0, rows = 0, held: number | null = null, duck = 1;
  while (t < seconds) {
    const tick = seq.next();
    if (tick.k === 0) {
      const slot = tick.order, r = tick.row, d = 15 / seq.tempo, fr = Math.round(t * sr);
      if (r === 0) {
        if (rows > 0) { slots[1 - slot] = write(); phrases.push(slots[1 - slot]!); seq.setSong(songOf(slots[0], slots[1])); }
        seq.groove = slots[slot]!.groove ? [...slots[slot]!.groove!] : null;
      }
      rows++;
      const p = slots[slot]!;
      if (r === 0) { const k = p.kit; events.push({ frame: fr, f: () => setKit(k) }); if (p.fx?.brk) breakAt.push({ frame: fr, plan: p.fx.brk, dur: ROWS * d }); }
      if (r === 0) { const w = p.fx?.brk?.w ?? 0, a = p.fx?.atmos; events.push({ frame: fr, f: () => { duck = (1 - 0.55 * w) * (a ? (a.kind === 'dropout' ? 0 : a.kind === 'breakdown' ? 0.35 : 0.6) : 1); } }); }
      for (const h of p.drums[r] ?? []) { const vi = VOICE_IDS.indexOf(h.v), vel = h.vel; events.push({ frame: fr, f: () => drums.push(fr, vi, vel) }); }
      const sets = meldAt(autoMeld(rows / 16, seed), p.sweepFrom);
      const params = sets.map((s) => wubParams(s, p.acidness)), gains = sets.map((s) => s.gain);
      events.push({ frame: fr, f: () => { subs.forEach((c, i) => { for (const [id, v] of Object.entries(params[i]!)) c.set(id, v); subGain[i] = gains[i]!; }); } });
      const step = p.acid[r], next = (r + 1 < ROWS ? p : slots[1 - slot]!).acid[(r + 1) % ROWS];
      const on = (n: number, v: number, f: number) => events.push({ frame: f, f: () => subs.forEach((c) => c.noteOn(n, v)) });
      const off = (n: number, f: number) => events.push({ frame: f, f: () => subs.forEach((c) => c.noteOff(n)) });
      if (!step || step.note === null) { if (held !== null) { off(held, fr); held = null; } }
      else {
        const vel = step.accent ? 1 : 0.6;
        if (held !== null) { if (held !== step.note) { on(step.note, vel, fr); off(held, fr + 192); } } else on(step.note, vel, fr);
        if (step.slide && next && next.note !== null) held = step.note;
        else { off(step.note, Math.round((t + d * step.len * 0.9 * (step.len === 1 ? 0.6 : 1)) * sr)); held = null; }
      }
    }
    chip.push(Math.round(t * sr), tick.ch);
    t += tick.dur;
  }
  events.sort((a, b) => a.frame - b.frame);

  const frames = Math.round(seconds * sr), B = 128, mix = new Float32Array(frames);
  // The breaks layer, laid out first (as the page plays it: each phrase's loop from its start, at its level, through
  // the layer's high shelf and low-passes, into the drum bus at 0.85).
  const brk = new Float32Array(frames), cache = new Map<string, Stereo>();
  for (const b of breakAt) {
    const a = renderPlan(b.plan, sr, cache), n = Math.min(a.left.length, Math.round(b.dur * sr), frames - b.frame);
    const lvl = b.plan.w * (b.plan.mode === 'drop' ? 0.8 : 1) * 0.85;
    const fs = [new Biquad('highshelf', 5000, sr, 0.707, -8), new Biquad('lowpass', 8000, sr, 0.5), new Biquad('lowpass', b.plan.mode === 'filtered' ? 900 : 9000, sr, 0.6)];
    for (let j = 0; j < n; j++) brk[b.frame + j]! += fs.reduce((v, f) => f.run(v), (a.left[j]! + a.right[j]!) * 0.5) * lvl;
  }
  const L = new Float32Array(B), R = new Float32Array(B), A = new Float32Array(B), A2 = new Float32Array(B), DL = new Float32Array(B), DR = new Float32Array(B);
  const chipF = [new Biquad('highshelf', 4500, sr, 0.707, -9), new Biquad('lowpass', 7500, sr, 0.5)];
  const bassF = [new Biquad('lowpass', 5000, sr, 0.6)];
  const drumF = [new Biquad('highshelf', 6000, sr, 0.707, -6), new Biquad('lowpass', 11000, sr, 0.5)];
  const masterF = [new Biquad('highpass', 28, sr, 0.6), new Biquad('highshelf', 9000, sr, 0.707, -3)];
  const chain = (fs: Biquad[], x: number) => (filters ? fs.reduce((v, f) => f.run(v), x) : x);
  let k = 0;
  const t0 = performance.now();
  for (let i = 0; i < frames; i += B) {
    while (k < events.length && events[k]!.frame < i + B) events[k++]!.f();
    chip.process(L, R);
    subs[0]!.render(A, 0, B);
    subs[1]!.render(A2, 0, B);
    drums.process(DL, DR);
    const n = Math.min(B, frames - i);
    for (let j = 0; j < n; j++) {
      const c = chain(chipF, (L[j]! + R[j]!) * 0.5) * 0.62;
      const b = chain(bassF, (A[j]! * subGain[0]! + A2[j]! * subGain[1]!) * 0.5 * 0.4) * 1.24;
      const dr = chain(drumF, (DL[j]! + DR[j]!) * 0.5) * 0.7 * duck;
      mix[i + j] = chain(masterF, c + b + dr + brk[i + j]!);
    }
  }
  return { sr, mix, seconds, renderMs: performance.now() - t0, phrases };
}

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j]!, ui = im[i + j]!, vr = re[i + j + len / 2]! * cr - im[i + j + len / 2]! * ci, vi = re[i + j + len / 2]! * ci + im[i + j + len / 2]! * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Band levels of a render, averaged over Hann windows: dB of 200 Hz-2 kHz, 8-14 kHz and everything above 8 kHz. */
export function bands(x: Float32Array, sr: number): { mid: number; hi: number; above8k: number; hiUnderMid: number; above8kUnderMid: number; peak: number } {
  const N = 4096, pow = new Float64Array(N / 2);
  let windows = 0, peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  for (let s = 0; s + N <= x.length; s += N) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fft(re, im);
    for (let i = 0; i < N / 2; i++) pow[i]! += re[i]! ** 2 + im[i]! ** 2;
    windows++;
  }
  const sum = (a: number, b: number) => { let v = 0; for (let i = 0; i < N / 2; i++) { const f = (i * sr) / N; if (f >= a && f < b) v += pow[i]!; } return v / Math.max(1, windows); };
  const db = (v: number) => 10 * Math.log10(v + 1e-30);
  const mid = db(sum(200, 2000)), hi = db(sum(8000, 14000)), air = db(sum(8000, sr / 2));
  return { mid, hi, above8k: air, hiUnderMid: mid - hi, above8kUnderMid: mid - air, peak };
}
