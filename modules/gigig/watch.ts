// gigig's music sense, pure (no React, no audio, no MIDI), so tests feed it notes:
// - nameHeld: what the held notes are ("Dm", "C/E", "Bm7♭5", "D + A · perfect fifth", "D"), spelled in the key's
//   sharps or flats, with the notes lowest first, a short line on what it is, other likely names and the fit to a key.
// - KeyWatch: a running guess of the key from the notes of the last few seconds (each note weighs by how long it was
//   held and how hard it was played, and fades with a half-life once let go), with a 0..1 confidence.
// - compareKeys: whether your key matches the one the engine plays.
// The chord and key maths are the repo's theory package (theory: nameChord, detectKey, spelling); this adds the
// words, the decay and the key context.
import {
  type Accidentals, KEY_SCALES, bestTonic, detectKey, formatNoteName, intervalName, nameChord, scaleById, scalePitchClasses,
  simpleName, spellScale,
} from 'theory';

const mod12 = (n: number) => ((n % 12) + 12) % 12;

// ---------------------------------------------------------------- keys

export type Mode = 'major' | 'minor';
export interface KeyRef {
  /** Pitch class of the tonic, 0..11. */
  tonic: number;
  /** The scale's pitch classes (any order). */
  pcs: readonly number[];
  /** "D minor", "B♭ major". */
  name: string;
}

const MAJOR = scaleById('major')!, MINOR = scaleById('minor')!;
const SCALE_OF = { major: MAJOR, minor: MINOR } as const;
/** Only major and natural minor are guessed: a few seconds of playing can't tell the modes apart reliably. */
const GUESS_SCALES = KEY_SCALES.filter((s) => s.id === 'major' || s.id === 'minor');

/** A key's tonic spelled the usual way (B♭ major, F♯ minor, E♭ minor), as ASCII ("Bb"); the UI turns it into ♭. */
export const tonicSpelled = (tonic: number, mode: Mode): string => formatNoteName(bestTonic(SCALE_OF[mode], mod12(tonic)));
export const keyOf = (tonic: number, mode: Mode): KeyRef => ({
  tonic: mod12(tonic), pcs: scalePitchClasses(SCALE_OF[mode], mod12(tonic)), name: `${tonicSpelled(tonic, mode)} ${mode}`,
});

/** How a key spells its notes: its seven names by pitch class, and whether it leans on sharps or flats. */
export function keySpelling(key: KeyRef | null): { names: Map<number, string>; prefer: Accidentals | 'auto' } {
  const names = new Map<number, string>();
  if (!key) return { names, prefer: 'auto' };
  // Spell with the scale the pcs belong to when it is major or natural minor; otherwise by the major scale of the tonic.
  const minor = [0, 2, 3, 5, 7, 8, 10].every((s) => key.pcs.includes(mod12(key.tonic + s)));
  const scale = minor ? MINOR : MAJOR;
  const spelled = spellScale(scale, bestTonic(scale, key.tonic));
  const pcs = scalePitchClasses(scale, key.tonic);
  let alter = 0;
  spelled.forEach((n, i) => { names.set(mod12(pcs[i]!), formatNoteName(n)); alter += Math.sign(n.alter); });
  return { names, prefer: alter < 0 ? 'flats' : alter > 0 ? 'sharps' : 'auto' };
}

// ---------------------------------------------------------------- chords

/** Plain words for the chord shapes people play most. */
const SHAPE_WORDS: Record<string, string> = {
  '': 'major triad', m: 'minor triad', dim: 'diminished triad', aug: 'augmented triad', '5': 'power chord (root and fifth)',
  sus2: 'suspended second', sus4: 'suspended fourth', '7sus4': 'dominant seventh, suspended fourth',
  '6': 'major sixth', m6: 'minor sixth', '7': 'dominant seventh', maj7: 'major seventh', m7: 'minor seventh',
  m7b5: 'half-diminished seventh', dim7: 'diminished seventh', mMaj7: 'minor-major seventh', 'm(maj7)': 'minor-major seventh',
  add9: 'major, added ninth', madd9: 'minor, added ninth', '9': 'dominant ninth', maj9: 'major ninth', m9: 'minor ninth',
  '6/9': 'six-nine', '11': 'dominant eleventh', m11: 'minor eleventh', '13': 'dominant thirteenth', aug7: 'augmented seventh', '7#5': 'augmented seventh',
};
const INVERSION_WORDS = ['', 'first inversion', 'second inversion', 'third inversion'] as const;

