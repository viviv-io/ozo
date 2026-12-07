// The vocoder's controls and presets. Every preset is an original setting made for this engine.
// The modulator is what talks (vovov by default, the mic, or a Pool file); the carrier is what gets shaped.
import type { ParamSpec, Preset } from '../engine/types';

/** vovov styles offered as the modulator's voice (ids from modules/vox; labels are ours). */
export const VOX_STYLES = [
  { id: 'choir_pad_aah', label: 'Choir aah' },
  { id: 'choir_pad_dark_ooh', label: 'Dark ooh' },
  { id: 'talkbox_wah_lead', label: 'Talkbox wah' },
  { id: 'robot_vocoder_monotone', label: 'Monotone talk' },
  { id: 'psy_alien_vowel_morph', label: 'Alien vowel morph' },
  { id: 'lofi_soft_mm_hum', label: 'Soft hum' },
  { id: 'ambient_breath_drift', label: 'Breath drift' },
  { id: 'house_deep_vowel_loop', label: 'Deep vowel loop' },
  { id: 'kpop_bright_hey_chops', label: 'Bright hey' },
  { id: 'trance_angel_ah', label: 'Angel ah' },
] as const;

export const MOD_SOURCES = ['vovov', 'Mic (live only)', 'Pool file'] as const;
/** Built-in carriers come first; the rest are engines played into the vocoder (see carriers.ts). */
export const CARRIER_LABELS = ['Saw chord', 'Pulse chord', 'Noise (whisper)', 'pipip pulse', 'wawaw (3-Osc)', 'tabat (Wavetable)', 'sasas (texture)'] as const;
export const BUILTIN_CARRIERS = 4;
export const BAND_COUNTS = [16, 20, 24, 32] as const;

const lvl = (id: string, label: string, group: string, d = 0): ParamSpec => ({ id, label, group, min: 0, max: 1, step: 0.01, default: d });

