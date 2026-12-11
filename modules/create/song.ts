// Create's song model and its pattern maker. Pure: no audio, no DOM, so it runs in tests and in an offline render.
// A song is a spark (mood, key, scale, tempo), five parts with plain controls, and a list of sections.
// Every note comes from theory(), the shared theory package: a progression tagged for the mood, and per section a plan
// whose voice-led chords, bassline and melody agree. Each section starts on the progression's first chord.

import { barsFor, rollArrangement } from './arrange';
import { theory, type BassStyle, type Note } from './theory';

export type PartId = 'beat' | 'bass' | 'chords' | 'melody' | 'texture';
export type Drum = 'kick' | 'snare' | 'hat' | 'perc';
export type SectionKind = 'intro' | 'build' | 'drop' | 'break' | 'outro';
export type Feel = 'halftime' | 'four' | 'break' | 'lazy';

export const PART_IDS: PartId[] = ['beat', 'bass', 'chords', 'melody', 'texture'];
export const DRUMS: Drum[] = ['kick', 'snare', 'hat', 'perc'];

export const PARTS: Record<PartId, { label: string; line: string }> = {
  beat: { label: 'Beat', line: 'The drums: kick, snare, hats and little hits.' },
  bass: { label: 'Bass', line: 'The low end. It follows the chords, so it always fits.' },
  chords: { label: 'Chords', line: 'The harmony underneath everything. Try another to hear a new chord path.' },
  melody: { label: 'Melody', line: 'The tune on top. Its notes always fit the chord underneath.' },
  texture: { label: 'Texture', line: 'The air around it: a hiss bed, a drone and small sparkles.' },
};

/** Section kinds, coloured as the Structure track legend colours them. energy 0-1 shapes how busy each part plays. */
export const SECTION_KINDS: Record<SectionKind, { label: string; energy: number; colour: string; parts: PartId[]; line: string }> = {
  intro: { label: 'Intro', energy: 0.3, colour: '#7cc7ef', parts: ['beat', 'chords', 'texture'], line: 'A gentle start: hats, chords and air.' },
  build: { label: 'Build', energy: 0.6, colour: '#f2d14b', parts: ['beat', 'bass', 'chords', 'melody', 'texture'], line: 'Rising: everything comes in, ending on a drum roll.' },
  drop: { label: 'Drop', energy: 1, colour: '#ef5a5a', parts: ['beat', 'bass', 'chords', 'melody', 'texture'], line: 'The full weight: every part at its busiest.' },
  break: { label: 'Break', energy: 0.4, colour: '#f2a2c4', parts: ['chords', 'melody', 'texture'], line: 'A breather: no drums, the tune and the chords.' },
  outro: { label: 'Outro', energy: 0.25, colour: '#9a9a9a', parts: ['beat', 'chords', 'texture'], line: 'Winding down to the end.' },
};

