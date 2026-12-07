// pipip on the keys: the controls and presets. Presets are original settings made for this engine.
import { adsrParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import type { ChipId } from '../chip/format';

/** The chip characters, in the order of the Chip control. */
export const CHIP_ORDER: readonly ChipId[] = ['nes', 'gb', 'c64', 'amiga'];
export const CHIP_LABELS = ['NES-like', 'Game Boy-like', 'C64-like', 'Amiga-ish'] as const;

/** The waves, in the order of the Wave control: a chip wave, or one of pipip's 8-bit single-cycle samples. */
export const KEY_WAVES = [
  { label: 'Pulse', wave: 'pulse' },
  { label: 'Triangle (4-bit)', wave: 'triangle' },
  { label: 'Saw', wave: 'saw' },
  { label: 'Noise', wave: 'noise' },
  { label: 'Wave (4-bit)', wave: 'wave' },
  { label: 'Organ', wave: 'sample', sample: 'organ' },
  { label: 'Reed', wave: 'sample', sample: 'reed' },
  { label: 'Brass', wave: 'sample', sample: 'brass' },
  { label: 'Glass', wave: 'sample', sample: 'glass' },
] as const;

export const ARPS: readonly { label: string; steps: readonly number[] }[] = [
  { label: 'Off', steps: [0] },
  { label: 'Octave', steps: [0, 12] },
  { label: 'Major', steps: [0, 4, 7] },
  { label: 'Minor', steps: [0, 3, 7] },
  { label: 'Power', steps: [0, 7, 12] },
];

/** Output bit depth and rate: -1 is the chip's own, 0 is off. */
export const BITS = [-1, 0, 8, 6, 4] as const;
export const RATES = [-1, 0, 22050, 11025, 5512] as const;

export const PARAMS: readonly ParamSpec[] = [
  { id: 'chip', label: 'Chip', group: 'Voice', min: 0, max: CHIP_ORDER.length - 1, step: 1, default: 0, options: CHIP_LABELS },
  { id: 'wave', label: 'Wave', group: 'Voice', min: 0, max: KEY_WAVES.length - 1, step: 1, default: 0, options: KEY_WAVES.map((w) => w.label) },
  { id: 'duty', label: 'Width', group: 'Voice', min: 0.05, max: 0.95, step: 0.01, default: 0.5 },
  { id: 'pwm.rate', label: 'PWM rate', group: 'Voice', min: 0, max: 12, step: 0.1, default: 0, unit: 'Hz' },
  { id: 'pwm.depth', label: 'PWM depth', group: 'Voice', min: 0, max: 0.45, step: 0.01, default: 0 },
  { id: 'arp', label: 'Arp', group: 'Motion', min: 0, max: ARPS.length - 1, step: 1, default: 0, options: ARPS.map((a) => a.label) },
  { id: 'arp.ticks', label: 'Arp speed', group: 'Motion', min: 1, max: 8, step: 1, default: 2, unit: 'ticks' },
  { id: 'vib.depth', label: 'Vibrato', group: 'Motion', min: 0, max: 1, step: 0.01, default: 0, unit: 'st' },
  { id: 'vib.rate', label: 'Vib rate', group: 'Motion', min: 0.5, max: 10, step: 0.1, default: 5.5, unit: 'Hz' },
  { id: 'vib.delay', label: 'Vib delay', group: 'Motion', min: 0, max: 1, step: 0.01, default: 0.2, unit: 's' },
  { id: 'sweep', label: 'Pitch sweep', group: 'Motion', min: -3, max: 3, step: 0.05, default: 0, unit: 'st' },
  { id: 'sweep.ticks', label: 'Sweep length', group: 'Motion', min: 1, max: 30, step: 1, default: 8, unit: 'ticks' },
  { id: 'filter.cutoff', label: 'Cutoff (C64)', group: 'Filter and crush', min: 80, max: 12000, step: 1, default: 3000, unit: 'Hz', curve: 'log' },
  { id: 'filter.res', label: 'Resonance (C64)', group: 'Filter and crush', min: 0, max: 0.8, step: 0.01, default: 0.2 },
  { id: 'crush.bits', label: 'Bit depth', group: 'Filter and crush', min: 0, max: BITS.length - 1, step: 1, default: 0, options: ['Chip default', 'Off', '8-bit', '6-bit', '4-bit'] },
  { id: 'crush.rate', label: 'Sample rate', group: 'Filter and crush', min: 0, max: RATES.length - 1, step: 1, default: 0, options: ['Chip default', 'Off', '22 kHz', '11 kHz', '5.5 kHz'] },
  ...adsrParams('amp', 'Envelope', { attack: 0.002, decay: 0.25, sustain: 0.7, release: 0.12 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'Square Lead', values: { duty: 0.25, 'vib.depth': 0.25, 'vib.delay': 0.25, 'amp.decay': 0.4, 'amp.sustain': 0.75, 'amp.release': 0.15 } },
  { name: 'Triangle Bass', values: { wave: 1, 'amp.attack': 0.001, 'amp.decay': 0.3, 'amp.sustain': 1, 'amp.release': 0.06 } },
  { name: 'Wave Bass', values: { chip: 1, wave: 4, 'amp.decay': 0.35, 'amp.sustain': 0.8, 'amp.release': 0.08 } },
  { name: 'Arp Chords', values: { duty: 0.125, arp: 2, 'arp.ticks': 1, 'amp.decay': 0.6, 'amp.sustain': 0.6, 'amp.release': 0.2 } },
  { name: 'Filter Saw', values: { chip: 2, wave: 2, 'filter.cutoff': 900, 'filter.res': 0.45, 'pwm.rate': 0, 'amp.attack': 0.01, 'amp.decay': 0.5, 'amp.sustain': 0.7, 'amp.release': 0.3 } },
  { name: 'PWM Pad', values: { chip: 2, duty: 0.5, 'pwm.rate': 0.7, 'pwm.depth': 0.35, 'amp.attack': 0.5, 'amp.decay': 1, 'amp.sustain': 0.8, 'amp.release': 0.9 } },
  { name: 'Laser Zap', values: { duty: 0.25, sweep: -1.4, 'sweep.ticks': 14, 'amp.decay': 0.22, 'amp.sustain': 0, 'amp.release': 0.08 } },
  { name: 'Glass Keys', values: { chip: 3, wave: 8, 'amp.decay': 0.9, 'amp.sustain': 0.2, 'amp.release': 0.6 } },
];
