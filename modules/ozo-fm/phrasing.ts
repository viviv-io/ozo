// ozo fm's phrasing: how long a lead tune's thoughts are (8 Dec 2026, the owner: "melodies can also be longer, I'd love
// to hear some stations explore some longer phrasing and more interesting melodies").
//
// Most genres keep the composer's own lead: a one-bar motif fitted to each bar's chord, two bars at a time (short).
// The genres below get arcs instead, planned once and played across several phrases:
//   long  an 8-bar period: a call (the motif, ending open), its answer (the motif moved up a step or turned upside
//         down), the call again, then the climax late in the arc and a stepwise fall home to a long held note.
//   epic  a 16-bar arc: the period, then the motif in augmentation (twice as slow), a sequence up, a run into the
//         climax at about four fifths of the way, and the resolution held over the last bar.
// Answers are played by a second voice (pipip's narrow pulse an octave down, or a softer, lower note on another engine),
// sub-phrases end in rests that breathe, strong beats sit on the bar's chord tones, steps are the rule and a leap of a
// fourth or more is followed by a step back. Metal adds twin leads (a diatonic third under) and sixteenth shred runs.
//
// Pure: the arc's own draws come from a seed made of the station's seed and the arc's place, never from the composer's
// random stream, so every other part of every phrase is note for note what it was, and stations stay synced.
import type { Blend } from './genres';

export type Phrasing = 'short' | 'long' | 'epic';

/** Genres that think in longer lines (the rest stay short and tight: house, techno, footwork, jungle, garage, chip
 *  pop, lo-fi, the busy corners). Slow, spacious and melodic corners, and the chip metal ones (long melodic leads). */
export const PHRASING: Readonly<Record<string, Phrasing>> = {
  // 16-bar arcs: drones, slow dub, liquid, and the metal's twin-lead epics.
  'ambient-drone': 'epic', 'ambient-bass': 'epic', 'vaporwave': 'epic', 'dub-techno': 'epic', 'liquid-dnb': 'epic', 'ambient-glitch': 'epic',
  'chip-metal': 'epic', 'acid-blast': 'epic', 'glass-clean': 'epic', 'hypno-theta': 'epic', 'hypno-drift': 'epic',
  // 8-bar periods.
  'trip-hop': 'long', 'synthwave-darksynth': 'long', 'wave': 'long', 'melodic-dubstep': 'long', 'deep-dubstep': 'long',
  'witch-house': 'long', 'dub-reggae': 'long', 'chip-deathcore': 'long',
  'swing-era': 'long', 'big-band': 'long',
  'chip-gabber': 'long', 'acid-chug': 'long', 'chip-swing': 'long', 'throat-break': 'long',
};

/** Genres whose lead is doubled a third under (twin guitars) and gets shred runs. */
export const TWIN: ReadonlySet<string> = new Set(['chip-metal', 'chip-deathcore', 'chip-gabber', 'acid-blast', 'acid-chug']);

/** The blend's phrasing: the weighted vote of its genres (epic counts as long too). */
export function phrasingOf(b: Pick<Blend, 'weights'>): Phrasing {
  let epic = 0, long = 0;
  for (const x of b.weights) { const p = PHRASING[x.genre.id]; if (p === 'epic') epic += x.w; if (p === 'epic' || p === 'long') long += x.w; }
  return epic >= 0.5 ? 'epic' : long >= 0.5 ? 'long' : 'short';
}
/** How much of the blend wants twin leads. */
export const twinOf = (b: Pick<Blend, 'weights'>): boolean => b.weights.reduce((a, x) => a + (TWIN.has(x.genre.id) ? x.w : 0), 0) >= 0.5;

/** Where arcs sit in the composer's 16-phrase cycle ([first phrase, phrases]); the phrases outside rest. */
export const ARC_WINDOWS: Readonly<Record<Exclude<Phrasing, 'short'>, readonly (readonly [number, number])[]>> = {
  long: [[3, 4], [8, 4], [12, 4]],
  epic: [[3, 4], [8, 8]],
};
/** The window holding cycle position `pos`, or null (a rest). */
export function windowAt(p: Exclude<Phrasing, 'short'>, pos: number): readonly [number, number] | null {
  return ARC_WINDOWS[p].find(([s, l]) => pos >= s && pos < s + l) ?? null;
}

