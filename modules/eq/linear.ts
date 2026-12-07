// beleb's linear-phase path: overlap-save FFT convolution with symmetric FIR kernels built from the analog curve, so
// every band keeps its shape up to Nyquist and nothing is phase-shifted. Our own code.
//
// Sizes at any sample rate: 4096-tap kernels, 2048-sample hops, 8192-point FFTs. Latency = hop + taps/2 = 4096 samples
// (85 ms at 48 kHz), reported to the bus so other paths are delayed to match.
//
// Mid/side bands and left/right bands mix the channels, so the EQ is a 2x2 matrix of zero-phase responses per
// frequency: [YL, YR] = T [XL, XR]. With only stereo/left/right bands T is diagonal (two kernels); any mid or side
// band adds the cross terms (four kernels). Left and right ride one complex FFT (l + j r), and the outputs ride one
// inverse FFT the same way.
//
// When a kernel changes (a moved band, or dynamics), the hop is rendered with the old and the new kernels and
// crossfaded across the hop, so changes are click-free. Dynamics therefore update about 23 times a second here:
// use Zero latency or Analog match for fast dynamics.
import { Fft } from './fft';

export const LIN_TAPS = 4096;
export const LIN_HOP = 2048;
export const LIN_FFT = 8192;
export const LIN_LATENCY = LIN_HOP + LIN_TAPS / 2;

/** The four zero-phase responses on LIN_TAPS/2 + 1 bins (0..Nyquist); cross terms may be null. */
export interface Matrix { ll: Float64Array; rr: Float64Array; lr: Float64Array | null; rl: Float64Array | null }

export class LinearPhase {
  private readonly fft = new Fft(LIN_FFT);
  private readonly kfft = new Fft(LIN_TAPS);
  private readonly window = new Float64Array(LIN_TAPS);
  // Input history (last LIN_FFT samples) and the output queue.
  private readonly inL = new Float64Array(LIN_FFT);
  private readonly inR = new Float64Array(LIN_FFT);
  private fill = 0;
  private readonly outL = new Float64Array(LIN_HOP);
  private readonly outR = new Float64Array(LIN_HOP);
  private outPos = 0;
  // Kernel spectra: current and next, each [ll, rr, lr, rl] as re/im pairs on LIN_FFT bins.
  private cur: Spectra | null = null;
  private next: Spectra | null = null;
  private readonly re = new Float64Array(LIN_FFT);
  private readonly im = new Float64Array(LIN_FFT);
  private readonly re2 = new Float64Array(LIN_FFT);
  private readonly im2 = new Float64Array(LIN_FFT);
  private readonly xr = new Float64Array(LIN_FFT);
  private readonly xi = new Float64Array(LIN_FFT);
  private readonly kr = new Float64Array(LIN_TAPS);
  private readonly ki = new Float64Array(LIN_TAPS);
  /** Kernel builds so far (for tests and the CPU readout). */
  builds = 0;

  constructor() {
    // Blackman window over the kernel: about -58 dB side lobes, so deep cuts stay deep.
    for (let i = 0; i < LIN_TAPS; i++) {
      const p = (2 * Math.PI * i) / (LIN_TAPS - 1);
      this.window[i] = 0.42 - 0.5 * Math.cos(p) + 0.08 * Math.cos(2 * p);
    }
    this.outPos = LIN_HOP; // nothing ready yet: the first hop outputs silence (the latency)
  }

  /** Samples until the next hop starts (a new matrix set before then is used from that hop). */
  get untilHop(): number { return LIN_HOP - this.outPos; }

  /** Queue a new matrix; it takes over (crossfaded) at the next hop. */
  setMatrix(m: Matrix): void { this.next = this.spectra(m); this.builds++; }

  /** Build the FFT_N spectra of the kernels for a matrix. */
  private spectra(m: Matrix): Spectra {
    const one = (resp: Float64Array): { re: Float64Array; im: Float64Array } => {
      // Real, even response on LIN_TAPS bins -> zero-phase impulse -> shift by taps/2 -> window -> pad -> FFT.
      const n = LIN_TAPS, kr = this.kr, ki = this.ki;
      for (let k = 0; k <= n / 2; k++) { kr[k] = resp[k]!; ki[k] = 0; }
      for (let k = n / 2 + 1; k < n; k++) { kr[k] = resp[n - k]!; ki[k] = 0; }
      this.kfft.transform(kr, ki, true);
      const re = new Float64Array(LIN_FFT), im = new Float64Array(LIN_FFT);
      for (let i = 0; i < n; i++) re[i] = kr[(i + n / 2) % n]! * this.window[i]!;
      this.fft.transform(re, im, false);
      return { re, im };
    };
    return { ll: one(m.ll), rr: one(m.rr), lr: m.lr ? one(m.lr) : null, rl: m.rl ? one(m.rl) : null };
  }

