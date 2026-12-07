// Copied from ~/sandbox/merope/src/audio/types.ts at tag snapshot/flow-engine.
/**
 * The audio/visual contract.
 *
 * Consumers (renderer, player waveform) only know this interface. Today the
 * implementation is the procedural WebAudio demo source in `demoSource.ts`.
 * A future Spotify/local-capture source can implement the same shape, and the
 * analysis inside `features.ts` can be replaced by a WASM module without
 * touching any UI code.
 */

export const SPECTRUM_SIZE = 256;
export const WAVEFORM_SIZE = 128;

export interface AudioBands {
  bass: number;
  low: number;
  mid: number;
  high: number;
}

export interface BeatInfo {
  active: boolean;
  /** 0..1 pulse, decays after the onset. */
  strength: number;
  /** Seconds since the last detected onset. */
  since: number;
}

export interface BeatState {
  /** Slow rolling average of bass energy. */
  average: number;
  /** Timestamp (ms) of the last accepted onset. */
  lastBeatAt: number;
  /** Decaying pulse, 0..1. */
  strength: number;
  /** Timestamp (ms) of the previous analysis call. */
  lastSeenAt: number;
  /** Number of analysis frames seen; used to warm up the average. */
  samples: number;
}

export interface AudioFrame {
  /** Seconds on a monotonic clock. */
  time: number;
  /** RMS level, 0..1. */
  level: number;
  /** Absolute peak of the time-domain buffer, 0..1. */
  peak: number;
  bands: AudioBands;
  /** Normalised frequency magnitudes, length SPECTRUM_SIZE. */
  spectrum: Float32Array;
  /** Downsampled time-domain signal, length WAVEFORM_SIZE, -1..1. */
  waveform: Float32Array;
  beat: BeatInfo;
}

export interface AudioSource {
  readonly id: string;
  readonly label: string;
  /** Must be called from a user gesture on first use (autoplay rules). */
  play(): Promise<void>;
  pause(): void;
  /** Demo source uses this to change musical key/pattern per track. */
  setSeed(seed: number): void;
  /** Pull the latest analysis. Reuses its internal buffers. */
  getFrame(now?: number): AudioFrame;
  dispose(): void;
}

export function createEmptyFrame(): AudioFrame {
  return {
    time: 0,
    level: 0,
    peak: 0,
    bands: { bass: 0, low: 0, mid: 0, high: 0 },
    spectrum: new Float32Array(SPECTRUM_SIZE),
    waveform: new Float32Array(WAVEFORM_SIZE),
    beat: { active: false, strength: 0, since: 0 },
  };
}

export function silenceFrame(frame: AudioFrame, now: number): AudioFrame {
  frame.time = now;
  frame.level = 0;
  frame.peak = 0;
  frame.bands.bass = 0;
  frame.bands.low = 0;
  frame.bands.mid = 0;
  frame.bands.high = 0;
  frame.spectrum.fill(0);
  frame.waveform.fill(0);
  frame.beat.active = false;
  frame.beat.strength = 0;
  frame.beat.since = 0;
  return frame;
}
