// The texture engine's controls and presets. Every preset is an original setting made for this engine.
// Levels are 0..1; each generator is off at 0 and costs nothing then.
import type { ParamSpec, Preset } from '../engine/types';

const lvl = (id: string, label: string, group: string, d = 0): ParamSpec => ({ id, label, group, min: 0, max: 1, step: 0.01, default: d });
const hz = (id: string, label: string, group: string, min: number, max: number, d: number): ParamSpec =>
  ({ id, label, group, min, max, step: 0.1, default: d, unit: 'Hz', curve: 'log' });

export const PARAMS: readonly ParamSpec[] = [
  lvl('noise.white', 'White', 'Noise'),
  lvl('noise.pink', 'Pink', 'Noise', 0.35),
  lvl('noise.brown', 'Brown', 'Noise'),
  lvl('noise.velvet', 'Velvet', 'Noise'),
  lvl('noise.crackle', 'Crackle', 'Noise'),
  hz('noise.velvetRate', 'Velvet rate', 'Noise', 50, 5000, 800),
  hz('noise.crackleRate', 'Crackle rate', 'Noise', 0.5, 80, 6),

  hz('tone.lp', 'Low-pass', 'Tone', 60, 20000, 12000),
  hz('tone.hp', 'High-pass', 'Tone', 10, 5000, 20),
  lvl('out.width', 'Width', 'Tone', 0.8),

  lvl('motion.drift', 'Drift', 'Motion', 0.3),
  { id: 'motion.rate', label: 'Drift rate', group: 'Motion', min: 0.01, max: 2, step: 0.001, default: 0.12, unit: 'Hz', curve: 'log' },
  lvl('motion.wow', 'Wow', 'Motion'),

  lvl('wind.level', 'Level', 'Wind'),
  hz('wind.center', 'Center', 'Wind', 80, 3000, 500),
  { id: 'wind.res', label: 'Whistle', group: 'Wind', min: 0.5, max: 20, step: 0.01, default: 4, unit: 'Q', curve: 'log' },
  lvl('wind.gust', 'Gusts', 'Wind', 0.5),

  lvl('rain.level', 'Level', 'Rain'),
  { id: 'rain.density', label: 'Drops', group: 'Rain', min: 1, max: 300, step: 0.1, default: 30, unit: '/s', curve: 'log' },
  lvl('rain.bed', 'Bed', 'Rain', 0.4),
  lvl('rain.size', 'Drop size', 'Rain', 0.5),

  lvl('vinyl.level', 'Level', 'Vinyl'),
  lvl('vinyl.crackle', 'Crackle', 'Vinyl', 0.5),
  lvl('vinyl.hiss', 'Hiss', 'Vinyl', 0.3),
  lvl('vinyl.rumble', 'Rumble', 'Vinyl', 0.4),

  lvl('room.level', 'Level', 'Room tone'),
  hz('room.tone', 'Tone', 'Room tone', 80, 3000, 400),

  lvl('tape.level', 'Level', 'Tape hiss'),
  hz('tape.tone', 'Tone', 'Tape hiss', 1500, 16000, 8000),

  lvl('sub.level', 'Level', 'Sub drone'),
  hz('sub.freq', 'Pitch', 'Sub drone', 25, 120, 41.2),
  lvl('sub.noise', 'Noise', 'Sub drone', 0.3),
  { id: 'sub.track', label: 'Follow keys', group: 'Sub drone', min: 0, max: 1, step: 1, default: 0, options: ['Off', 'On'] },

  lvl('hum.level', 'Level', 'Hum'),
  { id: 'hum.mains', label: 'Mains', group: 'Hum', min: 0, max: 1, step: 1, default: 1, options: ['50 Hz', '60 Hz'] },
  lvl('hum.buzz', 'Buzz', 'Hum', 0.3),

  lvl('keys.level', 'Level', 'Keys (pitched noise)', 0.6),
  { id: 'keys.res', label: 'Resonance', group: 'Keys (pitched noise)', min: 2, max: 200, step: 0.1, default: 40, unit: 'Q', curve: 'log' },
  { id: 'keys.attack', label: 'Attack', group: 'Keys (pitched noise)', min: 0.001, max: 4, step: 0.001, default: 0.05, unit: 's', curve: 'log' },
  { id: 'keys.release', label: 'Release', group: 'Keys (pitched noise)', min: 0.01, max: 6, step: 0.001, default: 0.6, unit: 's', curve: 'log' },
];

