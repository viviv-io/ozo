// The first project anchors in Sterope's format: Halftime (145) and Jungle (170), both in B minor, resonance kept low.
// Starting points from the plan, not measured: tune by ear. Glitch, Psybass and a textural floor come later.

import type { Anchor, HarmonyLanguage } from './flow/types';

/** B as a pitch class: the home tonic. */
export const B = 11;

/** The key never moves (fixed style, no wander): dark minor progressions around i. */
const DARK: HarmonyLanguage = { style: 'fixed', wander: 0, progressions: [['i', 'i', 'bVI', 'bVII'], ['i', 'iv', 'i', 'bVI'], ['i', 'bVII', 'bVI', 'bVII']] };

export const HALFTIME: Anchor = {
  id: 'vt-halftime',
  name: 'Halftime',
  kind: 'genre',
  mode: 'minor',
  crossfade: 16,
  energy: 0.55,
  warmth: 0.6,
  params: {
    tempo: 145,
    density: 0.25,
    pad: 0.35,
    pluck: 0.08,
    noise: 0.07,
    drums: 0.9,
    cutoff: 4200,
    resonance: 0.6,
    space: 0.3,
    swing: 0.04,
    brightness: 0.3,
    bass: 0.75,
    bassCutoff: 240,
    bassQ: 1.2,
    bassEnv: 320,
    bassDecay: 0.7,
    bassSaw: 0.55,
    bassReese: 0.7,
    glide: 0.06,
    stab: 0,
    fm: 0,
    crackle: 0.12,
    delay: 3,
    feedback: 0.3,
    chordBars: 8,
  },
  // Kick on the one, snare on the three: the half-time drop. Hats sparse, a ghost before the snare.
  lanes: {
    kick: 'X.........x..5..',
    snare: '........X.....o.',
    clap: '........6.......',
    hat: '..x...x.o.x...x.',
    openHat: '..............5.',
  },
  bassLine: '1! - - - - - - - . . 1 - 5, - - -',
  harmony: DARK,
  sound: 'Half-time at 145 in B minor: a heavy kick on the one, a cracked snare on the three, a Reese sub under a dark pad and some static.',
};

export const JUNGLE: Anchor = {
  id: 'vt-jungle',
  name: 'Jungle',
  kind: 'genre',
  mode: 'minor',
  crossfade: 16,
  energy: 0.9,
  warmth: 0.6,
  params: {
    tempo: 170,
    density: 0.3,
    pad: 0.25,
    pluck: 0.06,
    noise: 0.05,
    drums: 0.9,
    cutoff: 4800,
    resonance: 0.6,
    space: 0.25,
    swing: 0.03,
    brightness: 0.35,
    bass: 0.8,
    bassCutoff: 260,
    bassQ: 1.2,
    bassEnv: 380,
    bassDecay: 0.8,
    bassSaw: 0.45,
    bassReese: 0.8,
    glide: 0.05,
    stab: 0,
    fm: 0,
    crackle: 0.1,
    delay: 3,
    feedback: 0.28,
    chordBars: 4,
  },
  // Two-step kick, snares on 2 and 4 with rolling ghosts, busy hats: a broken jungle bar.
  lanes: {
    kick: 'X.........X..4..',
    snare: '....X..o.o..X..o',
    clap: '............5...',
    hat: 'x.xox.x.x.xox.x5',
    openHat: '......5.......x.',
  },
  bassLine: '1! - - - - - - - 1 - - - 5,~ 1 - -',
  harmony: DARK,
  sound: 'Jungle at 170 in B minor: a two-step kick, rolling ghost snares and a long Reese sub, hats tucked under a lowpass.',
};

export const VT_ANCHORS: readonly Anchor[] = [HALFTIME, JUNGLE];

/** The energy slider (0..1) as a point between the anchors; low energy also leans into soundscape (fewer drums). */
export function energyPoint(e: number): { energy: number; soundscape: number } {
  const x = Math.max(0, Math.min(1, e));
  return { energy: 0.45 + 0.55 * x, soundscape: x < 0.3 ? (0.3 - x) * 1.6 : 0 };
}
