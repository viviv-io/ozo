/**
 * Moods and genres are both "anchors": plain data the engine blends. Every
 * number in Params is blended by weight; the discrete parts (mode, bass line,
 * signature) follow the leading anchor and only switch at a bar line.
 */

export type ModeName = 'major' | 'minor' | 'dorian' | 'lydian' | 'mixolydian' | 'pentatonic' | 'minorPentatonic' | 'phrygian';

export interface Params {
  /** Written tempo in BPM, 40..180. The clock may play it as half or double time; see clock.ts. */
  tempo: number;
  /** 0..1, how many melodic steps get a pluck. */
  density: number;
  /** Layer levels, 0..1. */
  pad: number;
  pluck: number;
  /** Noise bed (masking), 0..1. */
  noise: number;
  /** Drum bus level, 0..1. 0 = no beat. */
  drums: number;
  /** Master lowpass, Hz (200..8000). */
  cutoff: number;
  /** Master lowpass Q, 0.1..12. */
  resonance: number;
  /** 0..1 echo/reverb send. */
  space: number;
  /** 0..0.5, delay of every second step as a fraction of a step. */
  swing: number;
  /** 0..1, pluck tone and octave reach. */
  brightness: number;
  /** Bass level, 0..1. */
  bass: number;
  /** Bass filter base cutoff, Hz 80..2000. */
  bassCutoff: number;
  /** Bass filter Q, 0.5..14 (acid sits at 8..14). */
  bassQ: number;
  /** Bass filter envelope amount, Hz 0..3000, scaled by accents. */
  bassEnv: number;
  /** Bass filter/amp envelope decay, seconds 0.08..2. */
  bassDecay: number;
  /** 0..1 mix from sine (0) to saw (1). */
  bassSaw: number;
  /** 0..1, level of a second saw 15 cents away (Reese). */
  bassReese: number;
  /** Bass glide for slides, seconds 0..0.2. */
  glide: number;
  /** Off-beat chord stab level, 0..1 (needs a `stab` lane). */
  stab: number;
  /** 0..1, how much the pluck becomes FM "Rhodes" keys. */
  fm: number;
  /** 0..1, vinyl crackle. */
  crackle: number;
  /** Echo time in steps, 2..4 (2 = 1/8, 3 = dotted 1/8, 4 = 1/4). */
  delay: number;
  /** Echo feedback, 0..0.6. */
  feedback: number;
  /** Bars per chord, 1..16. */
  chordBars: number;
}

/** Kept for older call sites: a mood's params are the same shape. */
export type MoodParams = Params;

/** Drum lanes. `rim` covers rim, wood and metal ticks; `stab` triggers the chord stab voice. */
export type LaneName = 'kick' | 'snare' | 'clap' | 'hat' | 'openHat' | 'rim' | 'shaker' | 'stab';

/**
 * A 16-step lane as a string, one char per step (step 1 = downbeat):
 * 'X' hit vel 1, 'x' hit vel 0.7, 'o' ghost vel 0.3, '1'..'9' probability 0.1..0.9 at vel 0.5, '.' rest.
 */
export type LanePattern = string;

/**
 * A 16-step bass line as 16 space-separated tokens:
 * '.' rest, '-' hold the previous note, '1'..'7' scale degree of the current chord (1 = chord root),
 * '8' octave up, 'b' prefix not allowed (the mode decides flats).
 * Suffixes: '!' accent, '~' slide into the next note, ',' one octave down. Example: '1! . 1 8~ 3 .'
 */
export type BassLine = string;

export interface Anchor {
  id: string;
  name: string;
  kind: 'mood' | 'genre';
  /** Single key '1'..'9' for moods; genres have none. */
  key?: string;
  mode: ModeName;
  /** Seconds to blend into this anchor. */
  crossfade: number;
  /** Position on the energy (0 calm .. 1 driving) and warmth (0 warm, dusty .. 1 synthetic, bright) pad. */
  energy: number;
  warmth: number;
  params: Params;
  /** Drum lanes, 16 steps at the written tempo. Missing lanes are silent. */
  lanes: Partial<Record<LaneName, LanePattern>>;
  bassLine: BassLine;
  /** Chord habits and modulation style; blended like drums (style and progression follow the leader). */
  harmony?: HarmonyLanguage;
  /** Short design note: how it is meant to sound. */
  sound: string;
}

/** Older name: a mood is an anchor with kind 'mood'. */
export type Mood = Anchor;

/**
 * How the key moves:
 * - functional: pivot-chord modulation to closely related keys, one circle-of-fifths step at a time, with a dominant.
 * - mediant: film-like chromatic third relations (tonic up or down 3 or 4 semitones), under a filter dip.
 * - interchange: the tonic stays; the mode switches straight to its parallel, and chords borrow from it.
 * - drift: one note changes at a time (mode ladder rungs and fifth steps).
 * - fixed: the tonic never moves; only the mode walks the ladder.
 */
export type ModStyle = 'functional' | 'mediant' | 'interchange' | 'drift' | 'fixed';

/** A genre's harmonic language: its chord habits and how it modulates. */
export interface HarmonyLanguage {
  /**
   * Chord progressions, one token per chord slot (a slot lasts `chordBars`). Tokens are roman numerals relative to
   * the tonic ('I', 'ii', 'V7', 'bVI', 'iv', 'vii°', 'IVmaj7') or diatonic degrees in the current mode ('1'..'7',
   * '57' = diatonic seventh on degree 5). See parseChord in harmony.ts.
   */
  progressions: string[][];
  style: ModStyle;
  /** 0..1: how often it modulates on its own to a closely related key and back (per phrase). */
  wander: number;
}