/** genre and tag are the words the theory package's progressions are tagged with. */
export interface Mood { id: string; label: string; scale: string; tempo: number; feel: Feel; genre: string; tag: string; words: string[] }
export const MOODS: Mood[] = [
  { id: 'dark', label: 'Dark', scale: 'harmonic', tempo: 140, feel: 'halftime', genre: 'halftime', tag: 'dark', words: ['dark', 'evil', 'night', 'grim', 'halftime', 'dubstep', 'bass', 'heavy', 'menace'] },
  { id: 'rolling', label: 'Rolling', scale: 'minor', tempo: 172, feel: 'break', genre: 'dnb', tag: 'rolling', words: ['rolling', 'jungle', 'dnb', 'drum and bass', 'fast', 'breaks', 'liquid'] },
  { id: 'tense', label: 'Tense', scale: 'phrygian', tempo: 146, feel: 'halftime', genre: 'psybass', tag: 'tense', words: ['tense', 'psy', 'psybass', 'scary', 'creepy', 'eerie', 'weird'] },
  { id: 'glitchy', label: 'Glitchy', scale: 'melodic', tempo: 150, feel: 'halftime', genre: 'dubstep', tag: 'hypnotic', words: ['glitchy', 'glitch', 'zappy', 'laser', 'static', 'broken', 'crunchy'] },
  { id: 'bouncy', label: 'Bouncy', scale: 'dorian', tempo: 124, feel: 'four', genre: 'house', tag: 'groovy', words: ['bouncy', 'house', 'techno', 'dance', 'club', 'groovy', 'funky'] },
  { id: 'dreamy', label: 'Dreamy', scale: 'lydian', tempo: 118, feel: 'four', genre: 'ambient', tag: 'dreamy', words: ['dreamy', 'ambient', 'floating', 'space', 'cosmic', 'soft', 'calm'] },
  { id: 'chill', label: 'Chill', scale: 'dorian', tempo: 84, feel: 'lazy', genre: 'lofi', tag: 'mellow', words: ['chill', 'lofi', 'lo-fi', 'rainy', 'rain', 'sleepy', 'cozy', 'study', 'mellow'] },
  { id: 'hopeful', label: 'Hopeful', scale: 'major', tempo: 112, feel: 'four', genre: 'pop', tag: 'uplifting', words: ['hopeful', 'happy', 'bright', 'sunny', 'pop', 'uplifting', 'warm'] },
];

/** A sound picked for a part: a library sample, or audio frozen on this page. */
export interface SoundRef {
  id: string; path: string; name: string; kind: string; source: string;
  /** Audio printed on this page: played back in place of the part, bar by bar, as printed. */
  frozen?: boolean; tempo?: number; bars?: number; root?: number;
}

export interface PartState { busy: number; bright: number; near: number; level: number; seed: number; locked: boolean; muted: boolean; sound: SoundRef | null }
/** variant: which repeat of its kind this is (0 the first); a second drop plays a new tune over the same chords. */
export interface Section { id: string; kind: SectionKind; bars: number; parts: Record<PartId, boolean>; variant?: number }
export interface Song {
  mood: string; word: string; root: number; scale: string; tempo: number; feel: Feel;
  parts: Record<PartId, PartState>;
  drums: Partial<Record<Drum, SoundRef>>;
  sections: Section[];
}

export interface NoteEv { step: number; len: number; midi: number; vel: number }
export interface HitEv { step: number; drum: Drum; vel: number }
export type PartEvents = { kind: 'hits'; hits: HitEv[] } | { kind: 'notes'; notes: NoteEv[] };

