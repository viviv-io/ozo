// The level and mono check on the real stage: renders a test mix (a detuned saw chord, a hat-like noise burst and a
// 55 Hz bass) through a SpaceStage in an OfflineAudioContext, once bypassed and once through Space, and measures what
// changed: peak, loudness (an RMS-based LUFS estimate, no K-weighting), the mono sum against the stereo, the worst
// octave-band drop in mono (phase cancellation) and how much of the low end is still in the middle.
// Runs in the browser (window.__ozoSpaceCheck in dev); the maths below is pure and tested in Bun.
import { PROFILES } from './params';
import { SpaceStage } from './stage';

export interface Levels { peakDb: number; lufs: number; monoLufs: number; bands: number[]; lowSideDb: number }
export interface CheckReport {
  engine: string;
  fourD: boolean;
  before: Levels;
  after: Levels;
  /** Mono loudness minus stereo loudness, after Space (dB). A big negative number means cancellation. */
  monoDropDb: number;
  /** Worst octave band, mono after vs mono before (dB, 125 Hz to 8 kHz). */
  worstBandDb: number;
  ok: boolean;
  notes: string[];
}

const db = (x: number) => 20 * Math.log10(Math.max(1e-9, x));
export const BAND_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

/** In-place radix-2 FFT magnitudes of a power-of-two frame (Hann window). */
export function spectrum(frame: Float32Array): Float32Array {
  const n = frame.length, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = frame[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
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
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]!, ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * cr - im[i + k + len / 2]! * ci, vi = re[i + k + len / 2]! * ci + im[i + k + len / 2]! * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  const out = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i]!, im[i]!);
  return out;
}

/** Peak, loudness estimate, mono loudness, octave-band energies of the mono sum (dB) and the side energy below
 *  120 Hz relative to the mid (dB; very negative = the low end is centred). */
export function measure(l: Float32Array, r: Float32Array, sr: number): Levels {
  let peak = 0, st = 0, mo = 0;
  for (let i = 0; i < l.length; i++) {
    peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
    st += (l[i]! ** 2 + r[i]! ** 2) / 2;
    const m = (l[i]! + r[i]!) / 2;
    mo += m * m;
  }
  const N = 4096, bands = BAND_HZ.map(() => 0);
  let lowMid = 0, lowSide = 0;
  const fm = new Float32Array(N), fs = new Float32Array(N);
  for (let start = 0; start + N <= l.length; start += N) {
    for (let i = 0; i < N; i++) { fm[i] = (l[start + i]! + r[start + i]!) / 2; fs[i] = (l[start + i]! - r[start + i]!) / 2; }
    const sm = spectrum(fm), ss = spectrum(fs);
    for (let k = 1; k < N / 2; k++) {
      const hz = (k * sr) / N, e = sm[k]! ** 2;
      BAND_HZ.forEach((b, i) => { if (hz >= b / Math.SQRT2 && hz < b * Math.SQRT2) bands[i]! += e; });
      if (hz < 120) { lowMid += e; lowSide += ss[k]! ** 2; }
    }
  }
  return {
    peakDb: db(peak),
    lufs: 10 * Math.log10(Math.max(1e-12, st / l.length)) - 0.691,
    monoLufs: 10 * Math.log10(Math.max(1e-12, mo / l.length)) - 0.691,
    bands: bands.map((e) => 10 * Math.log10(Math.max(1e-12, e))),
    lowSideDb: 10 * Math.log10(Math.max(1e-12, lowSide) / Math.max(1e-12, lowMid)),
  };
}

/** Judge a before/after pair. Limits: mono no more than 3 dB under stereo, no octave band down more than 6 dB in
 *  mono against the dry mono, no peak over -0.3 dBFS, low end (below 120 Hz) at least 20 dB more mid than side. */
export function judge(engine: string, fourD: boolean, before: Levels, after: Levels): CheckReport {
  const monoDropDb = after.monoLufs - after.lufs;
  const worstBandDb = Math.min(...after.bands.map((b, i) => b - before.bands[i]!));
  const notes: string[] = [];
  if (monoDropDb < -3) notes.push(`mono is ${(-monoDropDb).toFixed(1)} dB under stereo`);
  if (worstBandDb < -6) notes.push(`an octave band drops ${(-worstBandDb).toFixed(1)} dB in mono`);
  if (after.peakDb > -0.3) notes.push(`peaks at ${after.peakDb.toFixed(1)} dBFS`);
  if (after.lowSideDb > -20) notes.push(`low end not centred (side ${after.lowSideDb.toFixed(1)} dB)`);
  return { engine, fourD, before, after, monoDropDb, worstBandDb, ok: notes.length === 0, notes };
}

/** The test mix, built in an offline context. Stereo on purpose (detune differs per side), like a wide patch. */
function testMix(ctx: OfflineAudioContext, dest: AudioNode, seconds: number): void {
  const merge = ctx.createChannelMerger(2);
  merge.connect(dest);
  [[55, 'sine', 0.35, 0], [220, 'sawtooth', 0.05, -7], [277.2, 'sawtooth', 0.05, 5], [329.6, 'sawtooth', 0.05, 9]].forEach(([hz, type, g, det]) => {
    for (const ch of [0, 1]) {
      const o = ctx.createOscillator();
      o.type = type as OscillatorType;
      o.frequency.value = hz as number;
      o.detune.value = ch ? (det as number) : -(det as number);
      const gg = ctx.createGain();
      gg.gain.value = g as number;
      o.connect(gg).connect(merge, 0, ch);
      o.start(0); o.stop(seconds);
    }
  });
  const n = Math.round(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (const ch of [0, 1]) { const d = buf.getChannelData(ch); let s = 12345 + ch; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = ((s / 4294967296) * 2 - 1) * 0.04 * ((i % 6000) < 900 ? 1 : 0.1); } }
  const src = ctx.createBufferSource(); src.buffer = buf;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 5000;
  src.connect(hp).connect(merge, 0, 0); hp.connect(merge, 0, 1);
  src.start(0);
}

async function render(engine: string, fourD: boolean, through: boolean, seconds: number, sr: number): Promise<Levels> {
  const ctx = new OfflineAudioContext(2, Math.round(sr * seconds), sr);
  let dest: AudioNode = ctx.destination;
  if (through) {
    // The checks render with the room's local convolver, never the bus.
    const st = new SpaceStage(ctx, { engineId: engine, bpm: 120, fourD });
    st.output.connect(ctx.destination);
    dest = st.input;
  }
  testMix(ctx, dest, seconds);
  const out = await ctx.startRendering();
  // Skip the first half second (filters settle, oscillators start).
  const skip = Math.round(sr * 0.5);
  return measure(out.getChannelData(0).subarray(skip), out.getChannelData(1).subarray(skip), sr);
}

/** Check one engine's profile (or every profile), with 4D on and off. */
export async function spaceCheck(engines: readonly string[] = Object.keys(PROFILES), seconds = 6, sr = 44100): Promise<CheckReport[]> {
  const out: CheckReport[] = [];
  for (const e of engines) {
    const before = await render(e, false, false, seconds, sr);
    for (const fourD of [false, true]) out.push(judge(e, fourD, before, await render(e, fourD, true, seconds, sr)));
  }
  return out;
}
