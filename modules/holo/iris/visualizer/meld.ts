import { clamp, clamp01, mixPalette } from '../color/color';
import type { ArtSample } from '../color/art';
import type { Preset } from './presets';

/**
 * Blend album-art character into a preset.
 *
 * `amount` is the meld mix (0 = preset only, 1 = fully melded). Palette colours
 * are interpolated and a few cheap stats nudge the warp: busy art adds swirl,
 * high-contrast art lifts the wave, bright art widens the zoom, warmth tilts
 * rotation. When no art sample exists callers should pass amount 0 (or skip
 * this function) and the preset is untouched.
 */
export function meldPreset(preset: Preset, art: ArtSample, amount: number): Preset {
  const mix = clamp01(amount);
  if (mix === 0) return preset;
  const { brightness, contrast, busyness, warmth } = art.stats;

  return {
    ...preset,
    palette: mixPalette(preset.palette, art.palette, mix),
    zoom: clamp(preset.zoom * (1 + (brightness - 0.5) * 0.55 * mix), 0.002, 0.04),
    rotation: preset.rotation * (1 + warmth * 0.25 * mix),
    swirl: clamp(preset.swirl + busyness * 0.6 * mix, 0, 2),
    waveAmp: clamp(preset.waveAmp * (1 + contrast * 0.2 * mix), 0.2, 2),
    glow: clamp(preset.glow * (1 + (brightness - 0.5) * 0.4 * mix), 0.2, 2),
    saturation: clamp(preset.saturation * (1 + (1 - brightness) * 0.16 * mix), 0.6, 1.8),
    contrast: clamp(preset.contrast * (1 + (contrast - 0.5) * 0.22 * mix), 0.7, 1.6),
  };
}
