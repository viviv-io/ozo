/**
 * Binaural beats: a carrier in the left ear and carrier + beat in the right.
 * The beat is only heard over headphones. Perceived beats need a carrier
 * under about 1 kHz and a difference under about 40-50 Hz.
 */

export type BrainBand = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';

export const BANDS: Record<BrainBand, { beat: number; range: [number, number]; label: string }> = {
  delta: { beat: 2, range: [0.5, 4], label: 'Delta · deep rest' },
  theta: { beat: 6, range: [4, 8], label: 'Theta · drift' },
  alpha: { beat: 10, range: [8, 13], label: 'Alpha · calm focus' },
  beta: { beat: 18, range: [13, 30], label: 'Beta · alert' },
  gamma: { beat: 40, range: [30, 50], label: 'Gamma · bright' },
};

export interface BinauralSettings { on: boolean; band: BrainBand | 'follow'; carrier: number; beat: number; level: number }

/** Off, alpha, 200 Hz, quiet. It never starts on its own. */
export const DEFAULT_BINAURAL: BinauralSettings = { on: false, band: 'alpha', carrier: 200, beat: 10, level: 0.15 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function binauralPair(carrier: number, beat: number): { left: number; right: number } {
  const c = clamp(carrier, 60, 500);
  return { left: c, right: c + clamp(beat, 0.5, 50) };
}

/** Energy 0..1 to a beat from 2 Hz (delta) to 18 Hz (beta), on a log scale. */
export function followBeat(energy: number): number {
  return 2 * 9 ** clamp(energy, 0, 1);
}

export function bandOf(beat: number): BrainBand {
  if (beat < 4) return 'delta';
  if (beat < 8) return 'theta';
  if (beat < 13) return 'alpha';
  if (beat < 30) return 'beta';
  return 'gamma';
}

export function resolveBeat(s: BinauralSettings, energy: number): number {
  if (s.band === 'follow') return followBeat(energy);
  const b = BANDS[s.band];
  return s.beat >= b.range[0] && s.beat <= b.range[1] ? s.beat : b.beat;
}
