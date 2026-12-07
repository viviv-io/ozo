// Copied from ~/sandbox/merope/src/audio/features.ts at tag snapshot/flow-engine.
/**
 * Pure feature-extraction boundary.
 *
 * Everything here takes plain arrays and returns plain numbers, which makes it
 * straightforward to test and to replace with a WASM build later (the exported
 * function names/signatures are the contract). No WebAudio types leak in.
 */

import { clamp, clamp01, lerp } from './color';
import type { AudioBands, BeatInfo, BeatState } from './types';

export interface BeatDetectorOptions {
  /** Minimum gap between onsets, seconds. */
  refractory?: number;
  /** How far above the rolling average an onset must be. */
  threshold?: number;
}

export interface BeatResult {
  state: BeatState;
  beat: BeatInfo;
}

/**
 * Map analyser frequency bins (0..255) to a fixed-size, log-biased spectrum.
 * The low end gets more output bins, which reads better in a radial visual.
 */
export function computeSpectrum(
  frequency: Uint8Array,
  out: Float32Array,
  gain = 1.15,
): Float32Array {
  const size = out.length;
  if (size === 0) return out;
  if (frequency.length === 0) {
    out.fill(0);
    return out;
  }

  const usable = Math.max(1, Math.floor(frequency.length * 0.82));
  for (let i = 0; i < size; i += 1) {
    const t = size === 1 ? 0 : i / (size - 1);
    const sourceIndex = Math.min(usable - 1, Math.floor(Math.pow(t, 1.9) * usable));
    const value = frequency[sourceIndex] / 255;
    // A gentle power curve keeps quiet detail visible without flattening peaks.
    out[i] = clamp01(Math.pow(value, 1.25) * gain);
  }
  return out;
}

/** In-place temporal smoothing; `amount` is the weight of the new frame. */
export function smoothSpectrum(
  current: Float32Array,
  next: Float32Array,
  amount = 0.45,
): Float32Array {
  const k = clamp01(amount);
  const length = Math.min(current.length, next.length);
  for (let i = 0; i < length; i += 1) {
    current[i] = lerp(current[i], next[i], k);
  }
  return current;
}

/** RMS of a -1..1 time-domain buffer, scaled into a useful 0..1 range. */
export function computeLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i] * samples[i];
  }
  return clamp01(Math.sqrt(sum / samples.length) * 3.2);
}

export function computePeak(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i]);
    if (value > peak) peak = value;
  }
  return clamp01(peak);
}

/** Average energy in four broad bands of the normalised spectrum. */
export function computeBands(spectrum: Float32Array): AudioBands {
  const band = (start: number, end: number): number => {
    const from = Math.floor(start * spectrum.length);
    const to = Math.max(from + 1, Math.floor(end * spectrum.length));
    let sum = 0;
    let count = 0;
    for (let i = from; i < to && i < spectrum.length; i += 1) {
      sum += spectrum[i];
      count += 1;
    }
    return count > 0 ? clamp01(sum / count) : 0;
  };
  return {
    bass: band(0, 0.055),
    low: band(0.055, 0.16),
    mid: band(0.16, 0.44),
    high: band(0.44, 1),
  };
}

/** Downsample the analyser's time-domain buffer for the little player scope. */
export function downsampleWaveform(
  samples: Float32Array,
  out: Float32Array,
): Float32Array {
  const size = out.length;
  if (size === 0) return out;
  if (samples.length === 0) {
    out.fill(0);
    return out;
  }
  for (let i = 0; i < size; i += 1) {
    const t = size === 1 ? 0 : i / (size - 1);
    out[i] = samples[Math.min(samples.length - 1, Math.floor(t * samples.length))];
  }
  return out;
}

export function createBeatState(now = 0): BeatState {
  return { average: 0, lastBeatAt: -Infinity, strength: 0, lastSeenAt: now, samples: 0 };
}

/**
 * Cheap adaptive beat detector: compare bass energy with a slow rolling
 * average, require a refractory gap, then decay the pulse. Deliberately simple
 * and deterministic so it can be unit tested.
 */
export function detectBeat(
  state: BeatState,
  bass: number,
  now: number,
  options: BeatDetectorOptions = {},
): BeatResult {
  const refractory = options.refractory ?? 0.19;
  const threshold = options.threshold ?? 1.32;

  const dt = Math.max(0, (now - state.lastSeenAt) / 1000);
  const average =
    state.average + (bass - state.average) * (bass > state.average ? 0.16 : 0.035);
  const sinceLast = (now - state.lastBeatAt) / 1000;
  const level = average * threshold + 0.012;
  const warmedUp = state.samples >= 8;
  const isOnset =
    warmedUp && bass > level && sinceLast >= refractory && bass > 0.06;

  let lastBeatAt = state.lastBeatAt;
  let strength = state.strength;
  if (isOnset) {
    lastBeatAt = now;
    strength = clamp01((bass - level) / Math.max(0.08, average * 1.4) + 0.35);
  } else {
    strength *= Math.exp(-dt / 0.16);
    if (strength < 0.002) strength = 0;
  }

  const since = lastBeatAt === -Infinity ? 0 : Math.max(0, (now - lastBeatAt) / 1000);
  const nextState: BeatState = {
    average: clamp01(average),
    lastBeatAt,
    strength,
    lastSeenAt: now,
    samples: state.samples + 1,
  };

  return {
    state: nextState,
    beat: {
      active: isOnset,
      strength,
      since,
    },
  };
}

export function emptyBands(): AudioBands {
  return { bass: 0, low: 0, mid: 0, high: 0 };
}

export function beatPulse(strength: number): number {
  return clamp(strength, 0, 1);
}
