// Create's music theory, behind one function: `theory()`. This is the only file in Create that imports the shared
// theory package (theory): keys, progressions tagged by genre and mood, voice leading, and the plan() that
// writes chords, bass and melody that agree. Swap the package here and nothing else in Create changes.

import {
  type BassStyle, type Key, type Note, type ProgressionDef, type SongPlan,
  chordScale, findProgressions, plan, progressionFor, realize, rng, scaleById,
} from 'theory';

export interface ScaleDef { id: string; label: string; hint: string; pkg: string }

/** The scales Create offers, in plain words, each mapped to the package's scale id. */
export const SCALES: ScaleDef[] = [
  { id: 'minor', label: 'Minor', hint: 'dark, the usual home for bass music', pkg: 'minor' },
  { id: 'harmonic', label: 'Harmonic minor', hint: 'dark with an exotic pull back home', pkg: 'harmonic-minor' },
  { id: 'melodic', label: 'Melodic minor', hint: 'dark but smooth going up', pkg: 'melodic-minor' },
  { id: 'phrygian', label: 'Phrygian', hint: 'tense, a half step above home', pkg: 'phrygian' },
  { id: 'dorian', label: 'Dorian', hint: 'moody but warm', pkg: 'dorian' },
  { id: 'major', label: 'Major', hint: 'bright and open', pkg: 'major' },
  { id: 'lydian', label: 'Lydian', hint: 'dreamy, floating', pkg: 'lydian' },
];

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export type { BassStyle, Note };

/** A progression picked for the song: the package's tagged definition, realised in the key. */
export interface Progression { id: string; name: string; romans: string[]; bars: number; chords: { symbol: string; pcs: number[]; diatonic: boolean }[]; why: string }

export interface PlanAsk {
  root: number; scale: string; progression: Progression; bars: number; seed: number; sevenths: boolean;
  bass?: BassStyle; density?: number; melodyLow?: number; melodyHigh?: number;
}

export interface Theory {
  scale(id: string): ScaleDef;
  /** Pitch classes of the key, root first. */
  scaleNotes(root: number, scale: string): number[];
  /** A tagged progression for the key, genre and mood, picked by `pick` (any integer: the chords' Try another). */
  progression(root: number, scale: string, genre: string, mood: string, pick: number): Progression;
  /** Chords, bass and melody that agree, for `bars` bars starting on the progression's first chord. Notes in beats. */
  plan(ask: PlanAsk): SongPlan;
  /** The notes that fit over a chord in the key (a borrowed chord's own notes win while it plays). */
  chordScale(chordPcs: number[], root: number, scale: string): number[];
  /** Nearest MIDI note to `near` whose pitch class is `pc`. */
  place(pc: number, near: number): number;
  inKey(midi: number, root: number, scale: string): boolean;
  name(pc: number): string;
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

function makeTheory(): Theory {
  const scale = (id: string) => SCALES.find((s) => s.id === id) ?? SCALES[0];
  const key = (root: number, id: string): Key => ({ tonic: mod(root, 12), scale: scaleById(scale(id).pkg)! });
  const scaleNotes = (root: number, id: string) => { const k = key(root, id); return k.scale.steps.map((s) => mod(k.tonic + s, 12)); };
  const progCache = new Map<string, Progression>();
  const planCache = new Map<string, SongPlan>();
  return {
    scale,
    scaleNotes,
    progression(root, id, genre, mood, pick) {
      const ck = [root, id, genre, mood, pick].join('|');
      const hit = progCache.get(ck); if (hit) return hit;
      const k = key(root, id);
      // the package weighs its tagged progressions by fit to the key, genre and mood; `pick` seeds the choice
      let def: ProgressionDef, why: string;
      try { ({ def, why } = progressionFor(k, { genre, mood }, rng(pick >>> 0))); } catch { def = findProgressions({ key: k })[0]; why = `progression ${def.name}`; }
      const chords = realize(def, k).map((c) => ({ symbol: c.symbol, pcs: c.pcs, diatonic: c.diatonic }));
      // one bar per chord unless the progression asks for longer chords (a drone, a two-chord vamp)
      const out: Progression = { id: def.id, name: def.name, romans: def.romans, bars: def.bars ?? 1, chords, why };
      if (progCache.size > 400) progCache.clear();
      progCache.set(ck, out);
      return out;
    },
    plan(a) {
      const ck = JSON.stringify(a);
      const hit = planCache.get(ck); if (hit) return hit;
      const p = plan({
        key: `${NOTE_NAMES[mod(a.root, 12)]} ${scale(a.scale).pkg.replace(/-/g, ' ')}`, progression: a.progression.romans.join(' '),
        bars: a.bars, chordBars: a.progression.bars, sevenths: a.sevenths, bass: a.bass, density: a.density, seed: a.seed,
        padLow: 52, padHigh: 79, bassLow: 28, bassHigh: 50, melodyLow: a.melodyLow ?? 64, melodyHigh: a.melodyHigh ?? 84,
      });
      if (planCache.size > 600) planCache.clear();
      planCache.set(ck, p);
      return p;
    },
    chordScale: (pcs, root, id) => chordScale(pcs, scaleNotes(root, id)),
    place(pc, near) { const base = near - mod(near - pc, 12); return near - base > 6 ? base + 12 : base; },
    inKey: (midi, root, id) => scaleNotes(root, id).includes(mod(midi, 12)),
    name: (pc) => NOTE_NAMES[mod(pc, 12)],
  };
}

let cached: Theory | null = null;
/** The one way in. */
export function theory(): Theory { return (cached ??= makeTheory()); }
