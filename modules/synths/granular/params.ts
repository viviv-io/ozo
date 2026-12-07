// dusud's controls and presets. Every preset is an original setting made for this engine, each with a one-line why
// (also in the README). The sound itself comes from the panel (a Pool sound, the live input or another engine), so
// a preset never names audio.
import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import { RAND_MODES, WINDOWS } from './dsp';

export const OFF_ON = ['Off', 'On'] as const;

export const PARAMS: readonly ParamSpec[] = [
  { id: 'pos', label: 'Position', group: 'Cloud', min: 0, max: 1, step: 0.001, default: 0.3 },
  { id: 'scan', label: 'Scan speed', group: 'Cloud', min: -2, max: 2, step: 0.01, default: 0, unit: 'x' },
  { id: 'freeze', label: 'Freeze', group: 'Cloud', min: 0, max: 1, step: 1, default: 0, options: OFF_ON },
  { id: 'size', label: 'Grain size', group: 'Cloud', min: 5, max: 1000, step: 0.1, default: 80, unit: 'ms', curve: 'log' },
  { id: 'density', label: 'Density', group: 'Cloud', min: 1, max: 200, step: 0.1, default: 20, unit: '/s', curve: 'log' },
  { id: 'spray', label: 'Spray', group: 'Cloud', min: 0, max: 1000, step: 1, default: 20, unit: 'ms' },
  { id: 'jitter', label: 'Timing jitter', group: 'Cloud', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'pitch.semis', label: 'Pitch', group: 'Pitch', min: -24, max: 24, step: 1, default: 0, unit: 'st' },
  { id: 'pitch.fine', label: 'Fine', group: 'Pitch', min: -100, max: 100, step: 1, default: 0, unit: 'ct' },
  { id: 'pitch.rand', label: 'Random pitch', group: 'Pitch', min: 0, max: 24, step: 0.01, default: 0, unit: 'st' },
  { id: 'pitch.randMode', label: 'Random kind', group: 'Pitch', min: 0, max: RAND_MODES.length - 1, step: 1, default: 0, options: RAND_MODES },
  { id: 'key.track', label: 'Keys track pitch', group: 'Pitch', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'window', label: 'Window', group: 'Grain', min: 0, max: WINDOWS.length - 1, step: 1, default: 0, options: WINDOWS },
  { id: 'reverse', label: 'Reverse chance', group: 'Grain', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'spread', label: 'Stereo spread', group: 'Grain', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'grains.max', label: 'Max grains', group: 'Grain', min: 4, max: 64, step: 1, default: 32 },
  ...filterParams('Filter', 12000),
  ...adsrParams('amp', 'Amp envelope', { attack: 0.05, decay: 0.5, sustain: 1, release: 0.8 }),
  ...adsrParams('filt', 'Filter envelope', { attack: 0.01, decay: 0.6, sustain: 0.6, release: 0.6 }),
];

export interface GranularPreset extends Preset { why: string }

export const PRESETS: readonly GranularPreset[] = [
  { name: 'Init', why: 'Every control at its default: a plain, even cloud at the sound\'s pitch.', values: { 'filter.env': 0, 'filter.res': 0 } },
  {
    name: 'Cloud Pad', why: 'Long, overlapping Hann grains with wide spray smear any sound into a soft, even pad.',
    values: { size: 240, density: 30, spray: 160, jitter: 0.6, 'pitch.rand': 0.12, spread: 0.85, 'filter.cutoff': 6000, 'filter.env': 0.6, 'filter.res': 0.5, 'amp.attack': 0.9, 'amp.release': 2.6 },
  },
  {
    name: 'Shimmer', why: 'Grains jump up by fifths and octaves at random and spread wide: a bright halo over the note.',
    values: { size: 160, density: 42, spray: 90, jitter: 0.7, 'pitch.rand': 24, 'pitch.randMode': 3, spread: 1, reverse: 0.15, 'filter.cutoff': 9000, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 1.2, 'amp.release': 3.2 },
  },
  {
    name: 'Stutter', why: 'One frozen slice repeated by synchronous grains with flat tops: a buffer repeat that keeps time.',
    values: { freeze: 1, size: 110, density: 8, spray: 0, jitter: 0, window: 2, spread: 0.15, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 0.002, 'amp.release': 0.12 },
  },
  {
    name: 'Frozen Texture', why: 'A frozen moment scattered by wide spray and half-reversed Gauss grains: still, but moving inside.',
    values: { freeze: 1, size: 420, density: 24, spray: 380, jitter: 0.85, 'pitch.rand': 0.3, window: 1, reverse: 0.5, spread: 1, 'filter.cutoff': 5200, 'filter.env': 0, 'filter.res': 1, 'amp.attack': 1.5, 'amp.release': 3.5 },
  },
  {
    name: 'Slow Stretch', why: 'Scanning at a quarter speed with dense, overlapping grains stretches a sound four times without changing its pitch.',
    values: { pos: 0, scan: 0.25, size: 120, density: 36, spray: 8, jitter: 0.25, spread: 0.4, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 0.2, 'amp.release': 1.2 },
  },
  {
    name: 'Dust', why: 'Tiny percussive grains at random times and pitches across the whole sound: crackle, rain, dust.',
    values: { size: 12, density: 90, spray: 600, jitter: 1, 'pitch.rand': 7, window: 4, spread: 1, 'grains.max': 24, 'filter.cutoff': 11000, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 0.3, 'amp.release': 1.5 },
  },
  {
    name: 'Reverse Swell', why: 'Every grain plays backwards through a rising window while the head drifts back: the sound breathes in.',
    values: { reverse: 1, window: 5, size: 320, density: 18, spray: 120, jitter: 0.5, scan: -0.3, spread: 0.7, 'filter.cutoff': 7000, 'filter.env': 0, 'filter.res': 0, 'amp.attack': 1.4, 'amp.release': 2 },
  },
  {
    name: 'Low Choir', why: 'Many slightly detuned grains an octave down, darkened by the filter, thicken like a low choir.',
    values: { 'pitch.semis': -12, 'pitch.rand': 0.25, size: 95, density: 55, spray: 35, jitter: 0.5, spread: 0.9, 'filter.cutoff': 2400, 'filter.res': 3, 'filter.env': 0.8, 'amp.attack': 0.35, 'amp.release': 1.4, 'filt.attack': 0.6, 'filt.decay': 1.5 },
  },
];
