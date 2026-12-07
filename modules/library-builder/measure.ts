// bilib's measurements and tags: plain maths on the rendered samples, no model. Loudness is ITU-R BS.1770-4
// (K-weighting, 400 ms blocks, absolute and relative gates); brightness is the spectral centroid; pitch is a
// normalised autocorrelation (YIN's difference function) on the steady part; onsets come from rises in a short-term
// energy envelope. Tags and the sort order follow from the numbers.
import type { Category, ItemSpec, Measure } from './types';

export interface Audio { left: Float32Array; right: Float32Array; sampleRate: number }

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Biquad coefficients of BS.1770's K-weighting at any sample rate (the pre-filter shelf and the RLB high-pass). */
export function kWeighting(fs: number): { b: number[]; a: number[] }[] {
  // Stage 1: high shelf (+4 dB above ~1.5 kHz). Constants from the standard, re-derived per rate.
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs), Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const s1 = { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  // Stage 2: high-pass at ~38 Hz.
  f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const s2 = { b: [1, -2, 1], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [s1, s2];
}

function biquad(x: Float32Array, { b, a }: { b: number[]; a: number[] }): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0]! * x[i]! + b[1]! * x1 + b[2]! * x2 - a[1]! * y1 - a[2]! * y2;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Integrated loudness in LUFS (stereo, both channels weight 1). -70 or lower for silence. Short items (under one
 *  400 ms block) are measured as a single block. */
export function lufs(a: Audio): number {
  const fs = a.sampleRate, st = kWeighting(fs);
  const ch = [a.left, a.right].map((c) => st.reduce((x, s) => biquad(x, s), c));
  const n = ch[0]!.length;
  const block = Math.round(0.4 * fs), hop = Math.round(0.1 * fs);
  const z: number[] = [];
  const meanSq = (c: Float32Array, s: number, e: number) => { let t = 0; for (let i = s; i < e; i++) t += c[i]! * c[i]!; return t / Math.max(1, e - s); };
  if (n < block) z.push(ch.reduce((t, c) => t + meanSq(c, 0, n), 0));
  else for (let s = 0; s + block <= n; s += hop) z.push(ch.reduce((t, c) => t + meanSq(c, s, s + block), 0));
  const L = (p: number) => -0.691 + 10 * Math.log10(p);
  const abs = z.filter((p) => p > 0 && L(p) > -70);
  if (!abs.length) return -70;
  const rel = L(abs.reduce((t, p) => t + p, 0) / abs.length) - 10;
  const kept = abs.filter((p) => L(p) > rel);
  return r1(L(kept.reduce((t, p) => t + p, 0) / kept.length));
}

/** In-place radix-2 FFT (re, im of power-of-two length). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k]!, ai = im[i + k]!, br = re[i + k + len / 2]!, bi = im[i + k + len / 2]!;
        const tr = br * cr - bi * ci, ti = br * ci + bi * cr;
        re[i + k] = ar + tr; im[i + k] = ai + ti; re[i + k + len / 2] = ar - tr; im[i + k + len / 2] = ai - ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export const mono = (a: Audio): Float32Array => { const m = new Float32Array(a.left.length); for (let i = 0; i < m.length; i++) m[i] = (a.left[i]! + a.right[i]!) / 2; return m; };

/** Energy-weighted spectral centroid over up to 32 Hann frames of 2048, Hz. */
export function centroid(x: Float32Array, fs: number): number {
  const N = 2048;
  if (x.length < N) return 0;
  const frames = Math.min(32, Math.floor(x.length / N));
  const stride = Math.floor((x.length - N) / Math.max(1, frames - 1)) || N;
  let num = 0, den = 0;
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(N), im = new Float64Array(N), o = f * stride;
    for (let i = 0; i < N; i++) re[i] = x[o + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fft(re, im);
    for (let k = 1; k < N / 2; k++) { const m = Math.hypot(re[k]!, im[k]!); num += m * ((k * fs) / N); den += m; }
  }
  return den > 0 ? Math.round(num / den) : 0;
}

/** Fundamental by YIN's cumulative-mean difference over a window from the steady part (after the attack).
 *  Search 30 Hz to 2 kHz. Confidence is 1 minus the dip depth. */
