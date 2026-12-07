// polop's controls and presets. The knobs are the macro-oscillator's own (model, harmonics, timbre, morph, the three
// modulation amounts, decay and colour of the low-pass gate); the rest are ours for playing it from keys: envelope
// mode, voices, transpose, velocity and the AUX blend. Presets are original settings made for this engine, each with
// a line on why it is built the way it is; none copies a hardware preset or its name.
import type { ParamSpec, Preset } from '../engine/types';
import { CORE_DEFAULTS, ENV_MODES, MODELS } from './processor.js';
import { BASS_PRESETS } from './bass';

const d = (id: string): number => (CORE_DEFAULTS as Record<string, number>)[id]!;
const num = (id: string, label: string, group: string, min: number, max: number, step: number, unit?: string): ParamSpec =>
  ({ id, label, group, min, max, step, default: d(id), ...(unit ? { unit } : {}) });
const pick = (id: string, label: string, group: string, options: readonly string[]): ParamSpec =>
  ({ id, label, group, min: 0, max: options.length - 1, step: 1, default: d(id), options });

export const PARAMS: readonly ParamSpec[] = [
  pick('model', 'Model', 'Oscillator', MODELS),
  num('harmonics', 'Harmonics', 'Oscillator', 0, 1, 0.001),
  num('timbre', 'Timbre', 'Oscillator', 0, 1, 0.001),
  num('morph', 'Morph', 'Oscillator', 0, 1, 0.001),
  num('transpose', 'Transpose', 'Oscillator', -24, 24, 1, 'st'),
  num('fm.amount', 'FM', 'Modulation', -1, 1, 0.001),
  num('timbre.amount', 'Timbre mod', 'Modulation', -1, 1, 0.001),
  num('morph.amount', 'Morph mod', 'Modulation', -1, 1, 0.001),
  pick('env.mode', 'Envelope', 'Gate', ENV_MODES),
  num('decay', 'Decay', 'Gate', 0, 1, 0.001),
  num('colour', 'Colour', 'Gate', 0, 1, 0.001),
  num('voices', 'Voices', 'Output', 1, 16, 1),
  num('velocity', 'Velocity', 'Output', 0, 1, 0.01),
  num('aux', 'Aux blend', 'Output', 0, 1, 0.01),
];

export interface MacroPreset extends Preset { why: string }

const M = (name: string): number => MODELS.indexOf(name);

/** Built-in presets, then the bass presets (./bass.ts, tagged 'bass'). */
export const PRESETS: readonly MacroPreset[] = [
  { name: 'Init', why: 'The analog pair at the middle of every knob, plucked through the low-pass gate: the plain starting point.', values: {} },
  {
    name: 'Rubber Pluck', why: 'Waveshaper with the gate pinged short and dark, and the decay envelope pushing timbre up on each hit: the bouncy, rubbery pluck the low-pass gate is known for.',
    values: { model: M('Waveshaper'), harmonics: 0.25, timbre: 0.35, morph: 0.3, 'timbre.amount': 0.45, decay: 0.35, colour: 0.2 },
  },
  {
    name: 'Glass Keys', why: 'Two-op FM with a low ratio and the envelope bringing in the modulator: bell-like attacks that settle into a soft tone, gate held so chords sustain.',
    values: { model: M('Two-op FM'), harmonics: 0.36, timbre: 0.3, morph: 0.55, 'timbre.amount': 0.35, 'env.mode': 1, decay: 0.6, colour: 0.7, voices: 8 },
  },
  {
    name: 'Choir Pad', why: 'Formant grains swept slowly by morph, gate held with a long tail and AUX half in: a breathy vowel pad that stays clear of the bass.',
    values: { model: M('Formant grain'), harmonics: 0.55, timbre: 0.45, morph: 0.35, 'env.mode': 1, decay: 0.85, colour: 0.8, aux: 0.5, voices: 8 },
  },
  {
    name: 'Wave Bass', why: 'Wavetable an octave down in mono, gate held and the colour dark: a round bass whose timbre knob scans from smooth to vocal.',
    values: { model: M('Wavetable'), harmonics: 0.2, timbre: 0.3, morph: 0.15, transpose: -12, 'env.mode': 1, decay: 0.45, colour: 0.25, voices: 1 },
  },
  {
    name: 'Modal Mallet', why: 'The modal body struck with a soft exciter and a medium decay: marimba to glass depending on harmonics, no envelope needed because it rings on its own.',
    values: { model: M('Modal body'), harmonics: 0.4, timbre: 0.3, morph: 0.55, voices: 8 },
  },
  {
    name: 'String Chords', why: 'The chords model with harmonics on its minor-seventh slot, held: one key plays a whole four-note voicing, so it sits on one note per bar.',
    values: { model: M('Chords'), harmonics: 0.4, timbre: 0.5, morph: 0.4, 'env.mode': 1, decay: 0.7, colour: 0.6, voices: 4 },
  },
  {
    name: 'Particle Rain', why: 'Particles through a resonant filter with the decay long: random clicks that tune to the key, for textures under a beat.',
    values: { model: M('Particles'), harmonics: 0.4, timbre: 0.6, morph: 0.7, decay: 0.8, colour: 0.5, voices: 4 },
  },
  {
    name: 'Kit Kick', why: 'The kick model low and punchy: harmonics for click, timbre for body; trigger it from a step sequencer.',
    values: { model: M('Kick'), harmonics: 0.35, timbre: 0.45, morph: 0.5, transpose: -12, voices: 2, velocity: 1 },
  },
  {
    name: 'Robot Words', why: 'The speech model with harmonics high, in its word banks, and morph choosing the word: each key says something, pitched to the note.',
    values: { model: M('Speech'), harmonics: 0.9, timbre: 0.5, morph: 0.3, 'env.mode': 1, decay: 0.6, voices: 2 },
  },
  {
    name: 'Drone Terrain', why: 'Wave terrain in drone mode (no gate), so it runs on after the key: patch slow LFOs into timbre and morph in the Playground.',
    values: { model: M('Wave terrain'), harmonics: 0.5, timbre: 0.4, morph: 0.6, 'env.mode': 2, voices: 1 },
  },
  ...BASS_PRESETS,
];