// ---- randomness: small, seeded, repeatable ----
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const hash = (...xs: (number | string)[]) => {
  let h = 2166136261;
  for (const ch of xs.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
let idn = 0;
export const newId = () => `s${Date.now().toString(36)}${(idn++).toString(36)}`;

// ---- making and changing songs (every function returns a new song) ----
export function moodFromWord(word: string, fallbackSeed = 0): Mood {
  const w = word.trim().toLowerCase();
  if (!w) return MOODS[0];
  const hit = MOODS.find((m) => m.id === w || m.label.toLowerCase() === w || m.words.some((x) => w.includes(x) || x === w));
  return hit ?? MOODS[hash(w, fallbackSeed) % MOODS.length];
}

const part = (seed: number, extra: Partial<PartState> = {}): PartState => ({ busy: 0.5, bright: 0.5, near: 0.6, level: 0.75, seed, locked: false, muted: false, sound: null, ...extra });
export const section = (kind: SectionKind, bars = kind === 'drop' || kind === 'break' ? 8 : 4, variant = 0): Section =>
  ({ id: newId(), kind, bars, variant, parts: Object.fromEntries(PART_IDS.map((p) => [p, SECTION_KINDS[kind].parts.includes(p)])) as Record<PartId, boolean> });

export function newSong(seed = 1, moodId = 'dark', root = 11): Song {
  const m = MOODS.find((x) => x.id === moodId) ?? MOODS[0];
  const r = rng(seed);
  const s = () => Math.floor(r() * 1e9);
  return {
    mood: m.id, word: m.label.toLowerCase(), root, scale: m.scale, tempo: m.tempo, feel: m.feel,
    parts: { beat: part(s()), bass: part(s(), { bright: 0.35 }), chords: part(s(), { busy: 0.3, near: 0.4, level: 0.6 }), melody: part(s(), { busy: 0.45, level: 0.6 }), texture: part(s(), { busy: 0.3, near: 0.2, level: 0.5 }) },
    drums: {},
    sections: [section('intro'), section('build'), section('drop'), section('break'), section('drop'), section('outro')],
  };
}

export function applyMood(song: Song, mood: Mood, word = mood.label.toLowerCase()): Song {
  return { ...song, mood: mood.id, word, scale: mood.scale, tempo: mood.tempo, feel: mood.feel };
}

/** New ideas for every unlocked part; a new mood, key and tempo too unless `keepSpark`. Locked parts keep their pattern. */
export function sparkMe(song: Song, seed: number, keepSpark = false): Song {
  const r = rng(seed);
  let next = song;
  if (!keepSpark) {
    const m = MOODS[Math.floor(r() * MOODS.length)];
    next = { ...applyMood(song, m), root: Math.floor(r() * 12), tempo: m.tempo + Math.round((r() - 0.5) * 8) };
  }
  const parts = { ...next.parts };
  for (const p of PART_IDS) if (!parts[p].locked) parts[p] = { ...parts[p], seed: Math.floor(r() * 1e9) };
  return { ...next, parts };
}

/** A new arrangement of about `seconds` at the song's tempo (rolled from `seed`): intro, builds, drops, breaks,
 *  outro. Parts and their controls stay; only the sections change. */
export function arrangeFor(song: Song, seconds: number, seed: number): Song {
  return { ...song, sections: rollArrangement(seed, barsFor(seconds, song.tempo)).map((b) => section(b.kind, b.bars, b.variant)) };
}

/** Spark me with a length: a new spark (as sparkMe) and an arrangement of about `seconds` to go with it. */
export function sparkSong(song: Song, seed: number, keepSpark: boolean, seconds: number): Song {
  const next = sparkMe(song, seed, keepSpark);
  return arrangeFor(next, seconds, hash(seed, 'arrange'));
}

export function tryAnother(song: Song, p: PartId, seed: number): Song {
  if (song.parts[p].locked) return song;
  return { ...song, parts: { ...song.parts, [p]: { ...song.parts[p], seed } } };
}
export function setPart(song: Song, p: PartId, patch: Partial<PartState>): Song {
  return { ...song, parts: { ...song.parts, [p]: { ...song.parts[p], ...patch } } };
}
export function moveSection(song: Song, from: number, to: number): Song {
  if (from === to || from < 0 || to < 0 || from >= song.sections.length || to >= song.sections.length) return song;
  const s = [...song.sections]; const [x] = s.splice(from, 1); s.splice(to, 0, x);
  return { ...song, sections: s };
}
export function patchSection(song: Song, i: number, patch: Partial<Section>): Song {
  return { ...song, sections: song.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)) };
}

// ---- time ----
export const STEPS_PER_BAR = 16;
export function layout(song: Song) {
  let bar = 0;
  const out = song.sections.map((s) => { const o = { section: s, startBar: bar }; bar += s.bars; return o; });
  return { sections: out, bars: bar, steps: bar * STEPS_PER_BAR };
}
export const secondsPerStep = (tempo: number) => 60 / tempo / 4;

/** The song's progression: one of the theory package's tagged progressions for the mood (or the word you typed). */
export function progressionOf(song: Song) {
  const m = MOODS.find((x) => x.id === song.mood) ?? MOODS[0];
  return theory().progression(song.root, song.scale, genreOf(song.word, m.genre), m.tag, song.parts.chords.seed);
}
const KNOWN_GENRES = ['halftime', 'dubstep', 'dnb', 'jungle', 'liquid', 'psybass', 'psytrance', 'house', 'techno', 'trance', 'lofi', 'ambient', 'cinematic', 'trap', 'pop', 'rock', 'garage', 'funk', 'jazz', 'hip hop', 'breakbeat'];
/** A typed word that is a genre the package knows wins over the mood's own genre. */
const genreOf = (word: string, fallback: string) => KNOWN_GENRES.find((g) => word.toLowerCase().includes(g)) ?? fallback;
const sevenths = (song: Song) => (song.parts.chords.seed >> 3) % 3 === 0;

