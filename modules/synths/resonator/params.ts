// rinir's controls and presets. The knobs are the resonator's own (model, polyphony, structure, brightness, damping,
// position, and the FM attenuverter); transpose, width and gain are ours (gain evens out the models, whose own levels
// differ by about 25 dB: each preset sets it so one strum peaks near 0.2). Presets are original settings made for
// this engine, each with a line on why it is built the way it is; none copies a hardware preset or its name.
import type { ParamSpec, Preset } from '../engine/types';
import { CORE_DEFAULTS, MODELS } from './processor.js';

const d = (id: string): number => (CORE_DEFAULTS as Record<string, number>)[id]!;
const num = (id: string, label: string, group: string, min: number, max: number, step: number, unit?: string): ParamSpec =>
  ({ id, label, group, min, max, step, default: d(id), ...(unit ? { unit } : {}) });
const pick = (id: string, label: string, group: string, options: readonly string[]): ParamSpec =>
  ({ id, label, group, min: 0, max: options.length - 1, step: 1, default: d(id), options });

export const PARAMS: readonly ParamSpec[] = [
  pick('model', 'Model', 'Resonator', MODELS),
  num('polyphony', 'Voices', 'Resonator', 1, 4, 1),
  num('transpose', 'Transpose', 'Resonator', -24, 24, 1, 'st'),
  num('structure', 'Structure', 'Body', 0, 1, 0.001),
  num('brightness', 'Brightness', 'Body', 0, 1, 0.001),
  num('damping', 'Damping', 'Body', 0, 1, 0.001),
  num('position', 'Position', 'Body', 0, 1, 0.001),
  num('fm.amount', 'FM', 'Modulation', -1, 1, 0.001),
  num('width', 'Width', 'Output', 0, 1, 0.01),
  num('gain', 'Gain', 'Output', -12, 30, 0.5, 'dB'),
];

export interface ResonatorPreset extends Preset { why: string }
const M = (name: string): number => MODELS.indexOf(name);

export const PRESETS: readonly ResonatorPreset[] = [
  { name: 'Init', why: 'The modal body at the middle of its knobs, four voices: a struck, slightly glassy bar to start from.', values: {} },
  {
    name: 'Glass Mallets', why: 'Modal with structure low (harmonic partials) and brightness high, short damping: clean mallet hits that let a melody read clearly.',
    values: { model: M('Modal'), structure: 0.25, brightness: 0.75, damping: 0.45, position: 0.2, gain: 7.5 },
  },
  {
    name: 'Bell Tree', why: 'Modal with structure high (stretched, inharmonic partials) and a long ring: chimes that clash pleasantly when chords overlap.',
    values: { model: M('Modal'), structure: 0.85, brightness: 0.8, damping: 0.8, position: 0.6, gain: 13.5 },
  },
  {
    name: 'Nylon', why: 'The string model, dark and damped, struck near the middle: a soft plucked guitar-like tone for arpeggios.',
    values: { model: M('String'), structure: 0.3, brightness: 0.35, damping: 0.5, position: 0.45, gain: 17.5 },
  },
  {
    name: 'Sitar Drone', why: 'Sympathetic strings with a long ring and structure low (the extra strings sit at close, simple intervals): one key brings up a buzzing halo of strings around it.',
    values: { model: M('Sympathetic strings'), structure: 0.1, brightness: 0.7, damping: 0.85, position: 0.2, polyphony: 1, gain: -9.5 },
  },
  {
    name: 'Harp in Key', why: 'Sympathetic strings tuned to the chord structure picks (a minor seventh here): every note rings with that chord behind it, so random melodies from the Playground still sound voiced.',
    values: { model: M('Sympathetic, in key'), structure: 0.4, brightness: 0.6, damping: 0.7, position: 0.35, polyphony: 2, gain: 10.5 },
  },
  {
    name: 'Bowed Metal', why: 'The FM voice with slow damping and position high: a metallic tone that swells and sings rather than plucks.',
    values: { model: M('FM voice'), structure: 0.55, brightness: 0.5, damping: 0.75, position: 0.8, polyphony: 2, gain: 10.5 },
  },
  {
    name: 'Plate Wash', why: 'String into the built-in reverb with damping high: a pluck that blooms into a wash, for sparse notes in a breakdown.',
    values: { model: M('String and reverb'), structure: 0.35, brightness: 0.55, damping: 0.85, position: 0.5, gain: 0.5 },
  },
  {
    name: 'Deep Pluck', why: 'String an octave down, one voice, dark and short: a woody bass pluck that stays out of the kick\'s way.',
    values: { model: M('String'), transpose: -12, structure: 0.2, brightness: 0.3, damping: 0.35, position: 0.25, polyphony: 1, width: 0, gain: 3.5 },
  },
];
