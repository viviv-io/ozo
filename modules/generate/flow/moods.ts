import type { Anchor, ModeName, Params } from './types';

/** What a mood spells out; the rest comes from MOOD_BASE and the factory below. */
interface MoodSpec {
  id: string;
  name: string;
  key: string;
  mode: ModeName;
  crossfade: number;
  params: Pick<Params, 'tempo' | 'density' | 'pad' | 'pluck' | 'noise' | 'drums' | 'cutoff' | 'resonance' | 'space' | 'swing' | 'brightness'>;
  sound: string;
}

/** Where each mood sits on the energy x warmth pad (used for blend distance, not for pad weights). */
const PLACES: Record<string, [number, number]> = {
  calm: [0.12, 0.35], focus: [0.4, 0.45], uplift: [0.5, 0.55], rest: [0.1, 0.25],
  moody: [0.3, 0.6], night: [0.05, 0.2], deep: [0.35, 0.4],
};

/** The voices moods did not have before genres: off or gentle. */
const MOOD_BASE = {
  bassCutoff: 300, bassQ: 0.7, bassEnv: 0, bassDecay: 1.6, bassSaw: 0, bassReese: 0, glide: 0,
  stab: 0, fm: 0, crackle: 0, delay: 3, feedback: 0.32, chordBars: 1,
} as const;

/** A mood as an anchor: the old soft pulse becomes quarter kicks and off-beat hats, the old bass a held root. */
function mood(spec: MoodSpec): Anchor {
  const [energy, warmth] = PLACES[spec.id] ?? [0.2, 0.4];
  const beat = spec.params.drums > 0;
  return {
    ...spec,
    kind: 'mood',
    energy,
    warmth,
    params: { ...MOOD_BASE, ...spec.params, bass: spec.params.pad * 0.5 },
    lanes: beat ? { kick: 'x...x...x...x...', hat: '..x...x...x...x.' } : {},
    bassLine: '1 - - - - - - - - - - - . . . .',
  };
}

/**
 * Seven listening moods (Calm, Focus, Uplift, Rest, Moody, Night, Deep focus). All are meant to sit gently under thought:
 * nothing harsh, nothing sudden, and nothing that asks for attention.
 */
export const MOODS: readonly Anchor[] = [
  mood({
    id: 'calm',
    name: 'Calm',
    key: '1',
    mode: 'lydian',
    crossfade: 6,
    params: {
      tempo: 66,
      density: 0.2,
      pad: 0.85,
      pluck: 0.18,
      noise: 0.05,
      drums: 0,
      cutoff: 1200,
      resonance: 0.7,
      space: 0.75,
      swing: 0,
      brightness: 0.3,
    },
    sound: 'Sparse and calm: a slow lydian pad with a few soft plucks and lots of space.',
  }),
  mood({
    id: 'focus',
    name: 'Focus',
    key: '2',
    mode: 'dorian',
    crossfade: 4,
    params: {
      tempo: 88,
      density: 0.55,
      pad: 0.6,
      pluck: 0.5,
      noise: 0.08,
      drums: 0.3,
      cutoff: 2600,
      resonance: 1,
      space: 0.5,
      swing: 0.16,
      brightness: 0.6,
    },
    sound: 'A gentle build: dorian motion, more plucks and a light pulse with a touch of swing.',
  }),
  mood({
    id: 'uplift',
    name: 'Uplift',
    key: '3',
    mode: 'major',
    crossfade: 5,
    params: {
      tempo: 72,
      density: 0.3,
      pad: 0.5,
      pluck: 0.4,
      noise: 0.03,
      drums: 0,
      cutoff: 3000,
      resonance: 0.6,
      space: 0.6,
      swing: 0,
      brightness: 0.55,
    },
    sound: 'Light and open: bright major plucks over a soft pad, lifting without pushing.',
  }),
  mood({
    id: 'rest',
    name: 'Rest',
    key: '4',
    mode: 'major',
    crossfade: 7,
    params: {
      tempo: 64,
      density: 0.22,
      pad: 0.9,
      pluck: 0.2,
      noise: 0.04,
      drums: 0,
      cutoff: 1400,
      resonance: 0.6,
      space: 0.7,
      swing: 0,
      brightness: 0.35,
    },
    sound: 'A warm settle: pad-led major, low density and a soft cutoff.',
  }),
  mood({
    id: 'moody',
    name: 'Moody',
    key: '5',
    mode: 'phrygian',
    crossfade: 3.5,
    params: {
      tempo: 70,
      density: 0.3,
      pad: 0.6,
      pluck: 0.3,
      noise: 0.22,
      drums: 0.1,
      cutoff: 1000,
      resonance: 2.5,
      space: 0.45,
      swing: 0.1,
      brightness: 0.4,
    },
    sound: 'Dusky and brooding: phrygian colour, a little more noise and resonance, never loud.',
  }),
  mood({
    id: 'night',
    name: 'Night',
    key: '6',
    mode: 'minorPentatonic',
    crossfade: 8,
    params: {
      tempo: 52,
      density: 0.12,
      pad: 0.95,
      pluck: 0.08,
      noise: 0.06,
      drums: 0,
      cutoff: 700,
      resonance: 0.8,
      space: 0.9,
      swing: 0,
      brightness: 0.2,
    },
    sound: 'Very slow and dark: almost all minor-pentatonic pad with maximum space.',
  }),
  mood({
    id: 'deep',
    name: 'Deep focus',
    key: '7',
    mode: 'dorian',
    crossfade: 5,
    params: {
      tempo: 80,
      density: 0.45,
      pad: 0.55,
      pluck: 0.4,
      noise: 0.05,
      drums: 0.25,
      cutoff: 2000,
      resonance: 0.9,
      space: 0.4,
      swing: 0.08,
      brightness: 0.5,
    },
    sound: 'Steady and unobtrusive: dorian at a walking pace, soft pulse and little swing.',
  }),
];

export function moodById(id: string): Anchor | undefined {
  return MOODS.find((mood) => mood.id === id);
}

export function moodToJson(mood: Anchor): string {
  return JSON.stringify(mood, null, 2);
}
