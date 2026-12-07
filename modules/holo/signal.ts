// What Holo listens to. Any audio analyser that returns this shape can drive it (ozo's audio module does).
export interface HoloSignal {
  playing: boolean;
  /** RMS level 0..1. */
  level: number;
  bass: number; low: number; mid: number; high: number;
  /** Spectral centroid, 0 dark .. 1 bright. */
  brightness: number;
  /** Onset strength this frame, 0..1. */
  onset: number;
}
export const SILENT: HoloSignal = { playing: false, level: 0, bass: 0, low: 0, mid: 0, high: 0, brightness: 0, onset: 0 };
