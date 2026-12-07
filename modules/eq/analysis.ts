// beleb's analysis helpers for the UI: analyser bins to a log-spaced spectrum, and the collision hint (where another
// track masks this one). Pure, tested.

/**
 * Resample an AnalyserNode's dB bins (getFloatFrequencyData) onto log-spaced `freqs`: each output point takes the
 * power mean of the bins inside its band (at least the nearest bin), so the top end isn't a jagged mess of bins and
 * the bottom isn't stair-stepped. Writes into `out`. `tilt` adds dB per octave above 1 kHz (4.5 makes pink noise and
 * most mixes read flat).
 */
export function logSpectrum(bins: ArrayLike<number>, sampleRate: number, freqs: ArrayLike<number>, out: Float32Array, tilt = 0): Float32Array {
  const n = bins.length, hzPerBin = sampleRate / 2 / n;
  for (let i = 0; i < freqs.length; i++) {
    const f = freqs[i]!;
    const lo = i > 0 ? Math.sqrt(f * freqs[i - 1]!) : f / 1.02, hi = i < freqs.length - 1 ? Math.sqrt(f * freqs[i + 1]!) : f * 1.02;
    let a = Math.max(0, Math.floor(lo / hzPerBin)), b = Math.min(n - 1, Math.ceil(hi / hzPerBin));
    if (b < a) b = a;
    let p = 0, c = 0;
    for (let k = a; k <= b; k++) { const v = bins[k]!; if (Number.isFinite(v)) { p += 10 ** (v / 10); c++; } }
    const db = c ? 10 * Math.log10(p / c + 1e-30) : -120;
    out[i] = db + (tilt ? tilt * Math.log2(f / 1000) : 0);
  }
  return out;
}

export interface Collision { lo: number; hi: number; /** How far the other track sits over this one, dB (at most). */ by: number }

/**
 * Where another track masks this one: frequencies where both are present (this above `floor`, the other above
 * `floor + 6`) and the other is within `margin` dB of this one or louder. Neighbouring points merge; regions narrower
 * than a third of an octave are dropped; at most `max` regions, the strongest first.
 */
export function collisions(freqs: ArrayLike<number>, self: ArrayLike<number>, other: ArrayLike<number>, opts: { floor?: number; margin?: number; max?: number } = {}): Collision[] {
  const floor = opts.floor ?? -66, margin = opts.margin ?? 3, max = opts.max ?? 3;
  const out: Collision[] = [];
  let start = -1, by = -Infinity;
  const close = (end: number) => {
    if (start < 0) return;
    const lo = freqs[start]!, hi = freqs[end]!;
    if (Math.log2(hi / lo) >= 1 / 3) out.push({ lo, hi, by });
    start = -1; by = -Infinity;
  };
  for (let i = 0; i < freqs.length; i++) {
    const s = self[i]!, o = other[i]!;
    const hit = s > floor && o > floor + 6 && o >= s - margin;
    if (hit) { if (start < 0) start = i; by = Math.max(by, o - s); }
    else close(i - 1);
  }
  close(freqs.length - 1);
  return out.sort((a, b) => b.by - a.by).slice(0, max).sort((a, b) => a.lo - b.lo);
}