export function pitch(x: Float32Array, fs: number): { hz: number | null; conf: number } {
  const W = Math.min(4096, Math.floor(x.length / 2));
  if (W < 512) return { hz: null, conf: 0 };
  // Start after the loudest point plus 30 ms (past most attacks), inside the file.
  let pk = 0, at = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]!); if (v > pk) { pk = v; at = i; } }
  const start = Math.max(0, Math.min(x.length - 2 * W, at + Math.round(0.03 * fs)));
  const minLag = Math.floor(fs / 2000), maxLag = Math.min(W - 1, Math.ceil(fs / 30));
  const d = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) { let s = 0; for (let i = 0; i < W; i++) { const e = x[start + i]! - x[start + i + lag]!; s += e * e; } d[lag] = s; }
  let run = 0; const cm = new Float64Array(maxLag + 1); cm[0] = 1;
  for (let lag = 1; lag <= maxLag; lag++) { run += d[lag]!; cm[lag] = run > 0 ? (d[lag]! * lag) / run : 1; }
  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag++) if (cm[lag]! < 0.15) { while (lag + 1 <= maxLag && cm[lag + 1]! < cm[lag]!) lag++; best = lag; break; }
  if (best < 0) { let m = Infinity; for (let lag = minLag; lag <= maxLag; lag++) if (cm[lag]! < m) { m = cm[lag]!; best = lag; } }
  const conf = Math.max(0, 1 - cm[best]!);
  if (conf < 0.6) return { hz: null, conf: r1(conf * 10) / 10 };
  // Parabolic refinement.
  const a = cm[best - 1] ?? cm[best]!, b = cm[best]!, c = cm[best + 1] ?? cm[best]!;
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return { hz: Math.round((fs / (best + (Number.isFinite(shift) ? shift : 0))) * 100) / 100, conf: Math.round(conf * 100) / 100 };
}

/** Onsets: 10 ms energy frames; an onset where energy jumps 6 dB over the last 50 ms and is within 30 dB of the peak. */
export function onsets(x: Float32Array, fs: number): number {
  const hop = Math.max(1, Math.round(0.01 * fs));
  const e: number[] = [];
  for (let s = 0; s + hop <= x.length; s += hop) { let t = 0; for (let i = s; i < s + hop; i++) t += x[i]! * x[i]!; e.push(t / hop); }
  const peak = Math.max(...e, 1e-12);
  let count = 0, hold = 0;
  for (let i = 0; i < e.length; i++) {
    if (hold > 0) { hold--; continue; }
    const prev = e.slice(Math.max(0, i - 5), i);
    const base = prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : 0;
    if (e[i]! > peak * 1e-3 && e[i]! > base * 4 + 1e-12) { count++; hold = 5; }
  }
  return count;
}

export function measure(a: Audio): Measure {
  const m = mono(a), fs = a.sampleRate;
  let pk = 0, sq = 0;
  for (const c of [a.left, a.right]) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]!); if (v > pk) pk = v; sq += v * v; }
  const rms = Math.sqrt(sq / Math.max(1, 2 * a.left.length));
  const p = pitch(m, fs);
  return {
    seconds: Math.round((a.left.length / fs) * 1000) / 1000,
    peakDb: r1(db(pk)), lufs: lufs(a), centroid: centroid(m, fs),
    pitchHz: p.hz, pitchConf: p.conf, midi: p.hz ? Math.round((69 + 12 * Math.log2(p.hz / 440)) * 100) / 100 : null,
    onsets: onsets(m, fs), crestDb: r1(db(pk) - db(rms)),
  };
}

const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Tags from the numbers (plus what the spec already says). */
export function tagsFrom(m: Measure, spec?: Pick<ItemSpec, 'category' | 'tags' | 'rootNote'>): string[] {
  const t = new Set(spec?.tags ?? []);
  t.add(m.centroid > 3500 ? 'bright' : m.centroid < 900 ? 'dark' : 'warm');
  if (m.seconds < 0.4) t.add('short'); else if (m.seconds > 4) t.add('long');
  if (m.crestDb > 15) t.add('punchy');
  if (m.lufs > -10) t.add('loud'); else if (m.lufs < -24) t.add('quiet');
  if (m.pitchHz) {
    t.add('tonal');
    const n = Math.round(m.midi!);
    t.add(`note-${NOTE[((n % 12) + 12) % 12]}`);
    if (m.pitchHz < 70) t.add('sub');
  } else t.add('noisy');
  if (m.onsets >= 8) t.add('busy'); else if (m.onsets <= 1) t.add('single-hit');
  // The spec's root wins over a guess if they disagree by more than a semitone (a chord's root is not its pitch).
  if (spec?.rootNote != null && m.midi != null && Math.abs(((m.midi - spec.rootNote) % 12 + 12) % 12) > 1 && Math.abs(((m.midi - spec.rootNote) % 12 + 12) % 12) < 11) t.add('pitch-differs');
  return [...t];
}

const ORDER: Category[] = ['drum-hit', 'drum-loop', 'bass', 'lead', 'stab', 'loop', 'texture', 'fx', 'vocal'];
/** Sort: category, then pitch low to high (unpitched last), then darker first, then shorter first. */
export function sortItems<T extends { spec: Pick<ItemSpec, 'category'>; measure: Measure }>(xs: readonly T[]): T[] {
  return [...xs].sort((a, b) => ORDER.indexOf(a.spec.category) - ORDER.indexOf(b.spec.category)
    || (a.measure.midi ?? 999) - (b.measure.midi ?? 999) || a.measure.centroid - b.measure.centroid || a.measure.seconds - b.measure.seconds);
}
