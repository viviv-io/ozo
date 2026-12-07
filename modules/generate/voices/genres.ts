// Generate's genres for setGenre (and the station's !genre): the two home anchors (Halftime, Jungle), six from the
// genre map (footwork, keygen, wave, deep dubstep, neurofunk, future garage), and Sterope's eleven. Starting points,
// not measured: tune by ear. They join the engine as 'mood' anchors, so the energy dial still walks only Halftime and
// Jungle; a genre pick plays the genre as written until the dial moves or the genre is cleared.
import { HALFTIME, JUNGLE } from '../anchors';
import { GENRES as STEROPE } from '../flow/genres';
import type { Anchor, HarmonyLanguage, Params } from '../flow/types';

const DARK: HarmonyLanguage = { style: 'fixed', wander: 0, progressions: [['i', 'i', 'bVI', 'bVII'], ['i', 'iv', 'i', 'bVI'], ['i', 'bVII', 'bVI', 'bVII']] };
const base = (over: Partial<Params>): Params => ({ ...HALFTIME.params, ...over });

/** The genre map's branches, written for Generate. Each `lanes` string is one 16-step bar at the written tempo. */
export const MAP_GENRES: readonly Anchor[] = [
  {
    id: 'footwork', name: 'Footwork', kind: 'mood', mode: 'dorian', crossfade: 8, energy: 0.85, warmth: 0.5,
    params: base({ tempo: 160, density: 0.35, pad: 0.15, pluck: 0.05, drums: 0.95, cutoff: 5200, swing: 0, bass: 0.85, bassSaw: 0.1, bassReese: 0.1, bassDecay: 0.45, chordBars: 4, crackle: 0.04 }),
    // Syncopated kicks against a clap on three, rolling rims: the triplet-feeling footwork bar.
    lanes: { kick: 'X..X..X...X..X..', clap: '........X.......', hat: 'x.x.x.x.x.x.x.x.', rim: '..o...o..o...o..' },
    bassLine: '1! - - 1 - - 1 - - . 1 - - 1 - .',
    harmony: DARK,
    sound: 'Footwork at 160: syncopated kicks, a clap on three, a sine sub on the kicks; vovov stutters over it.',
  },
  {
    id: 'keygen', name: 'Keygen', kind: 'mood', mode: 'minor', crossfade: 6, energy: 0.7, warmth: 0.9,
    params: base({ tempo: 125, density: 0.7, pad: 0.1, pluck: 0.12, drums: 0.7, cutoff: 7000, brightness: 0.85, bass: 0.6, bassSaw: 0.9, bassReese: 0, bassQ: 1, chordBars: 2, crackle: 0, space: 0.2 }),
    lanes: { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.' },
    bassLine: '1 . 1 . 5, . 1 . 1 . 5, . 8 . 5, .',
    harmony: { style: 'fixed', wander: 0, progressions: [['i', 'bVI', 'bIII', 'bVII'], ['i', 'iv', 'bVII', 'i']] },
    sound: 'Keygen and cracktro at 125: four on the floor, octave bass, fast arps; pipip plays it.',
  },
  {
    id: 'wave', name: 'Wave', kind: 'mood', mode: 'minor', crossfade: 12, energy: 0.6, warmth: 0.7,
    params: base({ tempo: 140, density: 0.25, pad: 0.55, pluck: 0.06, drums: 0.85, cutoff: 4600, space: 0.45, bassReese: 0.9, bassSaw: 0.6, chordBars: 4 }),
    lanes: { kick: 'X.........X.....', snare: '........X.......', hat: '..x...x...x...x.', openHat: '......5.......5.' },
    bassLine: '1! - - - - - - - 1 - - - 4, - - -',
    harmony: DARK,
    sound: 'Wave at 140: dark halftime, wide chords pumping under a Reese, an airy vocal lead.',
  },
  {
    id: 'deep-dubstep', name: 'Deep dubstep', kind: 'mood', mode: 'phrygian', crossfade: 12, energy: 0.55, warmth: 0.45,
    params: base({ tempo: 140, density: 0.15, pad: 0.25, pluck: 0.04, drums: 0.85, cutoff: 3800, space: 0.5, bass: 0.9, bassSaw: 0.15, bassReese: 0.2, bassDecay: 1.2, chordBars: 8, swing: 0.08 }),
    lanes: { kick: 'X.........x.....', snare: '........X.......', hat: '..o..o..o..o..o.', rim: '.............o..' },
    bassLine: '1! - - - - - - - . . . . 2 - - -',
    harmony: { style: 'fixed', wander: 0, progressions: [['i', 'bII', 'i', 'i'], ['i', 'i', 'bII', 'bVII']] },
    sound: 'Deep dubstep at 140: half-step kick and snare, swung hats, sub weight and space.',
  },
  {
    id: 'neurofunk', name: 'Neurofunk', kind: 'mood', mode: 'minor', crossfade: 8, energy: 0.95, warmth: 0.8,
    params: base({ tempo: 174, density: 0.3, pad: 0.15, pluck: 0.05, drums: 0.95, cutoff: 5600, bass: 0.85, bassSaw: 0.9, bassReese: 1, bassQ: 2, bassEnv: 900, bassDecay: 0.35, chordBars: 4 }),
    lanes: { kick: 'X.........X.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', shaker: '.o.o.o.o.o.o.o.o' },
    bassLine: '1! - 1 . 1~ 3 - . 1! . 5, - 1 - 1 .',
    harmony: DARK,
    sound: 'Neurofunk at 174: two-step drums, a moving resampled Reese, formants that talk.',
  },
  {
    id: 'future-garage', name: 'Future garage', kind: 'mood', mode: 'minor', crossfade: 12, energy: 0.5, warmth: 0.55,
    params: base({ tempo: 132, density: 0.3, pad: 0.5, pluck: 0.06, drums: 0.8, cutoff: 4200, space: 0.55, swing: 0.14, bass: 0.7, bassSaw: 0.3, bassReese: 0.5, chordBars: 4, crackle: 0.15 }),
    lanes: { kick: 'X......x..X.....', snare: '....X.......X...', hat: 'x.xox.x.x.xox.x.', openHat: '..............5.' },
    bassLine: '1 - - . . . 1 - . . 5, - - . . .',
    harmony: DARK,
    sound: 'Future garage at 132: swung two-step, night pads, pitched vocal chops, rain.',
  },
];

/** The anchors Generate adds for setGenre (all kind 'mood': see the top note); Halftime and Jungle are already there. */
export const GENRE_ANCHORS: readonly Anchor[] = [
  ...MAP_GENRES,
  ...STEROPE.map((g) => ({ ...g, id: `st-${g.id}`, kind: 'mood' as const })),
];

/** The genre ids setGenre takes, and the anchor each plays. */
export const GENRE_IDS: readonly string[] = [
  'halftime', 'jungle', ...MAP_GENRES.map((g) => g.id), ...STEROPE.map((g) => g.id),
];

const ALIASES: Readonly<Record<string, string>> = {
  'half-time': 'halftime', ht: 'halftime', dnb: 'dnb', 'drum and bass': 'dnb', 'drum & bass': 'dnb', chip: 'keygen', chiptune: 'keygen',
  cracktro: 'keygen', 'deep dubstep': 'deep-dubstep', dubstep: 'deep-dubstep', neuro: 'neurofunk', garage: 'future-garage',
  'future garage': 'future-garage', ukg: 'future-garage', 'lo-fi': 'lofi', 'deep house': 'deephouse', house: 'deephouse',
};

/** A typed genre ("Deep Dubstep", "chip", "dnb") to a genre id, or null. */
export function genreId(name: string): string | null {
  const k = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const id = ALIASES[k] ?? k.replace(/ /g, '-');
  return GENRE_IDS.includes(id) ? id : null;
}

/** The engine anchor a genre id plays. */
export function anchorFor(id: string): string {
  if (id === 'halftime') return HALFTIME.id;
  if (id === 'jungle') return JUNGLE.id;
  if (MAP_GENRES.some((g) => g.id === id)) return id;
  return `st-${id}`;
}

export function genreName(id: string): string {
  return [HALFTIME, JUNGLE, ...GENRE_ANCHORS].find((a) => a.id === anchorFor(id))?.name ?? id;
}
