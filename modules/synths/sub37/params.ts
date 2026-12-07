// wubuw's controls and presets. Groups follow the panel, left to right: Modulation, Oscillators, Mixer, Filter,
// Envelopes, Keyboard and glide, Output. Presets are original settings made for this engine, each with a line on why
// it is built the way it is; none copies a hardware preset or its name.
import type { ParamSpec, Preset } from '../engine/types';
import { CORE_DEFAULTS, GLIDE_TYPES, LFO_SHAPES, MOD_DESTS, MOD_SOURCES, PRIORITIES, SLOPES, SYNC_DIVS } from './processor.js';
import { BASS_PRESETS } from './bass';

const d = (id: string): number => (CORE_DEFAULTS as Record<string, number>)[id]!;
const OFF_ON = ['Off', 'On'] as const;

const num = (id: string, label: string, group: string, min: number, max: number, step: number, unit?: string, curve?: 'log'): ParamSpec =>
  ({ id, label, group, min, max, step, default: d(id), ...(unit ? { unit } : {}), ...(curve ? { curve } : {}) });
const pick = (id: string, label: string, group: string, options: readonly string[]): ParamSpec =>
  ({ id, label, group, min: 0, max: options.length - 1, step: 1, default: d(id), options });

const env = (p: string, group: string): ParamSpec[] => [
  num(`${p}.delay`, 'Delay', group, 0, 4, 0.001, 's'),
  num(`${p}.attack`, 'Attack', group, 0.0005, 10, 0.0001, 's', 'log'),
  num(`${p}.hold`, 'Hold', group, 0, 4, 0.001, 's'),
  num(`${p}.decay`, 'Decay', group, 0.001, 10, 0.001, 's', 'log'),
  num(`${p}.sustain`, 'Sustain', group, 0, 1, 0.01),
  num(`${p}.release`, 'Release', group, 0.001, 10, 0.001, 's', 'log'),
  pick(`${p}.loop`, 'Loop', group, OFF_ON),
];

const lfo = (n: number): ParamSpec[] => {
  const g = `LFO ${n}`;
  return [
    num(`lfo${n}.rate`, 'Rate', g, 0.01, 200, 0.01, 'Hz', 'log'),
    pick(`lfo${n}.shape`, 'Shape', g, LFO_SHAPES),
    pick(`lfo${n}.sync`, 'Sync', g, OFF_ON),
    pick(`lfo${n}.div`, 'Division', g, SYNC_DIVS),
    pick(`lfo${n}.retrig`, 'Key reset', g, OFF_ON),
  ];
};

const slot = (n: number): ParamSpec[] => {
  const g = `Mod ${n}`;
  return [
    pick(`mod${n}.src`, 'Source', g, MOD_SOURCES),
    pick(`mod${n}.dst`, 'Destination', g, MOD_DESTS),
    num(`mod${n}.amt`, 'Amount', g, -1, 1, 0.001),
    num(`mod${n}.wheel`, 'By wheel', g, 0, 1, 0.01),
  ];
};