export const PARAMS: readonly ParamSpec[] = [
  { id: 'mod.source', label: 'Talker', group: 'Modulator', min: 0, max: 2, step: 1, default: 0, options: MOD_SOURCES },
  { id: 'mod.style', label: 'vovov voice', group: 'Modulator', min: 0, max: VOX_STYLES.length - 1, step: 1, default: 0, options: VOX_STYLES.map((s) => s.label) },
  { id: 'mod.notes', label: 'vovov sings', group: 'Modulator', min: 0, max: 1, step: 1, default: 0, options: ['Your keys', 'One note'] },
  { id: 'mod.note', label: 'Its note', group: 'Modulator', min: 36, max: 72, step: 1, default: 48, unit: 'midi' },
  lvl('mod.monitor', 'Talker dry', 'Modulator'),

  { id: 'car.source', label: 'Carrier', group: 'Carrier', min: 0, max: CARRIER_LABELS.length - 1, step: 1, default: 0, options: CARRIER_LABELS },
  { id: 'car.oct', label: 'Octave', group: 'Carrier', min: -2, max: 2, step: 1, default: 0 },
  lvl('car.detune', 'Detune', 'Carrier', 0.3),
  { id: 'car.width', label: 'Pulse width', group: 'Carrier', min: 0.05, max: 0.5, step: 0.01, default: 0.25 },
  { id: 'car.attack', label: 'Attack', group: 'Carrier', min: 0.001, max: 4, step: 0.001, default: 0.01, unit: 's', curve: 'log' },
  { id: 'car.release', label: 'Release', group: 'Carrier', min: 0.01, max: 6, step: 0.001, default: 0.3, unit: 's', curve: 'log' },
  lvl('car.dry', 'Carrier dry', 'Carrier'),

  { id: 'voc.bands', label: 'Bands', group: 'Bands', min: 0, max: 3, step: 1, default: 2, options: BAND_COUNTS.map(String) },
  { id: 'voc.low', label: 'Lowest', group: 'Bands', min: 50, max: 400, step: 1, default: 100, unit: 'Hz', curve: 'log' },
  { id: 'voc.high', label: 'Highest', group: 'Bands', min: 2000, max: 12000, step: 10, default: 8000, unit: 'Hz', curve: 'log' },
  { id: 'voc.q', label: 'Sharpness', group: 'Bands', min: 0.4, max: 4, step: 0.01, default: 1, unit: 'x', curve: 'log' },
  { id: 'voc.shift', label: 'Band shift', group: 'Bands', min: -8, max: 8, step: 1, default: 0, unit: 'bands' },
  { id: 'voc.formant', label: 'Formant shift', group: 'Bands', min: -12, max: 12, step: 0.1, default: 0, unit: 'st' },

  { id: 'voc.attack', label: 'Follow attack', group: 'Envelope', min: 0.5, max: 100, step: 0.1, default: 4, unit: 'ms', curve: 'log' },
  { id: 'voc.release', label: 'Follow release', group: 'Envelope', min: 5, max: 2000, step: 1, default: 60, unit: 'ms', curve: 'log' },
  { id: 'voc.freeze', label: 'Freeze', group: 'Envelope', min: 0, max: 2, step: 1, default: 0, options: ['Off', 'Hold now', 'Catch a vowel'] },

  lvl('voc.unvoiced', 'Unvoiced noise', 'Voice', 0.5),
  lvl('voc.sibilance', 'Sibilance', 'Voice', 0.3),
  lvl('voc.spread', 'Stereo spread', 'Voice', 0.6),
  { id: 'voc.gain', label: 'Output', group: 'Voice', min: -18, max: 18, step: 0.1, default: 0, unit: 'dB' },
];

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Robot choir',
    values: {
      'mod.style': 0, 'car.source': 0, 'car.detune': 0.45, 'car.attack': 0.08, 'car.release': 0.9,
      'voc.bands': 2, 'voc.release': 90, 'voc.spread': 0.85, 'voc.unvoiced': 0.3, 'voc.sibilance': 0.2,
    },
  },
  {
    name: 'Talk-bass',
    values: {
      'mod.style': 2, 'car.source': 0, 'car.oct': -1, 'car.detune': 0.12, 'car.attack': 0.002, 'car.release': 0.12,
      'voc.bands': 0, 'voc.low': 70, 'voc.high': 5200, 'voc.q': 1.5, 'voc.attack': 1.5, 'voc.release': 30,
      'voc.unvoiced': 0.15, 'voc.sibilance': 0.05, 'voc.spread': 0.15, 'voc.gain': -2,
    },
  },
  {
    name: 'Whisper pad',
    values: {
      'mod.style': 1, 'car.source': 2, 'car.attack': 0.6, 'car.release': 2.2, 'voc.bands': 3, 'voc.q': 1.6,
      'voc.release': 220, 'voc.unvoiced': 1, 'voc.sibilance': 0.55, 'voc.spread': 1, 'voc.formant': 2,
    },
  },
  {
    name: 'Chip voice',
    values: {
      'mod.style': 3, 'car.source': 3, 'car.width': 0.125, 'car.release': 0.15, 'voc.bands': 0, 'voc.q': 2.2,
      'voc.attack': 1, 'voc.release': 25, 'voc.shift': 1, 'voc.unvoiced': 0.2, 'voc.sibilance': 0.15, 'voc.spread': 0.3,
    },
  },
  {
    name: 'Frozen vowel drone',
    values: {
      'mod.style': 1, 'mod.notes': 1, 'mod.note': 48, 'car.source': 0, 'car.oct': -1, 'car.detune': 0.6,
      'car.attack': 1.2, 'car.release': 3.5, 'voc.bands': 3, 'voc.release': 400, 'voc.freeze': 2,
      'voc.unvoiced': 0, 'voc.sibilance': 0, 'voc.spread': 1, 'voc.formant': -1.5,
    },
  },
];
