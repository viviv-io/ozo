// Push 2 in senes, the pure parts: which pad is which Session cell (8 tracks x 8 scenes, banked by the arrows), and the
// note-mode scale layout (Push's own "in key, fourths" layout: one scale degree per pad to the right, three degrees,
// a fourth, per row up, the root bottom left). No DOM, no MIDI: tests run it in Bun.
import { push2PadCell, push2PadNote } from '@quasar/push-mapper';

export interface Bank { track: number; scene: number }

/** The Session cell under a pad (tracks across, scenes down, as on screen), or null when the note is not a pad. */
export function padToCell(note: number, bank: Bank): { t: number; s: number } | null {
  const c = push2PadCell(note);
  return c ? { t: bank.track + c.col, s: bank.scene + c.row } : null;
}

/** The pad showing a Session cell, or null when the cell is outside the 8 x 8 window. */
export function cellToPad(t: number, s: number, bank: Bank): number | null {
  const col = t - bank.track, row = s - bank.scene;
  return col >= 0 && col < 8 && row >= 0 && row < 8 ? push2PadNote(row, col) : null;
}

/** Keep the window on the song: 0 .. count - 1 (it may show fewer than 8 tracks or scenes). */
export function clampBank(b: Bank, tracks: number, scenes: number): Bank {
  return { track: Math.max(0, Math.min(b.track, Math.max(0, tracks - 1))), scene: Math.max(0, Math.min(b.scene, Math.max(0, scenes - 1))) };
}

/** Move the window: arrows step one, Shift steps eight (Push's habit). */
export function moveBank(b: Bank, dir: 'up' | 'down' | 'left' | 'right', page: boolean, tracks: number, scenes: number): Bank {
  const n = page ? 8 : 1;
  const next = { ...b };
  if (dir === 'up') next.scene -= n;
  if (dir === 'down') next.scene += n;
  if (dir === 'left') next.track -= n;
  if (dir === 'right') next.track += n;
  return clampBank(next, tracks, scenes);
}

export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'minor pentatonic': [0, 3, 5, 7, 10],
} as const;
export type ScaleName = keyof typeof SCALES;
export const SCALE_NAMES = Object.keys(SCALES) as ScaleName[];
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export interface NoteLayout { root: number; scale: ScaleName; /** Octave of the bottom-left pad (MIDI octave, C3 = 60 is 5). */ octave: number }

/** Scale degree of a pad: column steps one degree, each row up steps three (a fourth in a seven-note scale). */
function degreeOf(row: number, col: number): number {
  return (7 - row) * 3 + col;
}

/** The MIDI note a pad plays in note mode, or null when it would leave 0..127 or the note is not a pad. */
export function padToNote(pad: number, l: NoteLayout): number | null {
  const c = push2PadCell(pad);
  if (!c) return null;
  const steps = SCALES[l.scale];
  const d = degreeOf(c.row, c.col);
  const n = l.octave * 12 + l.root + Math.floor(d / steps.length) * 12 + steps[d % steps.length]!;
  return n >= 0 && n <= 127 ? n : null;
}

/** True when the pad plays the scale's root (lit in the track colour; other in-key pads lit dim). */
export function padIsRoot(pad: number, l: NoteLayout): boolean {
  const n = padToNote(pad, l);
  return n !== null && (((n - l.root) % 12) + 12) % 12 === 0;
}

/** Every pad that plays `note` (one note can sit on two pads, a row up and three to the left). */
export function padsForNote(note: number, l: NoteLayout): number[] {
  const out: number[] = [];
  for (let pad = 36; pad <= 99; pad++) if (padToNote(pad, l) === note) out.push(pad);
  return out;
}

export const noteName = (n: number): string => `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 2}`;