/** The chord under a bar of a section (bars counted from the section's start). */
export function chordAt(song: Song, localBar: number) {
  const prog = progressionOf(song), c = prog.chords[Math.floor(localBar / prog.bars) % prog.chords.length];
  return { symbol: c.symbol, pcs: c.pcs, rootPc: c.pcs[0] };
}

/** How busy a part plays in a section: its own control, lifted or held back by the section's energy. */
export const density = (busy: number, energy: number) => clamp01(busy * (0.45 + 0.55 * energy) + (energy - 0.5) * 0.25);

/** Busier bass styles play more notes: a long root, then the groove's own style, then rolling or acid lines. */
export function bassStyle(d: number, feel: Feel): BassStyle {
  if (d < 0.2) return 'hold';
  if (d < 0.45) return feel === 'lazy' ? 'walk' : 'halftime';
  if (d < 0.7) return feel === 'four' ? 'octave' : feel === 'break' ? 'roll' : feel === 'lazy' ? 'octave' : 'pulse';
  return feel === 'break' ? 'roll' : 'acid';
}

const toSteps = (n: Note, velScale = 1): NoteEv => ({ step: Math.round(n[0] * 4), len: Math.max(1, Math.round(n[1] * 4)), midi: n[2], vel: Math.min(1, (n[3] / 127) * velScale) });

// ---- the pattern maker ----
export function events(song: Song, p: PartId, sectionIndex: number): PartEvents {
  const sec = song.sections[sectionIndex];
  const kind = SECTION_KINDS[sec.kind];
  const ps = song.parts[p];
  const d = density(ps.busy, kind.energy);
  const steps = sec.bars * STEPS_PER_BAR;
  if (p === 'beat') return { kind: 'hits', hits: beat(song, sec.variant ? hash(ps.seed, 'v', sec.variant) : ps.seed, sec.kind, d, kind.energy, steps) };
  const th = theory(), prog = progressionOf(song);
  // sections of the same kind sound alike (a song repeats itself); each part has its own seed
  const ask = (seed: number) => ({ root: song.root, scale: song.scale, progression: prog, bars: sec.bars, sevenths: sevenths(song), seed: hash(seed, sec.kind, sec.bars) });
  // a repeat of a kind (the second drop) keeps its chords and bass, with a new tune on top
  const v = sec.variant ?? 0;
  const notes: NoteEv[] = [];
  if (p === 'bass') {
    const per = prog.bars * STEPS_PER_BAR;
    for (const n of th.plan({ ...ask(ps.seed), bass: bassStyle(d, song.feel) }).parts.bass) {
      const e = toSteps(n);
      // a chord change always lands on its root (the package's acid style can start a chord on its fifth or octave)
      if (e.step % per === 0) { const root = chordAt(song, e.step / STEPS_PER_BAR).rootPc; if (((e.midi % 12) + 12) % 12 !== root) e.midi = th.place(root, e.midi); }
      notes.push(e);
    }
  }
  if (p === 'melody') {
    for (const n of th.plan({ ...ask(v ? hash(ps.seed, 'v', v) : ps.seed), density: d }).parts.melody) notes.push(toSteps(n, 0.95));
  }
  if (p === 'chords') {
    // the plan's voice-led pad, played with a rhythm that gets busier: held, then pushes, then stabs
    const pad = th.plan(ask(song.parts.chords.seed)).parts.chords;
    for (let b = 0; b < sec.bars; b++) {
      const voicing = pad.filter((n) => n[0] <= b * 4 && n[0] + n[1] > b * 4).map((n) => n[2]);
      const r = rng(hash(ps.seed, 'chords', b % 4));
      const hits = d < 0.35 ? [[0, 16]] : d < 0.65 ? (r() < 0.5 ? [[0, 8], [8, 8]] : [[0, 6], [6, 6], [12, 4]]) : [[0, 3], [3, 3], [6, 2], [8, 3], [11, 3], [14, 2]].filter((_, i) => i === 0 || r() < 0.4 + d * 0.5);
      for (const [s, len] of hits) for (const m of voicing) notes.push({ step: b * 16 + s, len, midi: m, vel: s === 0 ? 0.8 : 0.6 });
    }
  }
  if (p === 'texture') {
    for (let b = 0; b < sec.bars; b += 2) {
      const ch = chordAt(song, b), len = Math.min(32, (sec.bars - b) * 16);
      const lo = th.place(ch.rootPc, 50);
      notes.push({ step: b * 16, len, midi: -1, vel: 0.5 }); // -1: the hiss bed
      notes.push({ step: b * 16, len, midi: lo, vel: 0.45 });
      notes.push({ step: b * 16, len, midi: th.place(ch.pcs[2] ?? ch.pcs[1], lo + 7), vel: 0.35 });
    }
    const r = rng(hash(ps.seed, 'sparkle', sec.kind));
    for (let s = 0; s < steps; s++) if (r() < d * d * 0.22) {
      const pool = th.chordScale(chordAt(song, Math.floor(s / 16)).pcs, song.root, song.scale); // sparkles fit the chord under them
      notes.push({ step: s, len: 1, midi: th.place(pool[Math.floor(r() * pool.length)], 88), vel: 0.25 + r() * 0.3 });
    }
  }
  return { kind: 'notes', notes };
}

