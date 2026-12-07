// The one analysis feed: turns an audio source (the ozo bus's master, any AnalyserNode, or precomputed frames for an
// offline render), the transport and the event bus into a SignalFrame each frame. No React; Web Audio only in the
// sources at the bottom, so the feed itself runs in tests and in the offline renderer.
import { drainEvents, type FolofEvent } from './events';
import { bandEnergy, beatPhase, centroid, FlashGuard, flux, logBands, rmsOf, silentFrame, smoothTo, type SignalFrame } from './signals';

/** Something that fills the 32 bands (0..1) and 256 wave samples (-1..1) for now; false when silent or absent. */
export interface AudioSource { read(bands: Float32Array, wave: Float32Array): boolean; dispose?(): void }

export interface FeedOptions {
  /** The beat clock: bpm and the time of a downbeat, or null (then tempo events or an onset estimate are used). */
  transport?: () => { bpm: number; anchor: number; beatsPerBar?: number } | null;
  /** Comfort, read each frame. */
  comfort?: () => { reduceMotion: boolean; noFlashing: boolean };
}

export class SignalFeed {
  readonly frame: SignalFrame = silentFrame();
  private prevBands = new Float32Array(32);
  private bands = new Float32Array(32);
  private onsetG = new FlashGuard();
  private kickG = new FlashGuard();
  private noteG = new FlashGuard();
  private bpm: number | null = null;
  private anchor = 0;
  private motionTarget = 0;
  private held = new Map<string, number>();
  private lastOnsets: number[] = [];

  constructor(public source: AudioSource | null = null, private opts: FeedOptions = {}) {}

  /** Advance to time t (seconds; the same clock events are posted on). */
  step(t: number, dt: number): SignalFrame {
    const f = this.frame, c = this.opts.comfort?.() ?? { reduceMotion: false, noFlashing: false };
    const slow = c.reduceMotion ? 3 : 1, hitScale = c.noFlashing ? 0.5 : 1;
    for (const e of drainEvents(t)) this.event(e);
    const playing = this.source ? this.source.read(this.bands, f.wave) : false;
    if (!playing) { this.bands.fill(0); f.wave.fill(0); }
    f.spectrum.set(this.bands);
    const lvl = Math.min(1, rmsOf(f.wave) * 2.2);
    f.rms = smoothTo(f.rms, lvl, dt, (lvl > f.rms ? 0.03 : 0.35) * slow);
    f.low = smoothTo(f.low, bandEnergy(this.bands, 20, 250), dt, 0.06 * slow);
    f.mid = smoothTo(f.mid, bandEnergy(this.bands, 250, 4000), dt, 0.08 * slow);
    f.high = smoothTo(f.high, bandEnergy(this.bands, 4000, 16000), dt, 0.05 * slow);
    f.centroid = smoothTo(f.centroid, centroid(this.bands), dt, 0.2 * slow);
    const fl = flux(this.prevBands, this.bands) * 6, kfl = flux(this.prevBands, this.bands, 0, 8) * 5;
    this.prevBands.set(this.bands);
    f.onset = this.onsetG.step(Math.min(1, fl), t, dt) * hitScale;
    f.kick = this.kickG.step(Math.min(1, kfl), t, dt) * hitScale;
    if (fl > 0.35) { this.lastOnsets.push(t); if (this.lastOnsets.length > 24) this.lastOnsets.shift(); }
    f.note = this.noteG.step(0, t, dt) * hitScale;
    // transport: an explicit clock, else tempo events, else an estimate from onsets
    const tr = this.opts.transport?.() ?? null;
    const bpm = tr?.bpm ?? this.bpm ?? estimateBpm(this.lastOnsets);
    f.bpm = bpm;
    if (bpm) { const ph = beatPhase(t, bpm, tr?.anchor ?? this.anchor, tr?.beatsPerBar ?? 4); f.beat = ph.beat; f.bar = ph.bar; }
    else { f.beat = (t * 2) % 1; f.bar = (t / 2) % 1; }
    f.motion = smoothTo(f.motion, this.motionTarget, dt, 0.08 * slow);
    this.motionTarget *= Math.exp(-dt / 0.6);
    return f;
  }

