/**
 * Original presets. These are parameter sets in the MilkDrop/Butterchurn
 * spirit, written from scratch — no preset files or shader code copied from
 * Butterchurn, Winamp, or anywhere else.
 *
 * Each preset owns a palette plus warp/wave/feedback/speed values. The engine
 * interpolates every number and colour when it blends between presets.
 */

import { parseHex, type Palette } from '../color/color';

export interface Preset {
  id: string;
  name: string;
  blurb: string;
  palette: Palette;
  /** Per-frame radial zoom (normalised to 60fps by the engine). */
  zoom: number;
  /** Per-frame rotation in radians (normalised to 60fps). */
  rotation: number;
  /** Angular turbulence. */
  swirl: number;
  /** Feedback retention per frame, 0..1. */
  decay: number;
  /** Spectrum ring amplitude. */
  waveAmp: number;
  /** Center glow amount. */
  glow: number;
  /** Time multiplier for the preset. */
  speed: number;
  saturation: number;
  contrast: number;
  vignette: number;
  /**
   * Style weights, 0..1. Each one fades a shader motif in or out, so presets
   * with different styles still blend as plain number interpolation.
   * See `styles.ts` for what each motif does.
   */
  mirror: number;
  tunnel: number;
  scope: number;
  torus: number;
}

export const STYLE_KEYS = ['mirror', 'tunnel', 'scope', 'torus'] as const;
export type StyleKey = (typeof STYLE_KEYS)[number];

interface PresetInput extends Omit<Preset, 'palette' | StyleKey> {
  palette: [string, string, string];
  mirror?: number;
  tunnel?: number;
  scope?: number;
  torus?: number;
}

function definePreset(input: PresetInput): Preset {
  return {
    ...input,
    mirror: input.mirror ?? 0,
    tunnel: input.tunnel ?? 0,
    scope: input.scope ?? 0,
    torus: input.torus ?? 0,
    palette: [
      parseHex(input.palette[0]),
      parseHex(input.palette[1]),
      parseHex(input.palette[2]),
    ],
  };
}

export const PRESETS: readonly Preset[] = [
  definePreset({
    id: 'tidal-glass',
    name: 'Tidal Glass',
    blurb: 'Cold water, slow refraction.',
    palette: ['#22d3c5', '#3f6bff', '#d94dff'],
    zoom: 0.011,
    rotation: 0.0016,
    swirl: 0.55,
    decay: 0.976,
    waveAmp: 1,
    glow: 1,
    speed: 1,
    saturation: 1.16,
    contrast: 1.05,
    vignette: 0.85,
  }),
  definePreset({
    id: 'ember-field',
    name: 'Ember Field',
    blurb: 'Heat rising through the frame.',
    palette: ['#ffb347', '#ff4d2e', '#7a1f4f'],
    zoom: 0.014,
    rotation: -0.0012,
    swirl: 0.9,
    decay: 0.972,
    waveAmp: 1.1,
    glow: 0.9,
    speed: 1.12,
    saturation: 1.24,
    contrast: 1.1,
    vignette: 0.9,
  }),
  definePreset({
    id: 'static-bloom',
    name: 'Static Bloom',
    blurb: 'A signal that refuses to sit still.',
    palette: ['#d8ff5c', '#25f0a0', '#4b6bff'],
    zoom: 0.018,
    rotation: 0.0034,
    swirl: 1.2,
    decay: 0.968,
    waveAmp: 1.25,
    glow: 0.8,
    speed: 1.3,
    saturation: 1.3,
    contrast: 1.14,
    vignette: 0.75,
  }),
  definePreset({
    id: 'nocturne',
    name: 'Nocturne',
    blurb: 'Low light, long trails.',
    palette: ['#6d7bff', '#ff6fb5', '#ffd09a'],
    zoom: 0.006,
    rotation: 0.0008,
    swirl: 0.35,
    decay: 0.982,
    waveAmp: 0.82,
    glow: 1.12,
    speed: 0.78,
    saturation: 1.05,
    contrast: 1,
    vignette: 1,
  }),
  definePreset({
    id: 'prism-choir',
    name: 'Prism Choir',
    blurb: 'Six voices, one folded light.',
    palette: ['#8b7dff', '#f4f7ff', '#3fe0c8'],
    zoom: 0.009,
    rotation: 0.0021,
    swirl: 0.62,
    decay: 0.979,
    waveAmp: 0.95,
    glow: 1.04,
    speed: 0.9,
    saturation: 1.12,
    contrast: 1.06,
    vignette: 0.92,
    mirror: 1,
  }),
  definePreset({
    id: 'night-transit',
    name: 'Night Transit',
    blurb: 'Sodium lamps streak past a dark window.',
    palette: ['#ff9a3c', '#1b2f7a', '#a8e6ff'],
    zoom: 0.012,
    rotation: 0.0026,
    swirl: 0.7,
    decay: 0.974,
    waveAmp: 1.05,
    glow: 0.95,
    speed: 1.05,
    saturation: 1.18,
    contrast: 1.08,
    vignette: 0.88,
    tunnel: 1,
  }),
];

export const PRESET_HOLD_SECONDS = 17;
export const PRESET_BLEND_SECONDS = 5.5;

export function presetIndexById(id: string): number {
  return PRESETS.findIndex((preset) => preset.id === id);
}