export const PARAMS: readonly ParamSpec[] = [
  ...lfo(1),
  ...lfo(2),
  num('lfo.bpm', 'Tempo', 'LFO 2', 40, 240, 1, 'BPM'),
  ...slot(1), ...slot(2), ...slot(3), ...slot(4),
  num('osc1.oct', 'Octave', 'Osc 1', -2, 2, 1),
  num('osc1.wave', 'Wave', 'Osc 1', 0, 3, 0.01),
  num('osc2.oct', 'Octave', 'Osc 2', -2, 2, 1),
  num('osc2.semi', 'Interval', 'Osc 2', -12, 12, 1, 'st'),
  num('osc2.fine', 'Beat', 'Osc 2', -100, 100, 0.1, 'ct'),
  num('osc2.wave', 'Wave', 'Osc 2', 0, 3, 0.01),
  pick('osc2.sync', 'Hard sync', 'Osc 2', OFF_ON),
  pick('sub.oct', 'Sub octave', 'Mixer', ['-1 oct', '-2 oct']),
  num('mix.osc1', 'Osc 1', 'Mixer', 0, 1, 0.01),
  num('mix.osc2', 'Osc 2', 'Mixer', 0, 1, 0.01),
  num('mix.sub', 'Sub', 'Mixer', 0, 1, 0.01),
  num('mix.noise', 'Noise', 'Mixer', 0, 1, 0.01),
  num('mix.fb', 'Feedback', 'Mixer', 0, 1, 0.01),
  num('filter.cutoff', 'Cutoff', 'Filter', 20, 20000, 1, 'Hz', 'log'),
  num('filter.res', 'Resonance', 'Filter', 0, 1, 0.01),
  pick('filter.slope', 'Slope', 'Filter', SLOPES),
  num('filter.drive', 'Drive', 'Filter', 0, 1, 0.01),
  num('filter.kb', 'Key track', 'Filter', 0, 1, 0.01),
  num('filter.env', 'Env amount', 'Filter', -6, 6, 0.05, 'oct'),
  num('filter.vel', 'Velocity', 'Filter', 0, 1, 0.01),
  num('drive.multi', 'Multidrive', 'Filter', 0, 1, 0.01),
  ...env('fenv', 'Filter env'),
  ...env('aenv', 'Amp env'),
  num('aenv.vel', 'Velocity', 'Amp env', 0, 1, 0.01),
  pick('kb.mode', 'Mode', 'Keyboard', ['Mono', 'Duo']),
  pick('kb.priority', 'Priority', 'Keyboard', PRIORITIES),
  pick('kb.legato', 'Envelopes', 'Keyboard', ['Retrigger', 'Legato']),
  pick('glide.on', 'Glide', 'Keyboard', OFF_ON),
  num('glide.time', 'Glide time', 'Keyboard', 0.001, 5, 0.001, 's', 'log'),
  pick('glide.type', 'Glide type', 'Keyboard', GLIDE_TYPES),
  pick('glide.legato', 'Legato glide', 'Keyboard', OFF_ON),
  num('mod.wheel', 'Mod wheel', 'Output', 0, 1, 0.01),
  num('bend.range', 'Bend range', 'Output', 0, 12, 1, 'st'),
  num('out.level', 'Level', 'Output', 0, 1, 0.01),
];

export interface Sub37Preset extends Preset { why: string }