function beat(song: Song, seed: number, kind: SectionKind, d: number, energy: number, steps: number): HitEv[] {
  const out: HitEv[] = [];
  const feel = song.feel;
  const full = energy >= 0.45;
  for (let s = 0; s < steps; s++) {
    const inBar = s % 16, bar = Math.floor(s / 16);
    const r = rng(hash(seed, 'beat', bar % 2, inBar, feel)); // two-bar patterns that repeat
    const fill = bar % 4 === 3 && inBar >= 12;
    if (full) {
      // the backbone of each feel
      const kick = feel === 'four' ? inBar % 4 === 0 : feel === 'break' ? inBar === 0 || inBar === 10 : feel === 'lazy' ? inBar === 0 || inBar === 7 : inBar === 0;
      const snare = feel === 'four' || feel === 'break' || feel === 'lazy' ? inBar === 4 || inBar === 12 : inBar === 8;
      if (kick || (r() < d * 0.22 && inBar % 2 === 0 && !snare)) out.push({ step: s, drum: 'kick', vel: kick ? 1 : 0.7 });
      if (snare) out.push({ step: s, drum: 'snare', vel: 0.95 });
      else if (r() < d * 0.12 && inBar % 2 === 1) out.push({ step: s, drum: 'snare', vel: 0.3 }); // ghost notes
      if (fill && r() < d * 0.8) out.push({ step: s, drum: 'snare', vel: 0.4 + (inBar - 12) * 0.12 });
    }
    // hats: 8ths when sparse, 16ths when busy, a lazy swing in lazy feel
    const hatGrid = d > 0.6 ? 1 : 2;
    if (inBar % hatGrid === 0 && r() < 0.35 + d * 0.65) out.push({ step: s, drum: 'hat', vel: inBar % 4 === 2 ? 0.8 : 0.45 + r() * 0.2 });
    if (r() < d * 0.1) out.push({ step: s, drum: 'perc', vel: 0.4 + r() * 0.4 });
  }
  if (kind === 'build') {
    // the roll into the drop: the last bar fills with rising snares
    for (let s = steps - 16; s < steps; s += s >= steps - 8 ? 1 : 2) out.push({ step: s, drum: 'snare', vel: 0.35 + ((s - (steps - 16)) / 16) * 0.6 });
  }
  return out;
}