/** One bar's motif hit: a row (0..15), a scale degree from the bar's chord root, and a length in rows. */
export interface MotifHit { row: number; deg: number; len: number }
/** A planned note: `row` from the arc's start, a scale degree (absolute: 0 is the tonic), its length in rows. */
export interface ArcNote {
  row: number; deg: number; len: number;
  /** lead: the tune; answer: the second voice; run: a shred run (lead voice). */
  voice: 'lead' | 'answer' | 'run';
  /** MIDI, after the arc is fitted to the range. */
  note: number;
  /** Twin leads: the harmony note under it (MIDI). */
  harm?: number;
}
export interface Arc { bars: number; notes: ArcNote[]; climax: number }

export interface ArcInput {
  /** Even, 2 to 16. */
  bars: number;
  /** Each bar's chord root as a scale degree. */
  chords: readonly number[];
  motif: readonly MotifHit[];
  kind: Exclude<Phrasing, 'short'>;
  /** MIDI of a scale degree (any integer), the register already in it. */
  pitch: (deg: number) => number;
  /** The range the arc must sit in (MIDI). */
  lo: number; hi: number;
  /** Twin leads and shred runs (the metal). */
  twin?: boolean;
  /** Harmony notes never go under this (MIDI). */
  harmLo?: number;
  rnd: () => number;
}

