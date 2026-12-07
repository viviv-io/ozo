// nemen's controls and presets. Presets are original settings made for this engine; the sound itself is whatever was
// caught, so a preset is a way of playing and wearing it, never audio.
import type { ParamSpec, Preset } from '../engine/types';

export const MODES = ['One-shot', 'Keys', 'Slices', 'Freeze'] as const;
export const MODE_ONESHOT = 0, MODE_KEYS = 1, MODE_SLICES = 2, MODE_FREEZE = 3;
export const OFF_ON = ['Off', 'On'] as const;
/** kerek's retro characters (yesey, effects/retro.ts RETRO_MODES), by index: the lofi chain's first slot. */
export const CHARACTERS = ['Radio', 'Gramophone', 'Announcer', 'Tape', 'Vinyl', 'Lofi'] as const;

export const PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Play', min: 0, max: MODES.length - 1, step: 1, default: MODE_KEYS, options: MODES },
  { id: 'speed', label: 'Varispeed', group: 'Play', min: 0.25, max: 2, step: 0.001, default: 1, unit: 'x', curve: 'log' },
  { id: 'reverse', label: 'Reverse', group: 'Play', min: 0, max: 1, step: 1, default: 0, options: OFF_ON },
  { id: 'catch.seconds', label: 'Catch last', group: 'Catch', min: 1, max: 60, step: 1, default: 8, unit: 's' },
  { id: 'catch.trim', label: 'Trim silence', group: 'Catch', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'region.start', label: 'Start', group: 'Region', min: 0, max: 1, step: 0.0001, default: 0 },
  { id: 'region.end', label: 'End', group: 'Region', min: 0, max: 1, step: 0.0001, default: 1 },
  { id: 'slice.sens', label: 'Sensitivity', group: 'Slices', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'slice.base', label: 'First key', group: 'Slices', min: 24, max: 84, step: 1, default: 36 },
  { id: 'grain.pos', label: 'Position', group: 'Freeze', min: 0, max: 1, step: 0.001, default: 0.3 },
  { id: 'grain.size', label: 'Grain size', group: 'Freeze', min: 5, max: 1000, step: 0.1, default: 120, unit: 'ms', curve: 'log' },
  { id: 'grain.density', label: 'Density', group: 'Freeze', min: 1, max: 200, step: 0.1, default: 24, unit: '/s', curve: 'log' },
  { id: 'grain.spray', label: 'Spray', group: 'Freeze', min: 0, max: 1000, step: 1, default: 40, unit: 'ms' },
  { id: 'amp.attack', label: 'Attack', group: 'Amp', min: 0.001, max: 4, step: 0.001, default: 0.003, unit: 's', curve: 'log' },
  { id: 'amp.release', label: 'Release', group: 'Amp', min: 0.01, max: 6, step: 0.001, default: 0.25, unit: 's', curve: 'log' },
  { id: 'lofi.on', label: 'Lofi', group: 'Lofi', min: 0, max: 1, step: 1, default: 1, options: OFF_ON },
  { id: 'lofi.character', label: 'Character', group: 'Lofi', min: 0, max: CHARACTERS.length - 1, step: 1, default: 3, options: CHARACTERS },
  { id: 'lofi.amount', label: 'Wear', group: 'Lofi', min: 0, max: 1, step: 0.01, default: 0.35 },
  { id: 'lofi.wobble', label: 'Wow and flutter', group: 'Lofi', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'lofi.noise', label: 'Vinyl noise', group: 'Lofi', min: 0, max: 2, step: 0.01, default: 0.8 },
  { id: 'lofi.bits', label: 'Bits', group: 'Lofi', min: 4, max: 24, step: 0.01, default: 12 },
  { id: 'lofi.rate', label: 'Sample rate', group: 'Lofi', min: 2000, max: 48000, step: 1, default: 26000, unit: 'Hz', curve: 'log' },
  { id: 'lofi.lowpass', label: 'Low-pass', group: 'Lofi', min: 300, max: 20000, step: 1, default: 7000, unit: 'Hz', curve: 'log' },
];

/** Params that only change the lofi rack, and the rack slot and param each drives. */
export const LOFI_MAP: Readonly<Record<string, { slot: string; param: string }>> = {
  'lofi.character': { slot: 'wear', param: 'mode' },
  'lofi.amount': { slot: 'wear', param: 'amount' },
  'lofi.wobble': { slot: 'wear', param: 'wobble' },
  'lofi.noise': { slot: 'wear', param: 'noise' },
  'lofi.bits': { slot: 'crush', param: 'bits' },
  'lofi.rate': { slot: 'crush', param: 'rate' },
  'lofi.lowpass': { slot: 'tone', param: 'cutoff' },
};

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: { 'lofi.on': 0 } },
  // A dusty keyboard: the capture played across the keys through a worn cassette, the top rolled off.
  { name: 'Dusty Keys', values: { mode: MODE_KEYS, 'amp.attack': 0.01, 'amp.release': 0.6, 'lofi.character': 3, 'lofi.amount': 0.45, 'lofi.lowpass': 5200, 'lofi.bits': 12 } },
  // Boom-bap chops: transients on the keys from C1, a 26 kHz 12-bit sampler and a little vinyl.
  { name: 'SP Chops', values: { mode: MODE_SLICES, 'amp.release': 0.08, 'lofi.character': 4, 'lofi.amount': 0.4, 'lofi.bits': 12, 'lofi.rate': 26000, 'lofi.lowpass': 9000, 'lofi.wobble': 0.5 } },
  // A frozen moment, stretched into a slow, wobbling bed: big grains, low density, heavy wow.
  { name: 'Cassette Freeze', values: { mode: MODE_FREEZE, 'grain.size': 260, 'grain.density': 14, 'grain.spray': 120, 'amp.attack': 0.8, 'amp.release': 2.5, 'lofi.character': 3, 'lofi.amount': 0.6, 'lofi.wobble': 1.6, 'lofi.lowpass': 4200 } },
  // Half-speed tape: everything an octave down and twice as long, like a slowed record.
  { name: 'Half Speed', values: { mode: MODE_ONESHOT, speed: 0.5, 'lofi.character': 5, 'lofi.amount': 0.5, 'lofi.lowpass': 4800 } },
  // Backwards and crushed: a reversed one-shot through an 8-bit, 11 kHz sampler.
  { name: 'Reverse Crunch', values: { mode: MODE_ONESHOT, reverse: 1, 'lofi.character': 4, 'lofi.amount': 0.3, 'lofi.bits': 8, 'lofi.rate': 11025, 'lofi.lowpass': 6000 } },
  // An old radio in the next room: the AM band, static, a slow drift.
  { name: 'Next Room Radio', values: { mode: MODE_KEYS, 'lofi.character': 0, 'lofi.amount': 0.7, 'lofi.noise': 1.2, 'lofi.lowpass': 3600, 'amp.release': 0.9 } },
];