/** The generator levels, in the order the core mixes them. */
export const GENERATORS = ['wind', 'rain', 'vinyl', 'room', 'tape', 'sub', 'hum'] as const;

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Night wind',
    values: {
      'noise.pink': 0.06, 'wind.level': 0.9, 'wind.center': 420, 'wind.res': 7, 'wind.gust': 0.75,
      'tone.lp': 7000, 'motion.drift': 0.45, 'motion.rate': 0.07, 'out.width': 1, 'keys.level': 0.4,
    },
  },
  {
    name: 'Light rain',
    values: {
      'noise.pink': 0.05, 'rain.level': 0.9, 'rain.density': 45, 'rain.bed': 0.55, 'rain.size': 0.35,
      'room.level': 0.2, 'room.tone': 600, 'tone.lp': 14000, 'motion.drift': 0.2, 'out.width': 1,
    },
  },
  {
    name: 'Worn record',
    values: {
      'noise.pink': 0, 'vinyl.level': 1, 'vinyl.crackle': 0.65, 'vinyl.hiss': 0.35, 'vinyl.rumble': 0.55,
      'motion.wow': 0.5, 'hum.level': 0.12, 'hum.buzz': 0.15, 'tone.lp': 11000, 'out.width': 0.55,
    },
  },
  {
    name: 'Empty room',
    values: {
      'noise.pink': 0, 'noise.brown': 0.08, 'room.level': 1, 'room.tone': 320, 'hum.level': 0.06, 'hum.buzz': 0.05,
      'motion.drift': 0.3, 'motion.rate': 0.05, 'out.width': 0.6,
    },
  },
  {
    name: 'Tape bed',
    values: {
      'noise.pink': 0, 'tape.level': 1, 'tape.tone': 7200, 'motion.wow': 0.25, 'vinyl.level': 0, 'hum.level': 0.04,
      'motion.drift': 0.15, 'out.width': 0.9,
    },
  },
  {
    name: 'Ocean-ish wash',
    values: {
      'noise.pink': 0.5, 'noise.brown': 0.45, 'tone.lp': 1600, 'motion.drift': 0.95, 'motion.rate': 0.09,
      'wind.level': 0.35, 'wind.center': 260, 'wind.res': 1.2, 'wind.gust': 0.95, 'out.width': 1,
    },
  },
  {
    name: 'Static storm',
    values: {
      'noise.pink': 0.1, 'noise.white': 0.12, 'noise.velvet': 0.35, 'noise.velvetRate': 220, 'noise.crackle': 0.7,
      'noise.crackleRate': 35, 'hum.level': 0.3, 'hum.buzz': 0.85, 'wind.level': 0.5, 'wind.center': 900,
      'wind.gust': 0.9, 'rain.level': 0.6, 'rain.density': 140, 'motion.drift': 0.7, 'motion.rate': 0.4, 'out.width': 1,
    },
  },
  {
    name: 'Sub floor',
    values: {
      'noise.pink': 0, 'sub.level': 0.9, 'sub.freq': 41.2, 'sub.noise': 0.5, 'sub.track': 1, 'room.level': 0.3,
      'tone.lp': 2400, 'out.width': 0.5, 'keys.level': 0,
    },
  },
  {
    name: 'Whistle keys',
    values: {
      'noise.pink': 0.04, 'keys.level': 1, 'keys.res': 120, 'keys.attack': 0.12, 'keys.release': 1.4,
      'room.level': 0.25, 'motion.drift': 0.2,
    },
  },
];