/** A 32-bit mix of numbers to a seed (the arc's own draws). */
export function arcSeed(...xs: number[]): number {
  let h = 0x2545f491;
  for (const v of xs) { h = Math.imul(h ^ (v | 0), 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16; }
  return h >>> 0;
}

const nearestOf = (cands: readonly number[], d: number) => cands.reduce((a, c) => (Math.abs(c - d) < Math.abs(a - d) ? c : a), cands[0]!);
const chordTones = (root: number, around: number) => { const out: number[] = []; for (let o = -14; o <= 14; o += 7) out.push(root + o, root + 2 + o, root + 4 + o); return out.filter((d) => Math.abs(d - around) <= 7); };

/**
 * Plan an arc. Degrees are planned first (contour, motif and its variations, climax, cadences), then strong beats are
 * pulled to the chord, leaps resolved, and the whole arc moved by octaves into the range so its shape survives.
 */
export function planArc(a: ArcInput): Arc {
  const r = a.rnd, pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const bars = Math.max(2, a.bars - (a.bars % 2));
  const notes: Omit<ArcNote, 'note'>[] = [];
  const chordAt = (bar: number) => a.chords[bar % a.chords.length]!;
  const motif = a.motif.length ? [...a.motif].sort((x, y) => x.row - y.row) : [{ row: 0, deg: 0, len: 8 }, { row: 8, deg: 2, len: 8 }];
  // The motif heard in its first bar (relative to that bar's root, so it reads as one shape however the chords move).
  const put = (bar: number, hits: readonly MotifHit[], shift: number, voice: ArcNote['voice'], scale = 1, until = 16) => {
    for (const h of hits) {
      const row = h.row * scale;
      if (row >= until) continue;
      notes.push({ row: bar * 16 + row, deg: chordAt(bar) + h.deg + shift, len: Math.max(1, Math.min(h.len * scale, until - row)), voice });
    }
  };
  const invert = (hits: readonly MotifHit[]): MotifHit[] => { const p = hits[0]?.deg ?? 0; return hits.map((h) => ({ ...h, deg: p - (h.deg - p) })); };
  // A cadence: the first half of the bar from the motif (stepping toward the goal), then the goal held, then a breath.
  const cadence = (bar: number, goal: number, voice: ArcNote['voice'], hold: number) => {
    const from = notes.length ? notes[notes.length - 1]!.deg : goal;
    const at = 16 - hold - 2; // two rows of rest at the end of the sub-phrase
    const steps = Math.max(0, Math.min(3, Math.floor(at / 2)));
    for (let i = 0; i < steps; i++) {
      const t = (i + 1) / (steps + 1);
      notes.push({ row: bar * 16 + i * 2 * Math.max(1, Math.floor(at / (steps * 2))), deg: Math.round(from + (goal - from) * t), len: 2, voice });
    }
    notes.push({ row: bar * 16 + at, deg: goal, len: hold, voice });
  };
  const home = (bar: number) => nearestOf(chordTones(chordAt(bar), 0), 0);
  const open = (bar: number) => { const c = chordAt(bar); return nearestOf([c + 2, c + 4, c - 3], 3); };
  const shredRun = (bar: number, from: number, to: number, startRow: number) => {
    const len = 16 - startRow, dir = Math.sign(to - from) || 1;
    for (let i = 0; i < len; i++) notes.push({ row: bar * 16 + startRow + i, deg: from + dir * Math.min(Math.abs(to - from), i), len: 1, voice: 'run' });
  };

  // ---- The period (8 bars, or less when the window is short). ----
  const seqStep = pick([1, 2, -1]);
  const answerInverted = r() < 0.4;
  const period = (bar0: number, n: number, end: 'climax' | 'open') => {
    const sub = (k: number) => bar0 + k * 2;
    if (n >= 2) { put(sub(0), motif, 0, 'lead'); cadence(sub(0) + 1, open(sub(0) + 1), 'lead', pick([6, 8])); }
    if (n >= 4) { put(sub(1), answerInverted ? invert(motif) : motif, answerInverted ? 0 : seqStep, 'answer'); cadence(sub(1) + 1, open(sub(1) + 1) + (seqStep > 0 ? 1 : 0), 'answer', 6); }
    if (n >= 6) { put(sub(2), motif, 0, 'lead', 1, 12); cadence(sub(2) + 1, open(sub(2) + 1) + 2, 'lead', 4); }
    if (n >= 8) {
      if (end === 'climax') climaxAndHome(sub(3));
      else { put(sub(3), answerInverted ? motif : invert(motif), seqStep, 'answer'); cadence(sub(3) + 1, open(sub(3) + 1), 'answer', 8); }
    }
  };
  // The climax at the start of `bar` (the highest note so far plus a step or two), then a stepwise fall home, held.
  const climaxAndHome = (bar: number, hold = 14) => {
    const top = Math.max(...notes.map((x) => x.deg), chordAt(bar) + 4) + pick([1, 2]);
    const peak = nearestOf(chordTones(chordAt(bar), top), top + 0.5);
    notes.push({ row: bar * 16, deg: Math.max(peak, top - 1), len: 6, voice: 'lead' });
    let d = Math.max(peak, top - 1);
    for (const row of [6, 8, 10, 12, 14]) { d -= 1; notes.push({ row: bar * 16 + row, deg: d, len: 2, voice: 'lead' }); }
    const fin = home(bar + 1);
    // Land on the tonic, reached by step from where the fall ended (an octave fold keeps it close).
    const land = nearestOf([fin, fin + 7, fin - 7], d - 1);
    notes.push({ row: (bar + 1) * 16, deg: land, len: hold, voice: 'lead' });
  };

  if (a.kind === 'long' || bars <= 8) {
    period(0, bars, 'climax');
    if (bars < 8 && bars >= 2) {
      // A short window: end it on the climax and home anyway, so even a fragment has a shape.
      const last = bars - 2;
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i]!.row >= last * 16) notes.splice(i, 1);
      climaxAndHome(last);
    }
  } else {
    // ---- epic: the period without its climax, then augmentation, sequence, run and the climax late. ----
    period(0, 8, 'open');
    const half = motif.filter((h) => h.row < 8);
    put(8, half, 0, 'lead', 2, 32); // the motif's first half at half speed over two bars
    if (bars >= 12) { put(10, motif, seqStep > 0 ? seqStep + 1 : 2, 'answer'); cadence(11, open(11) + 2, 'answer', 6); }
    if (bars >= 16) {
      // bar 12: a rise toward the climax (a shred run in metal, eighths otherwise); bar 13: the climax; 14-15: home.
      const goal = Math.max(...notes.map((x) => x.deg)) + 2;
      if (a.twin) { put(12, motif, 2, 'lead', 1, 8); shredRun(12, Math.min(notes[notes.length - 1]!.deg, goal - 8), goal - 1, 8); }
      else for (let i = 0, startDeg = notes[notes.length - 1]!.deg; i < 8; i++) notes.push({ row: 12 * 16 + i * 2, deg: startDeg + Math.round(((goal - 1 - startDeg) * (i + 1)) / 8), len: 2, voice: 'lead' });
      climaxAndHome(13, 30); // the last note tied over the bar line into the final bar
      // bar 15 sits under the held final note already; a small answer echoes the motif's head in the last bar's tail.
      notes.push({ row: 15 * 16 + 12, deg: home(15) - 7 + (motif[0]?.deg ?? 0), len: 3, voice: 'answer' });
    }
  }
  // Metal: a shred run into the climax of a long period too (bar 5's tail, a fast climb).
  if (a.twin && a.kind === 'long' && bars >= 8) {
    const tailFrom = 5 * 16 + 8;
    for (let i = notes.length - 1; i >= 0; i--) if (notes[i]!.row >= tailFrom && notes[i]!.row < 6 * 16) notes.splice(i, 1);
    const before = notes.filter((x) => x.row < tailFrom).at(-1)?.deg ?? 0;
    const climaxDeg = notes.find((x) => x.row === 6 * 16)?.deg ?? before + 4;
    shredRun(5, Math.min(before, climaxDeg - 7), climaxDeg - 1, 8);
  }

  // ---- Clean-up: order, no overlaps, strong beats on the chord, leaps resolved. ----
  notes.sort((x, y) => x.row - y.row || (x.voice === 'run' ? 1 : 0) - (y.voice === 'run' ? 1 : 0));
  const out: Omit<ArcNote, 'note'>[] = [];
  for (const nt of notes) {
    if (nt.row >= bars * 16) continue;
    const prev = out[out.length - 1];
    if (prev && prev.row === nt.row) continue;
    if (prev && prev.row + prev.len > nt.row) prev.len = nt.row - prev.row;
    out.push({ ...nt, len: Math.min(nt.len, bars * 16 - nt.row) });
  }
  const climaxRow = out.reduce((best, x) => (x.deg > best.deg || (x.deg === best.deg && x.row > best.row) ? x : best), out[0]!).row;
  for (let i = 0; i < out.length; i++) {
    const x = out[i]!, bar = Math.floor(x.row / 16), s = x.row % 16;
    if (x.voice !== 'run' && s % 8 === 0 && x.row !== climaxRow) x.deg = nearestOf(chordTones(chordAt(bar), x.deg), x.deg);
  }
  for (let i = 1; i + 1 < out.length; i++) {
    const a0 = out[i - 1]!, b0 = out[i]!, c0 = out[i + 1]!;
    if (c0.voice === 'run' || c0.row % 8 === 0 || c0.row === climaxRow) continue;
    const leap = b0.deg - a0.deg;
    if (Math.abs(leap) >= 3 && Math.sign(c0.deg - b0.deg) !== -Math.sign(leap)) c0.deg = b0.deg - Math.sign(leap);
  }
  // Too wide a leap (more than a sixth, outside a run and the climax) folds by an octave toward the last note.
  for (let i = 1; i < out.length; i++) {
    const p = out[i - 1]!, x = out[i]!;
    if (x.row === climaxRow) continue;
    while (x.deg - p.deg > 5) x.deg -= 7;
    while (p.deg - x.deg > 5) x.deg += 7;
  }

  // ---- Into the range, as one shape. ----
  let midi = out.map((x) => a.pitch(x.deg));
  let shift = 0;
  while (Math.max(...midi) + shift > a.hi) shift -= 12;
  while (Math.min(...midi) + shift + 12 <= a.lo + 4 && Math.max(...midi) + shift + 12 <= a.hi) shift += 12;
  midi = midi.map((m) => { let v = m + shift; while (v < a.lo) v += 12; while (v > a.hi) v -= 12; return v; });
  const harmLo = a.harmLo ?? a.lo - 12;
  const notesOut: ArcNote[] = out.map((x, i) => {
    const note = midi[i]!;
    if (!a.twin) return { ...x, note };
    // A diatonic third under: the degree two below, at the octave of the note.
    let h = a.pitch(x.deg - 2) + shift;
    while (h >= note) h -= 12;
    while (h < note - 12) h += 12;
    while (h < harmLo) h += 12;
    return { ...x, note, ...(h < note ? { harm: h } : {}) };
  });
  return { bars, notes: notesOut, climax: climaxRow };
}

/** The slice of an arc a phrase plays: notes starting in rows [from, from + 32), rows made relative. */
export function sliceArc(arc: Arc, from: number, rows = 32): ArcNote[] {
  return arc.notes.filter((x) => x.row >= from && x.row < from + rows).map((x) => ({ ...x, row: x.row - from }));
}
/** Rows where a note ends inside the slice and nothing starts (where pipip needs a key off). */
export function offsIn(arc: Arc, from: number, rows = 32): number[] {
  const starts = new Set(arc.notes.map((x) => x.row));
  const out: number[] = [];
  for (const x of arc.notes) { const e = x.row + x.len; if (e >= from && e < from + rows && !starts.has(e)) out.push(e - from); }
  return [...new Set(out)];
}