  private event(e: FolofEvent) {
    const f = this.frame;
    if (e.type === 'note') {
      const k = `${e.engine}:${e.pitch}`;
      if (e.on) {
        this.held.set(k, e.velocity);
        f.pitch = Math.min(1, Math.max(0, (e.pitch - 24) / 72)); f.vel = e.velocity;
        this.noteG.step(Math.max(0.3, e.velocity), e.at, 0);
      } else this.held.delete(k);
    } else if (e.type === 'motion') {
      if (e.scene !== undefined) f.scene = e.scene;
      if (e.colour !== undefined) f.colour = e.colour;
      if (e.shape !== undefined) f.shape = e.shape;
      if (e.intensity !== undefined) this.motionTarget = Math.max(0, Math.min(1, e.intensity));
    } else if (e.type === 'punch') {
      f.punch = e.on ? Math.min(1, e.amount ?? 1) : 0;
      f.punchKind = e.on ? e.kind : null;
      f.stutterHz = e.on && STUTTERS.has(e.kind) ? Math.min(3, e.rate ?? 2) : 0; // visual stutter capped at 3 Hz
    } else if (e.type === 'section') f.section = e.index;
    else if (e.type === 'tempo') { if (Number.isFinite(e.bpm)) this.bpm = e.bpm; if (e.anchor !== undefined) this.anchor = e.anchor; }
    else if (e.type === 'plock') { /* parameter locks reach the runner through onFolofEvent (they target params) */ }
  }
}

/** Punch moves that make the picture stutter (punup's repeat, triplet and gate; 'stutter' from older senders). */
const STUTTERS = new Set(['stutter', 'repeat', 'triplet', 'gate']);

/** A rough tempo from the gaps between onsets (median gap folded into 80..170 BPM), or null with too few. */
export function estimateBpm(onsets: number[]): number | null {
  if (onsets.length < 6) return null;
  const gaps: number[] = [];
  for (let i = 1; i < onsets.length; i++) { const g = onsets[i]! - onsets[i - 1]!; if (g > 0.1 && g < 2) gaps.push(g); }
  if (gaps.length < 4) return null;
  gaps.sort((a, b) => a - b);
  let bpm = 60 / gaps[Math.floor(gaps.length / 2)]!;
  while (bpm < 80) bpm *= 2;
  while (bpm > 170) bpm /= 2;
  return Math.round(bpm);
}

// ---- sources ---------------------------------------------------------------------------------------------------------

/** Any AnalyserNode (fftSize 2048 suits). */
export function analyserSource(an: AnalyserNode): AudioSource {
  const db = new Float32Array(new ArrayBuffer(an.frequencyBinCount * 4)), td = new Float32Array(new ArrayBuffer(an.fftSize * 4));
  const rate = an.context.sampleRate;
  return {
    read(bands, wave) {
      an.getFloatFrequencyData(db); an.getFloatTimeDomainData(td);
      logBandsInto(db, rate, bands);
      const step = td.length / wave.length;
      let any = 0;
      for (let i = 0; i < wave.length; i++) { const v = td[Math.floor(i * step)]!; wave[i] = v; any = Math.max(any, Math.abs(v)); }
      return any > 1e-4;
    },
  };
}

function logBandsInto(db: Float32Array, rate: number, out: Float32Array) { logBands(db, rate, out); }
export type { SignalFrame };

/** The ozo bus: a tap on the master (post-fader) with an analyser, in the shared AudioContext. Null when the router
 *  can't start (no Web Audio). Release with dispose(). */
export async function busSource(): Promise<AudioSource | null> {
  try {
    const { routing } = await import('../bus');
    const r = routing();
    const tap = r.tap('master', 'post');
    if (!tap) return null;
    const an = r.ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0.6;
    tap.node.connect(an);
    const src = analyserSource(an);
    return { read: src.read, dispose() { try { tap.node.disconnect(an); } catch { /* gone */ } tap.release(); } };
  } catch { return null; }
}

/** Precomputed analysis (the offline renderer): one entry per frame. */
export function framesSource(frames: { bands: number[]; wave: number[] }[], fps: number, clock: () => number): AudioSource {
  return {
    read(bands, wave) {
      const fr = frames[Math.min(frames.length - 1, Math.max(0, Math.round(clock() * fps)))];
      if (!fr) return false;
      for (let i = 0; i < bands.length; i++) bands[i] = fr.bands[i] ?? 0;
      for (let i = 0; i < wave.length; i++) wave[i] = fr.wave[Math.floor((i * fr.wave.length) / wave.length)] ?? 0;
      return true;
    },
  };
}