export type Fit = 'in' | 'partly' | 'out';
export interface Held {
  kind: 'none' | 'note' | 'interval' | 'chord';
  /** "Dm", "C/E", "D + A", "D"; "" when nothing is held. ASCII sharps and flats (maia-ui shows ♯ ♭). */
  chord: string;
  /** Note names lowest first, one per pitch class ("D", "F", "A"). */
  notes: string[];
  /** "minor triad", "major triad, first inversion", "perfect fifth", "octave". */
  detail: string;
  /** Other likely names (up to two). */
  also: string[];
  /** Against the key given; null without one. */
  fit: Fit | null;
  /** Pitch classes held. */
  pcs: number[];
  /** Root pitch class of the chord (or the note), for the keys' dots; null for none. */
  root: number | null;
}

const NONE: Held = { kind: 'none', chord: '', notes: [], detail: '', also: [], fit: null, pcs: [], root: null };

/** Name the held notes (MIDI numbers), spelled for `key` when there is one, and say how they fit it. `spellIn` spells
 *  in another key than the one fit is measured against (your own key, while the engine plays another). */
export function nameHeld(held: Iterable<number>, key: KeyRef | null = null, spellIn: KeyRef | null = key): Held {
  const notes = [...new Set(held)].sort((a, b) => a - b);
  if (!notes.length) return NONE;
  const { names, prefer } = keySpelling(spellIn);
  const spell = (pc: number) => names.get(pc) ?? formatNoteName(simpleName(pc, prefer === 'auto' ? (spellIn ? 'sharps' : 'flats') : prefer));
  // Lowest first, one per pitch class.
  const pcs: number[] = [];
  for (const n of notes) if (!pcs.includes(mod12(n))) pcs.push(mod12(n));
  const inKey = key ? new Set(key.pcs.map(mod12)) : null;
  const out = inKey ? pcs.filter((p) => !inKey.has(p)).length : 0;
  const fit: Fit | null = !inKey ? null : out === 0 ? 'in' : out === pcs.length ? 'out' : 'partly';
  if (pcs.length === 1) {
    const octaves = notes.length > 1 ? (notes.length === 2 ? 'octave' : 'octaves') : '';
    return { kind: 'note', chord: spell(pcs[0]!), notes: [spell(pcs[0]!)], detail: octaves, also: [], fit, pcs, root: pcs[0]! };
  }
  if (pcs.length === 2) {
    // The interval between the two lowest different notes, folded into an octave (a tenth reads as a third).
    const lo = notes[0]!, hi = notes.find((n) => mod12(n) !== mod12(lo))!;
    const semis = (hi - lo) % 12;
    return { kind: 'interval', chord: `${spell(pcs[0]!)} + ${spell(pcs[1]!)}`, notes: pcs.map(spell), detail: intervalName(semis), also: [], fit, pcs, root: pcs[0]! };
  }
  const named = nameChord(notes, { limit: 3, rootless: false, prefer });
  const best = named[0];
  if (!best) return { kind: 'chord', chord: pcs.map(spell).join(' + '), notes: pcs.map(spell), detail: '', also: [], fit, pcs, root: null };
  // Spell the notes as the chord spells them (its tones), else in the key.
  const toneName = new Map(best.tones.map((t) => [t.pc, t.name] as const));
  const nameOf = (pc: number) => toneName.get(pc) ?? spell(pc);
  const words = SHAPE_WORDS[best.suffix] ?? '';
  const inv = best.bassOutside ? `over ${best.bassName}` : INVERSION_WORDS[best.inversion] ?? '';
  return {
    kind: 'chord', chord: best.symbol, notes: pcs.map(nameOf), detail: [words, inv].filter(Boolean).join(', '),
    also: named.slice(1, 3).filter((c) => c.likelihood > 0.08).map((c) => c.symbol), fit, pcs, root: best.rootPc,
  };
}

