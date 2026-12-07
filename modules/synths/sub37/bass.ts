// wubuw's bass presets, from the owner's own Live sets and his hardware short takes (6 Dec 2026). Each takes the idea of
// a sound he made or praised (the kind of sound, the movement), measured with Tools/sub37_measure.py and
// Tools/als_bass.py; nothing is copied from a hardware or factory preset. Values are set over wubuw's neutral init.
// Resonance stays at or under 0.45 throughout: "too resonant" was his most repeated complaint in Staging/taste.csv.
// Mod slots: src 0 LFO 1, 1 LFO 2, 2 Filter env; dst 1 Pitch, 2 Osc 2 pitch, 3 Cutoff, 5 PWM, 6 Wave. A slot's
// `wheel` at 0 keeps it on without the mod wheel.
import { bass, chain, type BassPreset } from '../bass/types';

export const BASS_PRESETS: readonly BassPreset[] = [
  bass({
    name: 'Disrespectful Floor', family: 'growl',
    target: { centroid: 130, subMid: 8.3 },
    why: 'Measured dark (centroid near 130 Hz) with lots of sub and a slow half-hertz throb: two saws an octave down (the second edging toward square), the sub on, a driven 24 dB ladder low and nearly flat, and a slow triangle LFO pushing the cutoff so the grit breathes.',
    values: {
      'osc1.oct': -1, 'osc2.oct': -1, 'osc2.wave': 1.2, 'osc2.fine': 4, 'mix.osc1': 0.9, 'mix.osc2': 0.5, 'mix.sub': 0.12,
      'filter.cutoff': 1400, 'filter.res': 0.2, 'filter.drive': 0.6, 'filter.kb': 0.4, 'filter.env': 0.8, 'fenv.decay': 0.6, 'fenv.sustain': 0.4,
      'aenv.sustain': 1, 'aenv.release': 0.12, 'drive.multi': 0.6,
      'lfo2.rate': 0.55, 'lfo2.shape': 0, 'mod2.amt': 0.22, 'mod2.wheel': 0,
    },
    chain: chain(['distort', { character: 2, drive: 14, tone: 0 }, 0.6], ['eq', { lowFreq: 60, lowGain: 2, highFreq: 6000, highGain: -2 }]),
  }),
  bass({
    name: 'Rising Floor Sweep', family: 'drop',
    target: { centroid: 90, subMid: 13.3 },
    why: 'The praised sweep: the filter envelope opens over two seconds from a closed 24 dB ladder, so a held note rises from pure sub (measured +13 dB sub over mids) into a growl; low resonance keeps it from whistling.',
    values: {
      'osc1.oct': -1, 'osc2.oct': -1, 'osc2.fine': 7, 'mix.osc1': 0.9, 'mix.osc2': 0.8, 'mix.sub': 0.8,
      'filter.cutoff': 110, 'filter.res': 0.3, 'filter.drive': 0.6, 'filter.kb': 0.3, 'filter.env': 4.5,
      'fenv.attack': 2.2, 'fenv.decay': 3, 'fenv.sustain': 0.8, 'fenv.release': 1.5,
      'aenv.attack': 0.01, 'aenv.sustain': 1, 'aenv.release': 0.4, 'drive.multi': 0.3,
    },
  }),
  bass({
    name: 'Low Gong', family: 'pluck',
    target: { centroid: 183, subMid: 2.9 },
    why: 'Measured a 5 ms attack into a clean, dark ring that fades on its own: triangle and a soft square, a long filter decay with no sustain, the amp holding a little longer, so each hit blooms and dies like a struck plate.',
    values: { 'out.level': 0.6,
      'osc1.oct': -1, 'osc1.wave': 0.8, 'osc2.oct': -1, 'osc2.wave': 2, 'osc2.semi': 7, 'osc2.fine': 3, 'mix.osc1': 1, 'mix.osc2': 0.35, 'mix.sub': 0.1,
      'filter.cutoff': 900, 'filter.res': 0.35, 'filter.drive': 0.35, 'filter.kb': 0.6, 'filter.env': 3.5, 'filter.vel': 0.6,
      'fenv.attack': 0.001, 'fenv.decay': 1.6, 'fenv.sustain': 0, 'fenv.release': 1.6,
      'aenv.attack': 0.002, 'aenv.decay': 3.5, 'aenv.sustain': 0, 'aenv.release': 2.5,
    },
  }),
  bass({
    name: 'Drop Slide Down', family: 'drop',
    target: { centroid: 89, subMid: 18 },
    why: 'The drop: nearly pure sub (measured centroid 89 Hz, sub 18 dB over mids) with a long exponential glide, so playing a note an octave or two above and then the root slides down from low; resonance off, as his own take was too resonant.',
    values: { 'out.level': 0.6,
      'osc1.oct': -1, 'osc1.wave': 1, 'osc2.oct': -2, 'osc2.wave': 0, 'mix.osc1': 0.9, 'mix.osc2': 0.6, 'mix.sub': 0.35,
      'filter.cutoff': 700, 'filter.res': 0.05, 'filter.slope': 3, 'filter.drive': 0.45, 'filter.kb': 0.7, 'filter.env': 1, 'fenv.decay': 1.2, 'fenv.sustain': 0.5,
      'aenv.sustain': 1, 'aenv.release': 0.6, 'glide.on': 1, 'glide.time': 0.9, 'glide.type': 2, 'glide.legato': 0, 'kb.legato': 1,
    },
  }),
  bass({
    name: 'Glitch Deep Tech', family: 'growl',
    target: { centroid: 167, subMid: 2.1 },
    why: 'His most praised take: a narrow pulse and a hard-synced second oscillator whose pitch is stepped by a sample-and-hold LFO (the glitchy, unhinged top), over a held bass whose filter moves almost two octaves in two seconds.',
    values: {
      'osc1.oct': -1, 'osc1.wave': 2.6, 'osc2.oct': 0, 'osc2.wave': 1, 'osc2.sync': 1, 'mix.osc1': 0.8, 'mix.osc2': 0.55, 'mix.sub': 0.4,
      'filter.cutoff': 340, 'filter.res': 0.3, 'filter.drive': 0.55, 'filter.kb': 0.5, 'filter.env': 2.2, 'fenv.attack': 0.6, 'fenv.decay': 1.4, 'fenv.sustain': 0.3,
      'aenv.sustain': 1, 'aenv.release': 0.15, 'drive.multi': 0.35,
      'lfo1.rate': 7, 'lfo1.shape': 5, 'mod1.src': 0, 'mod1.dst': 2, 'mod1.amt': 0.35, 'mod1.wheel': 0,
      'lfo2.rate': 0.5, 'lfo2.shape': 1, 'mod2.amt': 0.25, 'mod2.wheel': 0,
    },
  }),
  bass({
    name: 'Crunch Drive 73', family: 'growl',
    why: 'The crunch he drops in Hold the Static: a square and a saw slammed into the ladder and multidrive, with feedback for the rasp; the cutoff stays mid-low so the crunch is thick, not fizzy.',
    values: {
      'osc1.oct': -1, 'osc1.wave': 2, 'osc2.oct': -1, 'osc2.fine': -6, 'mix.osc1': 0.9, 'mix.osc2': 0.7, 'mix.sub': 0.5, 'mix.fb': 0.4, 'mix.noise': 0.04,
      'filter.cutoff': 520, 'filter.res': 0.25, 'filter.drive': 0.85, 'filter.kb': 0.4, 'filter.env': 1.4, 'fenv.decay': 0.4, 'fenv.sustain': 0.35,
      'aenv.sustain': 1, 'aenv.release': 0.1, 'drive.multi': 0.65,
    },
    chain: chain(['distort', { character: 2, drive: 20, tone: -0.15 }, 0.7], ['compressor', { threshold: -20, ratio: 4, attack: 5, release: 80, autoMakeup: 1 }]),
  }),
  bass({
    name: 'Squelch Line', family: 'acid',
    target: { centroid: 200, subMid: 7 },
    why: 'Squelch without the screech: one saw and the sub, a short filter envelope with velocity on its depth and the resonance held at 0.45, plus slide on tied notes for 16th lines.',
    values: {
      'osc1.oct': -1, 'mix.osc1': 1, 'mix.osc2': 0, 'mix.sub': 0.15,
      'filter.cutoff': 900, 'filter.res': 0.45, 'filter.drive': 0.55, 'filter.kb': 0.4, 'filter.env': 4.2, 'filter.vel': 0.7,
      'fenv.attack': 0.001, 'fenv.decay': 0.3, 'fenv.sustain': 0.05, 'aenv.sustain': 1, 'aenv.release': 0.05,
      'glide.on': 1, 'glide.time': 0.06, 'glide.type': 1, 'glide.legato': 1, 'kb.legato': 1, 'drive.multi': 0.3,
    },
  }),
  bass({
    name: 'Plucky Thump', family: 'pluck',
    target: { centroid: 130, subMid: 8 },
    why: 'Measured a 7 Hz pulse on held notes: the filter envelope loops (short attack and decay), so a held note thumps on its own; plucky at the start, a pulsing bass when held.',
    values: { 'out.level': 0.6,
      'osc1.oct': -1, 'osc1.wave': 1.5, 'osc2.oct': -1, 'osc2.wave': 1, 'osc2.fine': 5, 'mix.osc1': 0.9, 'mix.osc2': 0.6, 'mix.sub': 0.35,
      'filter.cutoff': 280, 'filter.res': 0.3, 'filter.drive': 0.5, 'filter.kb': 0.5, 'filter.env': 2.8,
      'fenv.attack': 0.004, 'fenv.decay': 0.14, 'fenv.sustain': 0, 'fenv.release': 0.01, 'fenv.loop': 1,
      'aenv.sustain': 1, 'aenv.release': 0.12,
    },
  }),
  bass({
    name: 'Static Fuzz Floor', family: 'growl',
    target: { centroid: 250, subMid: 2 },
    why: 'Fuzzy static thickness under a low note: noise and feedback into a driven ladder, a slow attack (measured over a second) so the fuzz swells in, and a slow random LFO on the cutoff.',
    values: {
      'osc1.oct': -1, 'osc2.oct': -1, 'osc2.wave': 1, 'osc2.fine': -9, 'mix.osc1': 0.85, 'mix.osc2': 0.5, 'mix.sub': 0.12, 'mix.noise': 0.3, 'mix.fb': 0.3,
      'filter.cutoff': 1800, 'filter.res': 0.2, 'filter.drive': 0.75, 'filter.kb': 0.3, 'filter.env': 1.2, 'fenv.attack': 0.5, 'fenv.decay': 2, 'fenv.sustain': 0.6,
      'aenv.attack': 0.6, 'aenv.sustain': 1, 'aenv.release': 0.8, 'drive.multi': 0.4,
      'lfo2.rate': 0.35, 'lfo2.shape': 6, 'mod2.amt': 0.2, 'mod2.wheel': 0,
    },
    chain: chain(['drive', { mode: 1, drive: 10, tone: 0 }, 0.7]),
  }),
  bass({
    name: 'Storm Sweep', family: 'reese',
    target: { centroid: 424, subMid: -7.1 },
    why: 'A moving bass bed: two saws a little apart (measured beating near 4 Hz) under a slow triangle LFO on the 12 dB cutoff, legato so a line under the sweep stays smooth.',
    values: { 'out.level': 0.55,
      'osc1.oct': -1, 'osc2.oct': -1, 'osc2.fine': 14, 'mix.osc1': 0.9, 'mix.osc2': 0.85, 'mix.sub': 0,
      'filter.cutoff': 4000, 'filter.res': 0.3, 'filter.slope': 1, 'filter.drive': 0.45, 'filter.env': 0.6, 'aenv.attack': 0.05, 'aenv.sustain': 1, 'aenv.release': 0.5,
      'lfo2.rate': 0.25, 'lfo2.shape': 0, 'mod2.amt': 0.3, 'mod2.wheel': 0,
      'glide.on': 1, 'glide.time': 0.08, 'glide.legato': 1, 'kb.legato': 1,
    },
  }),
  bass({
    name: 'Reese Fog Walk', family: 'reese',
    why: 'His reese moved onto the ladder: two saws a fifth of a semitone apart beat slowly, the 12 dB slope at 700 Hz keeps the rub audible, and a 0.12 Hz LFO walks the cutoff the way his Walk macro does.',
    values: { 'out.level': 0.55,
      'osc1.oct': -1, 'osc2.oct': -1, 'osc2.fine': 20, 'mix.osc1': 0.9, 'mix.osc2': 0.9, 'mix.sub': 0.3,
      'filter.cutoff': 700, 'filter.res': 0.2, 'filter.slope': 1, 'filter.drive': 0.5, 'filter.env': 0.4, 'aenv.sustain': 1, 'aenv.release': 0.25,
      'lfo2.rate': 0.12, 'lfo2.shape': 1, 'mod2.amt': 0.25, 'mod2.wheel': 0,
    },
    chain: chain(['drive', { mode: 0, drive: 6, tone: 0 }, 0.7]),
  }),
  bass({
    name: 'Lydian Acid Line', family: 'acid',
    why: 'His acid rack on the ladder, with one change for taste: his resonance (0.84) comes down to 0.45, since he called every resonant take too much; the short decay, envelope depth and slide are kept.',
    values: {
      'osc1.oct': -1, 'mix.osc1': 1, 'mix.osc2': 0, 'filter.cutoff': 420, 'filter.res': 0.45, 'filter.drive': 0.6, 'filter.kb': 0.3, 'filter.env': 3.2, 'filter.vel': 0.6,
      'fenv.attack': 0.001, 'fenv.decay': 0.17, 'fenv.sustain': 0, 'aenv.sustain': 0.7, 'aenv.decay': 0.3, 'aenv.release': 0.04,
      'glide.on': 1, 'glide.time': 0.06, 'glide.type': 1, 'glide.legato': 1, 'kb.legato': 1, 'drive.multi': 0.4,
    },
    chain: chain(['drive', { mode: 0, drive: 10, tone: 0.1 }, 0.9]),
  }),
  bass({
    name: 'Long Take Growl', family: 'growl',
    why: 'His growl rack rebuilt: two pulses an octave apart, the 24 dB ladder at 260 Hz with the filter envelope snapping open, and a 0.35 Hz LFO on the wave shape and cutoff for the Movement macro.',
    values: { 'out.level': 0.55,
      'osc1.oct': -1, 'osc1.wave': 2.3, 'osc2.oct': -2, 'osc2.wave': 2.3, 'osc2.fine': 8, 'mix.osc1': 0.9, 'mix.osc2': 0.75, 'mix.sub': 0.2,
      'filter.cutoff': 260, 'filter.res': 0.4, 'filter.drive': 0.6, 'filter.env': 2.6, 'fenv.attack': 0.001, 'fenv.decay': 0.32, 'fenv.sustain': 0.1,
      'aenv.sustain': 1, 'aenv.release': 0.12, 'glide.on': 1, 'glide.time': 0.03,
      'lfo2.rate': 0.35, 'lfo2.shape': 0, 'mod2.amt': 0.15, 'mod2.wheel': 0, 'mod3.src': 1, 'mod3.dst': 6, 'mod3.amt': 0.2, 'mod3.wheel': 0,
    },
    chain: chain(['drive', { mode: 0, drive: 9, tone: 0 }, 0.8]),
  }),
  bass({
    name: '808 Low Boom', family: '808',
    why: 'An 808-style boom: a triangle with the filter envelope bending the pitch down about four semitones in a tenth of a second, a long amp decay and no sustain, the sub filling the floor; glide for 808 slides.',
    values: {
      'osc1.oct': -1, 'osc1.wave': 0, 'mix.osc1': 1, 'mix.osc2': 0, 'mix.sub': 0.3,
      'filter.cutoff': 400, 'filter.res': 0, 'filter.slope': 1, 'filter.drive': 0.3, 'filter.kb': 0.8, 'filter.env': 0,
      'fenv.attack': 0.001, 'fenv.decay': 0.09, 'fenv.sustain': 0, 'mod3.src': 2, 'mod3.dst': 1, 'mod3.amt': 0.33, 'mod3.wheel': 0,
      'aenv.attack': 0.001, 'aenv.decay': 1.6, 'aenv.sustain': 0, 'aenv.release': 0.5,
      'glide.on': 1, 'glide.time': 0.12, 'glide.type': 1, 'glide.legato': 1,
    },
    chain: chain(['drive', { mode: 1, drive: 8, tone: -0.2 }, 0.6]),
  }),
];