  /** Process n samples in place (any n; hops run as the input fills). */
  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let i = 0; i < n; i++) {
      if (this.outPos >= LIN_HOP) { this.hop(); this.outPos = 0; }
      // Shift-free ring: write into the tail of the history (moved once per hop in hop()).
      this.inL[LIN_FFT - LIN_HOP + this.fill] = l[i]!;
      this.inR[LIN_FFT - LIN_HOP + this.fill] = r[i]!;
      this.fill++;
      l[i] = this.outL[this.outPos]!; r[i] = this.outR[this.outPos]!;
      this.outPos++;
    }
  }

  private hop(): void {
    if (this.fill < LIN_HOP) { // first call: nothing collected yet
      this.outL.fill(0); this.outR.fill(0);
      return;
    }
    const N = LIN_FFT, re = this.re, im = this.im;
    for (let i = 0; i < N; i++) { re[i] = this.inL[i]!; im[i] = this.inR[i]!; }
    // Slide the history left by one hop for the next round.
    this.inL.copyWithin(0, LIN_HOP); this.inR.copyWithin(0, LIN_HOP);
    this.fill = 0;
    this.fft.transform(re, im, false);
    this.xr.set(re); this.xi.set(im);
    const fresh = this.next;
    if (fresh) this.next = null;
    const old = this.cur;
    if (!old && !fresh) { this.outL.fill(0); this.outR.fill(0); return; }
    const base = old ?? fresh!;
    this.apply(base, this.re, this.im);
    if (fresh && old) {
      this.apply(fresh, this.re2, this.im2);
      for (let i = 0; i < LIN_HOP; i++) {
        const t = (i + 0.5) / LIN_HOP, o = N - LIN_HOP + i;
        this.outL[i] = this.re[o]! * (1 - t) + this.re2[o]! * t;
        this.outR[i] = this.im[o]! * (1 - t) + this.im2[o]! * t;
      }
    } else {
      for (let i = 0; i < LIN_HOP; i++) { const o = N - LIN_HOP + i; this.outL[i] = this.re[o]!; this.outR[i] = this.im[o]!; }
    }
    if (fresh) this.cur = fresh;
  }

  /** Multiply the stored input spectrum by a kernel set and inverse-transform into re/im (left in re, right in im). */
  private apply(k: Spectra, re: Float64Array, im: Float64Array): void {
    const N = LIN_FFT, xr = this.xr, xi = this.xi;
    for (let i = 0; i < N; i++) {
      const j = (N - i) & (N - 1);
      // Split the packed spectrum: XL = (X[i] + conj X[N-i]) / 2, XR = (X[i] - conj X[N-i]) / 2j.
      const lr = 0.5 * (xr[i]! + xr[j]!), li = 0.5 * (xi[i]! - xi[j]!);
      const rr = 0.5 * (xi[i]! + xi[j]!), ri = -0.5 * (xr[i]! - xr[j]!);
      // YL = Kll XL + Klr XR; YR = Krl XL + Krr XR.
      let ylr = k.ll.re[i]! * lr - k.ll.im[i]! * li, yli = k.ll.re[i]! * li + k.ll.im[i]! * lr;
      let yrr = k.rr.re[i]! * rr - k.rr.im[i]! * ri, yri = k.rr.re[i]! * ri + k.rr.im[i]! * rr;
      if (k.lr) { ylr += k.lr.re[i]! * rr - k.lr.im[i]! * ri; yli += k.lr.re[i]! * ri + k.lr.im[i]! * rr; }
      if (k.rl) { yrr += k.rl.re[i]! * lr - k.rl.im[i]! * li; yri += k.rl.re[i]! * li + k.rl.im[i]! * lr; }
      // Pack Y = YL + j YR.
      re[i] = ylr - yri; im[i] = yli + yrr;
    }
    this.fft.transform(re, im, true);
  }

  reset(): void {
    this.inL.fill(0); this.inR.fill(0); this.outL.fill(0); this.outR.fill(0);
    this.fill = 0; this.outPos = LIN_HOP;
  }
}

interface Spectra {
  ll: { re: Float64Array; im: Float64Array };
  rr: { re: Float64Array; im: Float64Array };
  lr: { re: Float64Array; im: Float64Array } | null;
  rl: { re: Float64Array; im: Float64Array } | null;
}