// ---------------------------------------------------------------- the key from recent notes

export interface KeyGuess extends KeyRef {
  mode: Mode;
  /** 0..1: how far ahead of the next key with other notes or another tonic, and how many notes there were. */
  confidence: number;
}

export interface KeyWatchOptions {
  /** Seconds a let-go note keeps counting at all. Default 14. */
  window?: number;
  /** Seconds for a let-go note's weight to halve. Default 5. */
  halfLife?: number;
}

interface Played { pitch: number; start: number; end: number | null; vel: number }

/** A running key guess. Times are seconds (performance.now() / 1000 in the page). */
export class KeyWatch {
  private notes: Played[] = [];
  readonly window: number;
  readonly halfLife: number;
  constructor(o: KeyWatchOptions = {}) { this.window = o.window ?? 14; this.halfLife = o.halfLife ?? 5; }

  on(pitch: number, t: number, velocity = 1): void {
    this.off(pitch, t);
    this.notes.push({ pitch, start: t, end: null, vel: Math.max(0, Math.min(1, velocity)) });
  }
  off(pitch: number, t: number): void { for (const n of this.notes) if (n.pitch === pitch && n.end === null) n.end = t; }
  /** Let every note go (all notes off), keeping what was heard. */
  release(t: number): void { for (const n of this.notes) if (n.end === null) n.end = t; }
  /** Forget everything. */
  clear(): void { this.notes = []; }
  get size(): number { return this.notes.length; }

  /** Each note's weight now: a short tap counts, a long hold counts more (up to 3 s), loud a bit more than soft; once
   *  let go it fades with the half-life and drops out after the window. */
  weights(t: number): { pitch: number; weight: number }[] {
    this.notes = this.notes.filter((n) => n.end === null || t - n.end <= this.window);
    return this.notes.map((n) => {
      const end = n.end ?? t;
      const held = Math.min(3, Math.max(0, end - n.start));
      const fade = Math.pow(0.5, Math.max(0, t - end) / this.halfLife);
      return { pitch: n.pitch, weight: (0.35 + held) * (0.6 + 0.4 * n.vel) * fade };
    }).filter((w) => w.weight > 0.01);
  }

  /** The key now, or null while there is too little to go on (fewer than three different notes). */
  estimate(t: number): KeyGuess | null {
    const w = this.weights(t);
    if (new Set(w.map((x) => mod12(x.pitch))).size < 3) return null;
    const d = detectKey(w, { scales: GUESS_SCALES, limit: 4 });
    if (!d.best) return null;
    const mode: Mode = d.best.scale.id === 'minor' ? 'minor' : 'major';
    // A few notes can't make a key clear, however well they fit: full confidence needs about eight notes in the window.
    return { ...keyOf(d.best.tonic, mode), mode, confidence: d.confidence * Math.min(1, w.length / 8) };
  }
}

// ---------------------------------------------------------------- you and the engine

export type Match = 'same' | 'relative' | 'near' | 'other';
/** "same": the same key; "relative": the same notes from another tonic (D minor and F major); "near": all but one note
 *  shared (a fifth apart); "other". */
export function compareKeys(yours: KeyRef, engine: KeyRef): Match {
  const a = new Set(yours.pcs.map(mod12)), b = new Set(engine.pcs.map(mod12));
  const shared = [...a].filter((p) => b.has(p)).length;
  const same = shared === a.size && a.size === b.size;
  if (same && mod12(yours.tonic) === mod12(engine.tonic)) return 'same';
  if (same) return 'relative';
  if (shared >= Math.max(a.size, b.size) - 1) return 'near';
  return 'other';
}
export const MATCH_WORDS: Record<Match, string> = {
  same: 'you match', relative: 'same notes, other tonic', near: 'one note apart', other: 'a different key',
};
