import { clamp01, mixPalette } from '../color/color';
import {
  PRESET_BLEND_SECONDS,
  PRESET_HOLD_SECONDS,
  type Preset,
} from './presets';

export function smoothstep(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

/** Interpolate every visual parameter and palette colour between two presets. */
export function blendPreset(from: Preset, to: Preset, t: number): Preset {
  const k = clamp01(t);
  return {
    id: k < 0.5 ? from.id : to.id,
    name: k < 0.5 ? from.name : to.name,
    blurb: k < 0.5 ? from.blurb : to.blurb,
    palette: mixPalette(from.palette, to.palette, k),
    zoom: from.zoom + (to.zoom - from.zoom) * k,
    rotation: from.rotation + (to.rotation - from.rotation) * k,
    swirl: from.swirl + (to.swirl - from.swirl) * k,
    decay: from.decay + (to.decay - from.decay) * k,
    waveAmp: from.waveAmp + (to.waveAmp - from.waveAmp) * k,
    glow: from.glow + (to.glow - from.glow) * k,
    speed: from.speed + (to.speed - from.speed) * k,
    saturation: from.saturation + (to.saturation - from.saturation) * k,
    contrast: from.contrast + (to.contrast - from.contrast) * k,
    vignette: from.vignette + (to.vignette - from.vignette) * k,
    mirror: from.mirror + (to.mirror - from.mirror) * k,
    tunnel: from.tunnel + (to.tunnel - from.tunnel) * k,
    scope: from.scope + (to.scope - from.scope) * k,
    torus: from.torus + (to.torus - from.torus) * k,
  };
}

/**
 * 0 while a preset is held, then an eased 0..1 across the blend window.
 * The engine uses the eased value directly in `blendPreset`.
 */
export function presetBlendProgress(
  secondsSinceChange: number,
  hold = PRESET_HOLD_SECONDS,
  blend = PRESET_BLEND_SECONDS,
): number {
  if (!Number.isFinite(secondsSinceChange) || secondsSinceChange <= hold) return 0;
  if (blend <= 0) return 1;
  return smoothstep((secondsSinceChange - hold) / blend);
}

/** Advance with wraparound. */
export function nextPresetIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return (index + 1) % count;
}
