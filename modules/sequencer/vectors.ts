// Arp order test vectors: held notes in press order, mode, octave range, and the expected note order of one cycle.
// Drafted by a local model (see README, Provenance) and reviewed by hand; corrections are marked.

import type { ArpMode } from './arp';

export interface ArpVector {
  pressed: number[];
  mode: ArpMode;
  octaves: number;
  expect: number[];
}

export const ARP_VECTORS: readonly ArpVector[] = [
  // C major triad pressed E, C, G.
  { pressed: [64, 60, 67], mode: 'up', octaves: 1, expect: [60, 64, 67] },
  { pressed: [64, 60, 67], mode: 'down', octaves: 1, expect: [67, 64, 60] },
  { pressed: [64, 60, 67], mode: 'up-down', octaves: 1, expect: [60, 64, 67, 64] },
  { pressed: [64, 60, 67], mode: 'down-up', octaves: 1, expect: [67, 64, 60, 64] },
  { pressed: [64, 60, 67], mode: 'as-played', octaves: 1, expect: [64, 60, 67] },
  { pressed: [64, 60, 67], mode: 'up', octaves: 2, expect: [60, 64, 67, 72, 76, 79] },
  { pressed: [64, 60, 67], mode: 'down', octaves: 2, expect: [79, 76, 72, 67, 64, 60] },
  // Corrected: the model repeated the top note at the turn (…79, 79, 76…) and dropped the final 64.
  { pressed: [64, 60, 67], mode: 'up-down', octaves: 2, expect: [60, 64, 67, 72, 76, 79, 76, 72, 67, 64] },
  // Corrected: the model stopped after …60, 60, 64 (repeated the bottom note, cycle cut short).
  { pressed: [64, 60, 67], mode: 'down-up', octaves: 2, expect: [79, 76, 72, 67, 64, 60, 64, 67, 72, 76] },
  { pressed: [64, 60, 67], mode: 'as-played', octaves: 2, expect: [64, 60, 67, 76, 72, 79] },

  // Four notes pressed D, A, F, C (sorted A C D F).
  { pressed: [62, 57, 65, 60], mode: 'up', octaves: 1, expect: [57, 60, 62, 65] },
  { pressed: [62, 57, 65, 60], mode: 'down', octaves: 1, expect: [65, 62, 60, 57] },
  // Corrected: the model repeated the bottom note at the end of the cycle (…60, 57).
  { pressed: [62, 57, 65, 60], mode: 'up-down', octaves: 1, expect: [57, 60, 62, 65, 62, 60] },
  { pressed: [62, 57, 65, 60], mode: 'as-played', octaves: 1, expect: [62, 57, 65, 60] },
  { pressed: [62, 57, 65, 60], mode: 'up', octaves: 3, expect: [57, 60, 62, 65, 69, 72, 74, 77, 81, 84, 86, 89] },
  // Corrected: the model went down inside each octave but up through the octaves (65…57, 77…69, 89…81).
  { pressed: [62, 57, 65, 60], mode: 'down', octaves: 3, expect: [89, 86, 84, 81, 77, 74, 72, 69, 65, 62, 60, 57] },
  // Corrected: the model turned inside each octave instead of across the whole range.
  {
    pressed: [62, 57, 65, 60], mode: 'up-down', octaves: 3,
    expect: [57, 60, 62, 65, 69, 72, 74, 77, 81, 84, 86, 89, 86, 84, 81, 77, 74, 72, 69, 65, 62, 60],
  },
  { pressed: [62, 57, 65, 60], mode: 'as-played', octaves: 3, expect: [62, 57, 65, 60, 74, 69, 77, 72, 86, 81, 89, 84] },
];
