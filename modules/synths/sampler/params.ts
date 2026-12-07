// The sampler's controls and presets. Presets are original settings made for this engine; the sounds themselves come
// from a kit (sampler kits hold sound ids and these values, never audio).
import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';

export const MODES = ['Keys', 'One-shot', 'Slices'] as const;
export const OFF_ON = ['Off', 'On'] as const;

export const PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Play', min: 0, max: MODES.length - 1, step: 1, default: 0, options: MODES },
  { id: 'pitch.semis', label: 'Pitch', group: 'Play', min: -24, max: 24, step: 1, default: 0, unit: 'st' },
  { id: 'pitch.fine', label: 'Fine', group: 'Play', min: -50, max: 50, step: 1, default: 0, unit: 'ct' },
  { id: 'glide', label: 'Glide', group: 'Play', min: 0, max: 2, step: 0.001, default: 0, unit: 's' },
  { id: 'reverse', label: 'Reverse', group: 'Play', min: 0, max: 1, step: 1, default: 0, options: OFF_ON },
  { id: 'vel.amount', label: 'Velocity', group: 'Play', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'region.start', label: 'Start', group: 'Region', min: 0, max: 1, step: 0.0001, default: 0 },
  { id: 'region.end', label: 'End', group: 'Region', min: 0, max: 1, step: 0.0001, default: 1 },
  { id: 'loop.on', label: 'Loop', group: 'Loop', min: 0, max: 1, step: 1, default: 0, options: OFF_ON },
  { id: 'loop.start', label: 'Loop start', group: 'Loop', min: 0, max: 1, step: 0.0001, default: 0.25 },
  { id: 'loop.end', label: 'Loop end', group: 'Loop', min: 0, max: 1, step: 0.0001, default: 0.9 },
  { id: 'loop.xfade', label: 'Crossfade', group: 'Loop', min: 0, max: 500, step: 1, default: 30, unit: 'ms' },
  { id: 'slice.sens', label: 'Sensitivity', group: 'Slices', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'slice.base', label: 'First key', group: 'Slices', min: 24, max: 84, step: 1, default: 36 },
  ...filterParams('Filter', 18000),
  ...adsrParams('amp', 'Amp envelope', { attack: 0.002, decay: 0.5, sustain: 1, release: 0.15 }),
  ...adsrParams('filt', 'Filter envelope', { attack: 0.002, decay: 0.4, sustain: 0.5, release: 0.3 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: { 'filter.env': 0, 'filter.res': 0 } },
  {
    name: 'Held Pad',
    values: {
      'loop.on': 1, 'loop.start': 0.3, 'loop.end': 0.85, 'loop.xfade': 180, 'filter.cutoff': 4200, 'filter.res': 1, 'filter.env': 0.8,
      'amp.attack': 0.6, 'amp.decay': 1, 'amp.sustain': 0.85, 'amp.release': 1.6, 'filt.attack': 0.9, 'filt.decay': 1.4, 'filt.sustain': 0.4, 'filt.release': 1.2,
    },
  },
  {
    name: 'Dark Hit',
    values: {
      mode: 1, 'filter.cutoff': 900, 'filter.res': 4, 'filter.env': 3, 'amp.attack': 0.001, 'amp.decay': 0.6, 'amp.sustain': 1, 'amp.release': 0.3,
      'filt.attack': 0.001, 'filt.decay': 0.25, 'filt.sustain': 0, 'filt.release': 0.2,
    },
  },
  {
    name: 'Glide Bass',
    values: {
      'glide': 0.12, 'loop.on': 1, 'loop.xfade': 40, 'filter.cutoff': 700, 'filter.res': 6, 'filter.env': 2.2, 'amp.attack': 0.003, 'amp.sustain': 0.9, 'amp.release': 0.1,
      'filt.attack': 0.002, 'filt.decay': 0.3, 'filt.sustain': 0.2, 'filt.release': 0.15,
    },
  },
  {
    name: 'Chop Pads',
    values: { mode: 2, 'slice.sens': 0.55, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 0.001, 'amp.sustain': 1, 'amp.release': 0.05 },
  },
  { name: 'Backwards', values: { reverse: 1, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 0.02, 'amp.release': 0.4 } },
];
