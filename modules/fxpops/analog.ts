// rezer's response curve, for maia-ui's ResponseGraph: the small-signal (linear) response of whichever model is
// chosen, worked out from the same formulas the DSP runs (fx/effects/drivefilter.ts and filter.ts), at the knob
// settings, without drive, modulation or oversampling. A picture of the filter, not a measurement. Pure, so Bun tests
// it.
import { AF_ZDF } from '../fx/effects/analogfilter';
import { formantsAt } from '../fx/effects/drivefilter';

type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: C, b: C): C => { const d = b[0] * b[0] + b[1] * b[1] || 1e-30; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const scale = (a: C, k: number): C => [a[0] * k, a[1] * k];
const mag = (a: C): number => Math.hypot(a[0], a[1]);
const ONE: C = [1, 0];

/** The analog 2-pole denominator at w = f/fc: 1 - w^2 + j k w. */
const den2 = (w: number, k: number): C => [1 - w * w, k * w];

/** Log-spaced frequencies for the graph (20 Hz to 20 kHz). */
export function graphFreqs(n = 320, lo = 20, hi = 20000): Float32Array {
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = lo * (hi / lo) ** (i / (n - 1));
  return f;
}

const LADDER_K = 4.3, SHOW_K = 3.95; // the DSP's full feedback; the picture stops just short of self-oscillation
const BUTTERWORTH_K = Math.SQRT2, K_MIN = 0.035;

/** Complex response at one frequency for the unified values. */
export function responseAt(v: Readonly<Record<string, number>>, f: number, sr = 48000): C {
  const model = Math.round(v.model ?? 0), fc = Math.max(20, v.cutoff ?? 1000), res = v.resonance ?? 0.3;
  const w = f / fc, jw: C = [0, w];
  switch (model) {
    case 0: { // Ladder, tapped after stage `slope`
      const k = Math.min(SHOW_K, LADDER_K * res), p = div(ONE, add(ONE, jw));
      const p2 = mul(p, p), p4 = mul(p2, p2);
      const stages = Math.round(v.slope ?? 3) + 1;
      let tap: C = ONE; for (let i = 0; i < stages; i++) tap = mul(tap, p);
      return scale(div(tap, add(ONE, scale(p4, k))), 1 + 0.5 * LADDER_K * res);
    }
    case 1: { // SVF morph: low-pass to band-pass to high-pass
      const k = 2 - 1.97 * res, d = den2(w, k), m = (v.morph ?? 0) / 4;
      const wLp = Math.max(0, 1 - 2 * m), wHp = Math.max(0, 2 * m - 1), wBp = 1 - wLp - wHp;
      return div(add(add([wLp, 0], scale(jw, wBp)), [-wHp * w * w, 0]), d);
    }
    case 2: { // Comb: feedback through a gentle damping low-pass, tuned to ring at the cutoff and its harmonics
      const fb = 0.985 * res, gin = 1 - 0.7 * fb, dh = Math.min(0.42 * sr * 2, Math.max(6000, 6 * fc));
      const damp = 1 / Math.hypot(1, f / dh), ph = -2 * Math.PI * (f / fc);
      const loop: C = [fb * damp * Math.cos(ph), fb * damp * Math.sin(ph)];
      return scale(div(ONE, [1 - loop[0], -loop[1]]), gin);
    }
    case AF_ZDF: {
      const k = BUTTERWORTH_K + (K_MIN - BUTTERWORTH_K) * res, d = den2(w, k), db = den2(w, BUTTERWORTH_K);
      const lp = div(ONE, d), hp = div([-w * w, 0], d), bp = div(scale(jw, k), d);
      switch (Math.round(v.type ?? 1)) {
        case 0: return lp;
        case 1: return mul(div(ONE, db), lp);
        case 2: return hp;
        case 3: return mul(div([-w * w, 0], db), hp);
        case 4: return bp;
        case 5: return add(ONE, scale(bp, -1));
        default: return add(ONE, scale(bp, 3));
      }
    }
    default: { // Formant: three band-passes on the vowel table, shifted by the cutoff, narrowed by resonance
      const t = formantsAt(v.morph ?? 0), shift = Math.max(0.25, Math.min(4, fc / 1000)), bwScale = 2.5 - 2.1 * res;
      let out: C = [0, 0];
      for (let b = 0; b < 3; b++) {
        const fb = t.f[b]! * shift, k = Math.min(2, (t.bw[b]! * shift * bwScale) / fb), x = f / fb;
        out = add(out, scale(div([0, k * x], den2(x, k)), t.amp[b]!));
      }
      return out;
    }
  }
}

/** The curve in dB at each frequency, output gain included, clamped to +-60 dB. */
export function responseDb(v: Readonly<Record<string, number>>, freqs: ArrayLike<number>): Float32Array {
  const out = new Float32Array(freqs.length), gain = v.output ?? 0;
  for (let i = 0; i < freqs.length; i++) out[i] = Math.max(-60, Math.min(60, 20 * Math.log10(mag(responseAt(v, freqs[i]!)) + 1e-9) + gain));
  return out;
}

/** The graph handle's height for a resonance (0..1), and back: resonance is dragged up and down. */
export const RES_DB = 18;
export const resToDb = (res: number): number => res * RES_DB;
export const dbToRes = (db: number): number => Math.round(Math.max(0, Math.min(1, db / RES_DB)) * 100) / 100;
