// polop's bass presets, from the owner's own Live sets and Sub 37 takes (6 Dec 2026). Each takes the idea of a sound
// (its kind and movement), never preset data; values are set over polop's neutral init. See modules/synths/bass.
import { bass, chain, type BassPreset } from '../bass/types';
import { MODELS } from './processor.js';

const M = (name: string): number => MODELS.indexOf(name);

export const BASS_PRESETS: readonly BassPreset[] = [
  bass({
    name: 'Unhinged Chip Bass', family: 'growl',
    target: { centroid: 676, subMid: -34 },
    why: 'The chip model is all hard edges and aliasing on purpose: an octave down, held, with the envelope pushing timbre so each note starts glitchy and settles; one voice, like a mono bass.',
    values: { model: M('Chip'), harmonics: 0.35, timbre: 0.4, morph: 0.6, transpose: -12, 'timbre.amount': 0.4, 'env.mode': 1, decay: 0.4, colour: 0.45, voices: 1 },
    chain: chain(['analogfilter', { model: 0, slope: 3, cutoff: 2500, resonance: 0.25, drive: 9, mod: 1.5 }]),
  }),
  bass({
    name: 'Wavefold Riff', family: 'growl',
    why: 'The Pita riff bass with its Roar crunch built into the oscillator: the waveshaper an octave down, timbre high for the fold and the envelope adding more on each hit, gate held with a dark colour.',
    values: { model: M('Waveshaper'), harmonics: 0.3, timbre: 0.62, morph: 0.4, transpose: -12, 'timbre.amount': 0.3, 'env.mode': 1, decay: 0.35, colour: 0.35, voices: 1 },
    chain: chain(['distort', { character: 1, drive: 12, tone: -0.2 }, 0.7]),
  }),
  bass({
    name: 'Droopy Vowel Bass', family: 'acid',
    target: { centroid: 216, subMid: -3.6 },
    why: 'The "bwuaaa": phase distortion an octave down with the envelope pulling timbre down after each attack, so the note droops from bright to a vowel-like low.',
    values: { model: M('Phase distortion'), harmonics: 0.3, timbre: 0.42, morph: 0.55, transpose: -12, 'timbre.amount': 0.55, 'env.mode': 1, decay: 0.55, colour: 0.5, voices: 1 },
  }),
  bass({
    name: 'Swarm Reese', family: 'reese',
    why: 'A reese from one knob: the swarm model stacks detuned saws (harmonics sets how far apart), an octave down and held, through a 12 dB ladder so the rub stays audible.',
    values: { model: M('Swarm'), harmonics: 0.18, timbre: 0.35, morph: 0.4, transpose: -12, 'env.mode': 1, decay: 0.5, colour: 0.4, voices: 1 },
    chain: chain(['analogfilter', { model: 0, slope: 1, cutoff: 700, resonance: 0.2, drive: 6, lfoRate: 0.12, lfoDepth: 1 }]),
  }),
];