/** Built-in presets, then the bass presets (./bass.ts, tagged 'bass'). */
export const PRESETS: readonly Sub37Preset[] = [
  { name: 'Init', why: 'Two saws a touch apart into a half-open 24 dB ladder: the plain starting point.', values: {} },
  {
    name: 'Tar Floor',
    why: 'The fat bass: saw and square an octave apart with the sub underneath, the ladder driven hard and only half open, so the low end is wide and the top growls without fizz.',
    values: { 'osc1.oct': -1, 'osc2.oct': -1, 'osc2.wave': 2, 'osc2.fine': 6, 'mix.osc1': 0.9, 'mix.osc2': 0.7, 'mix.sub': 0.6, 'filter.cutoff': 420, 'filter.res': 0.25, 'filter.drive': 0.65, 'filter.env': 2.2, 'fenv.decay': 0.35, 'fenv.sustain': 0.2, 'aenv.sustain': 1, 'aenv.release': 0.08, 'drive.multi': 0.2 },
  },
  {
    name: 'Rubber Acid',
    why: 'Acid-ish: one saw, high resonance just under self-oscillation, a short filter envelope and velocity on its depth, with slide (legato glide) so tied notes bend like a 303-style line.',
    values: { 'osc1.oct': -1, 'mix.osc1': 1, 'mix.osc2': 0, 'filter.cutoff': 260, 'filter.res': 0.82, 'filter.drive': 0.5, 'filter.kb': 0.3, 'filter.env': 4.2, 'filter.vel': 0.7, 'fenv.attack': 0.001, 'fenv.decay': 0.18, 'fenv.sustain': 0, 'aenv.sustain': 1, 'aenv.release': 0.04, 'glide.on': 1, 'glide.time': 0.07, 'glide.type': 1, 'glide.legato': 1, 'kb.legato': 1, 'drive.multi': 0.35 },
  },
  {
    name: 'Basement Sub',
    why: 'The sub: triangle into a 12 dB slope with the cutoff low, and the sub square two octaves down mixed in gently, so it sits under a kick as pressure more than tone.',
    values: { 'osc1.oct': -1, 'osc1.wave': 0, 'mix.osc1': 1, 'mix.osc2': 0, 'mix.sub': 0.35, 'sub.oct': 0, 'filter.cutoff': 180, 'filter.res': 0, 'filter.slope': 1, 'filter.drive': 0.15, 'filter.kb': 0.8, 'filter.env': 0.5, 'aenv.attack': 0.004, 'aenv.sustain': 1, 'aenv.release': 0.12 },
  },
  {
    name: 'Solar Lead',
    why: 'The lead: two saws a fifth apart, the wheel bringing in vibrato, last-note priority and Rate glide so runs slide evenly, and a little multidrive for bite in the mids.',
    values: { 'osc2.semi': 7, 'osc2.fine': 4, 'mix.osc1': 0.85, 'mix.osc2': 0.55, 'filter.cutoff': 1800, 'filter.res': 0.35, 'filter.drive': 0.4, 'filter.kb': 0.7, 'filter.env': 1.6, 'fenv.decay': 0.6, 'fenv.sustain': 0.45, 'aenv.attack': 0.008, 'aenv.release': 0.35, 'glide.on': 1, 'glide.time': 0.09, 'glide.type': 0, 'mod1.amt': 0.03, 'lfo1.rate': 5.6, 'drive.multi': 0.25 },
  },
  {
    name: 'Glass Pluck',
    why: 'The pluck: square into a quick filter decay with zero sustain on both envelopes, and key tracking at full so high notes stay as bright as low ones.',
    values: { 'osc1.wave': 2, 'osc2.wave': 1.4, 'osc2.oct': 1, 'mix.osc1': 0.9, 'mix.osc2': 0.35, 'filter.cutoff': 300, 'filter.res': 0.45, 'filter.kb': 1, 'filter.env': 4.5, 'filter.vel': 0.6, 'fenv.attack': 0.001, 'fenv.decay': 0.22, 'fenv.sustain': 0, 'aenv.attack': 0.001, 'aenv.decay': 0.6, 'aenv.sustain': 0, 'aenv.release': 0.4 },
  },
  {
    name: 'Bronze Brass',
    why: 'The brass: the filter envelope rises slower than the amp, so each note starts dark and blooms; the two saws beat slowly against each other like a section.',
    values: { 'osc2.fine': 9, 'mix.osc1': 0.9, 'mix.osc2': 0.8, 'filter.cutoff': 500, 'filter.res': 0.15, 'filter.drive': 0.45, 'filter.kb': 0.6, 'filter.env': 3, 'fenv.attack': 0.09, 'fenv.decay': 0.7, 'fenv.sustain': 0.55, 'aenv.attack': 0.03, 'aenv.release': 0.3, 'glide.time': 0.05 },
  },
  {
    name: 'Long Hum Drone',
    why: 'The drone: both oscillators a sixth of a cent apart at 16 ft and a fifth, slow looping filter envelope and a slow LFO on the cutoff, so a held note keeps breathing for minutes.',
    values: { 'osc1.oct': -1, 'osc2.oct': -1, 'osc2.semi': 7, 'osc2.fine': 0.6, 'osc1.wave': 1.3, 'osc2.wave': 0.6, 'mix.sub': 0.3, 'mix.noise': 0.05, 'filter.cutoff': 350, 'filter.res': 0.55, 'filter.drive': 0.35, 'filter.env': 2, 'fenv.attack': 3, 'fenv.decay': 4, 'fenv.sustain': 0.3, 'fenv.release': 4, 'fenv.loop': 1, 'aenv.attack': 1.5, 'aenv.sustain': 1, 'aenv.release': 4, 'mod2.amt': 0.25, 'mod2.wheel': 0, 'lfo2.rate': 0.07 },
  },
  {
    name: 'Wobble Wub',
    why: 'The wobble: a tempo-synced LFO (1/8) sweeps the cutoff over a resonant, driven ladder; the wheel deepens it, the feedback knob adds the growl, and the sub keeps the floor steady.',
    values: { 'osc1.oct': -1, 'osc2.oct': -1, 'osc2.wave': 2, 'osc2.fine': -7, 'mix.osc1': 0.9, 'mix.osc2': 0.7, 'mix.sub': 0.55, 'mix.fb': 0.3, 'filter.cutoff': 220, 'filter.res': 0.6, 'filter.drive': 0.7, 'filter.env': 0, 'aenv.sustain': 1, 'aenv.release': 0.1, 'lfo2.shape': 0, 'lfo2.sync': 1, 'lfo2.div': 6, 'lfo2.retrig': 1, 'lfo.bpm': 140, 'mod2.amt': 0.7, 'mod2.wheel': 0.5, 'mod.wheel': 0.6, 'drive.multi': 0.3 },
  },
  {
    name: 'Twin Reese',
    why: 'The reese: two saws a quarter-tone apart beat against each other, the 12 dB slope keeps their rub audible, and a slow LFO on the second wave keeps the phasing moving.',
    values: { 'osc1.oct': -1, 'osc2.oct': -1, 'osc2.fine': 22, 'mix.osc1': 0.9, 'mix.osc2': 0.9, 'mix.sub': 0.25, 'filter.cutoff': 650, 'filter.res': 0.2, 'filter.slope': 1, 'filter.drive': 0.55, 'filter.env': 0.6, 'aenv.sustain': 1, 'aenv.release': 0.15, 'mod3.src': 1, 'mod3.dst': 7, 'mod3.amt': 0.3, 'lfo2.rate': 0.3, 'drive.multi': 0.15 },
  },
  {
    name: 'Rush Reese 174',
    why: 'A drum-and-bass reese to sit under tumut\'s Rush kit at 174: two saws a little wider apart than Twin Reese for a faster rub, a stronger sub for the floor, the 12 dB slope a touch darker with more drive, and the slow LFO on the second wave so the phasing keeps rolling over long notes.',
    values: { 'osc1.oct': -1, 'osc2.oct': -1, 'osc2.fine': 30, 'mix.osc1': 0.9, 'mix.osc2': 0.9, 'mix.sub': 0.5, 'filter.cutoff': 520, 'filter.res': 0.25, 'filter.slope': 1, 'filter.drive': 0.7, 'filter.env': 0.45, 'aenv.sustain': 1, 'aenv.release': 0.12, 'mod3.src': 1, 'mod3.dst': 7, 'mod3.amt': 0.35, 'lfo2.rate': 0.22, 'lfo.bpm': 174, 'drive.multi': 0.25 },
  },
  {
    name: 'Sync Scream',
    why: 'The sync lead: osc 2 hard-synced to osc 1 and its pitch swept by the filter envelope, which makes the tearing vowel; the wheel adds vibrato and glide joins legato notes.',
    values: { 'osc2.sync': 1, 'osc2.semi': 12, 'mix.osc1': 0.25, 'mix.osc2': 0.9, 'filter.cutoff': 3200, 'filter.res': 0.2, 'filter.drive': 0.5, 'filter.kb': 0.5, 'filter.env': 1, 'fenv.decay': 0.5, 'fenv.sustain': 0.2, 'mod3.src': 2, 'mod3.dst': 2, 'mod3.amt': 1, 'mod1.amt': 0.025, 'glide.on': 1, 'glide.time': 0.06, 'glide.legato': 1, 'drive.multi': 0.3 },
  },
  ...BASS_PRESETS,
];
