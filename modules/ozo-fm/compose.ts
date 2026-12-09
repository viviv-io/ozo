// ozo fm's composer: endless generative music written two bars at a time, as plain data. Pure (no audio, no DOM), so
// the tests run it for hours of music in a second.
//
// It writes from a blend of genres (genres.ts: the puck on the genre matrix). pipip (the chip engine) is the
// signature on top: lead tunes and fast chord arps on its pulses, and in chip genres the triangle bass and noise
// drums. wubuw (the analog-style mono synth) plays the bass: 303-style acid steps, rolling lines or long notes,
// through the filter meld. tumut (the drum machine) plays the drums in every other genre, humuh, wawaw or tabat hold
// the pads, sasas lays a texture bed. Tempo, swing, density, key and mode, register and timbre all move with the
// blend; a blend draws its choices from its genres phrase by phrase, so genres cross-fade rather than switch.
// Registers are kept low on purpose: pipip's lead sits around C4 to C5, its arps C3 to C5 (nothing near 2 kHz).
import type { Instrument, Song } from '../synths/chip/format';
import { noteName } from '../synths/chip/format';
import { blendAt, draw, lead, type Blend, type DrumKind, type PadEngine } from './genres';
import type { Colour } from './colour';
import { isChipGenre, pickLead } from './leadPick';
import { arcSeed, offsIn, phrasingOf, planArc, sliceArc, twinOf, windowAt, type Arc } from './phrasing';

export const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  melodic: [0, 2, 3, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  /** The darkest (chip deathcore): a minor second and a diminished fifth over the root. */
  locrian: [0, 1, 3, 5, 6, 8, 10],
} as const;
export type ModeId = keyof typeof MODES;
export const MODE_NAME: Record<ModeId, string> = { minor: 'minor', dorian: 'Dorian', phrygian: 'Phrygian', harmonic: 'harmonic minor', melodic: 'melodic minor', lydian: 'Lydian', mixolydian: 'Mixolydian', major: 'major', locrian: 'Locrian' };
/** The owner's favourite colours (6 Dec 2026): dark blends lean to the first two, bright ones to the last two. */
const FAVOURITE_DARK: ModeId[] = ['harmonic', 'phrygian'], FAVOURITE_BRIGHT: ModeId[] = ['lydian', 'melodic'];
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJORISH = new Set<string>(['major', 'lydian', 'mixolydian']);

/** A genre meld's hand-over (genreMeld.ts): B's mode sharing the most notes with the scale now. */
export function meldMode(now: ModeId, modes: readonly string[]): ModeId {
  const has = new Set<number>(MODES[now]);
  let best: ModeId | null = null, most = -1;
  for (const m of modes) {
    if (!(m in MODES)) continue;
    const n = MODES[m as ModeId].filter((p) => has.has(p)).length;
    if (n > most) { most = n; best = m as ModeId; }
  }
  return best ?? now;
}

/** The tonic after a meld's hand-over: kept, up a fifth, or to the relative major or minor. */
export function meldTonic(tonic: number, key: 'keep' | 'fifth' | 'relative', from: ModeId, to: ModeId): number {
  if (key === 'fifth') return (tonic + 7) % 12;
  if (key === 'relative') {
    const a = MAJORISH.has(from), b = MAJORISH.has(to);
    if (!a && b) return (tonic + 3) % 12;
    if (a && !b) return (tonic + 9) % 12;
  }
  return tonic;
}

/** Progressions as scale degrees (0-based), one chord a bar. */
const PROGRESSIONS: readonly (readonly number[])[] = [
  [0, 5, 2, 6], [0, 3, 4, 3], [0, 6, 5, 6], [0, 0, 3, 4], [0, 5, 3, 4], [0, 2, 5, 4], [0, 3, 0, 6], [0, 4, 5, 3], [0, 0, 0, 0], [0, 1, 0, 1],
];

/** Rows a phrase lasts: two bars of sixteenths (the chip plays at speed 6, so a row is a sixteenth at `tempo` BPM). */
export const ROWS = 32;
export const STEPS_PER_BAR = 16;
/** pipip's highest note: E5 (659 Hz). The lead and arps never go above it. */
export const CHIP_TOP = 76;

/** pipip's instruments, 1-based in the patterns. Gentle widths (25% and 50%); no samples. */
export const INSTRUMENTS: readonly Instrument[] = [
  { name: 'Lead', wave: 'pulse', duty: 0.5, env: { attack: 0.004, decay: 0.28, sustain: 0.55, release: 0.12 } },
  { name: 'Lead narrow', wave: 'pulse', duty: 0.25, env: { attack: 0.004, decay: 0.3, sustain: 0.5, release: 0.14 }, volume: 0.85 },
  { name: 'Arp', wave: 'pulse', duty: 0.25, env: { attack: 0.002, decay: 0.16, sustain: 0.3, release: 0.06 }, volume: 0.7 },
  { name: 'Bass', wave: 'triangle', env: { attack: 0.002, decay: 0.12, sustain: 0.85, release: 0.04 } },
  { name: 'Kick', wave: 'triangle', sweep: -2.4, sweepTicks: 6, env: { attack: 0.001, decay: 0.11, sustain: 0, release: 0.02 } },
  { name: 'Hat', wave: 'noise', noise: 'long', env: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.02 }, volume: 0.5 },
  { name: 'Snare', wave: 'noise', env: { attack: 0.001, decay: 0.15, sustain: 0, release: 0.05 }, volume: 0.75 },
  { name: 'Noise kick', wave: 'noise', sweep: -3, sweepTicks: 4, env: { attack: 0.001, decay: 0.06, sustain: 0, release: 0.03 } },
  // The chip metal's (8 Dec 2026): a palm-muted power-chord stab on the thin pulse, and the noise channel's pig squeal.
  { name: 'Chug', wave: 'pulse', duty: 0.125, env: { attack: 0.001, decay: 0.07, sustain: 0.25, release: 0.03 }, volume: 0.7 },
  { name: 'Squeal', wave: 'noise', noise: 'short', env: { attack: 0.002, decay: 0.2, sustain: 0.4, release: 0.08 }, volume: 0.4 },
];
const I = { lead: 1, leadNarrow: 2, arp: 3, bass: 4, kick: 5, hat: 6, snare: 7, noiseKick: 8, chug: 9, squeal: 10 } as const;

/** One wubuw step. `note` is MIDI (null: rest); `len` is the gate in rows; `slide` ties into the next note. */
export interface AcidStep { note: number | null; accent: boolean; slide: boolean; len: number }
/** One tumut hit: a voice (tumut's own ids) and a velocity. */
export interface DrumHit { v: 'kick' | 'snare' | 'clap' | 'rim' | 'chh' | 'ohh' | 'tomL' | 'tomM' | 'tomH' | 'cow' | 'crash' | 'ride' | 'tex'; vel: number }
/** The filter's place this phrase, 0..1 each, glided by the engine step by step. */
export interface Sweep { cutoff: number; res: number; env: number }

export type Section = 'intro' | 'groove' | 'full' | 'break' | 'build' | 'atmos';
/** A 32-bar cycle in two-bar phrases. */
const CYCLE: readonly Section[] = ['intro', 'groove', 'groove', 'full', 'full', 'full', 'break', 'build', 'groove', 'full', 'full', 'full', 'full', 'break', 'build', 'full'];

export interface Phrase {
  index: number;
  /** Written by a genre meld (genreMeld.ts): from, to, and how far along (0..1). */
  meld?: { from: string; to: string; s: number };
  /** pipip's pattern: ROWS rows of four cells. */
  rows: string[];
  /** wubuw's line, a step per row (empty: no wubuw this phrase). */
  acid: AcidStep[];
  /** How squelchy wubuw is (0 round bass .. 1 full acid): scales resonance and envelope. */
  acidness: number;
  /** tumut's hits, a list per row (empty: no tumut), and its kit. */
  drums: DrumHit[][];
  kit: string;
  /** A pad chord per bar (MIDI notes; empty: no pad), the engine playing it. */
  pad: number[][];
  padEngine: PadEngine;
  /** sasas's bed this phrase (null: none). */
  texture: string | null;
  /** Ticks per row, cycling (swing), or null for straight. */
  groove: number[] | null;
  sweepFrom: Sweep;
  sweepTo: Sweep;
  tempo: number;
  key: string;
  section: Section;
  chords: string[];
  /** The genre that weighed most, and every genre in the blend with its weight. */
  genre: string;
  blend: { id: string; label: string; w: number }[];
  /** The colour pass's breaks, atmosphere and warp (colour.ts); absent on phrases written without it. */
  fx?: Colour;
  /** The lead and arps on another engine than pipip (leadPick.ts); absent when pipip plays them (chip genres). */
  lead?: LeadPart;
  /** vovov's part this phrase (vovov.ts; null or absent: none). */
  vox?: import('./vovov').VoxPart | null;
}

/** One note of the lead or arps for an engine other than pipip: `row` and `len` in rows (sixteenths), `vel` 0..1. */
export interface LeadNote { row: number; note: number; len: number; vel: number; arp: boolean }
export interface LeadPart { voice: string; notes: LeadNote[] }

/** mulberry32: small, fast, seeded. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase().padStart(2, '0');
const cell = (note: number | 'off' | null, inst?: number, vol?: number, ...fx: string[]) =>
  `${note === null ? '---' : note === 'off' ? '===' : noteName(note)} ${inst ? inst.toString(16).toUpperCase() : '.'} ${vol === undefined ? '..' : hex2(Math.min(64, vol))} ${fx.length ? fx.slice(0, 2).join(' ') : '...'}`;
const EMPTY = cell(null);
function withFx(c: string, fx: string): string {
  const parts = c.split(' ');
  if (parts[3] === '...') parts[3] = fx; else parts[4] = fx;
  return parts.slice(0, 5).join(' ');
}

/** A one-bar motif: rhythm and contour in scale steps, reused and bent so the tune is memorable, not random. */
interface Motif { hits: { row: number; deg: number; len: number }[] }

/** The composer. `next()` writes the next two-bar phrase from the blend in force when it is asked. */
export class Composer {
  /** A host's density lean (the station's genre blend): times the blend's own density, 1 = the genre's own. */
  densityBias = 1;
  private r: () => number;
  private n = 0;
  private blend: Blend;
  private tonic: number;
  private mode: ModeId;
  private prog: readonly number[];
  private motif: Motif;
  private motifB: Motif;
  private acidSeq: AcidStep[] = [];
  private acidAge = 0;
  private tempo: number;
  private sweepPhase: number;
  private arpShape = 0;
  private leadGenre = '';
  private register = 0;
  /** The long-phrasing lead's arc now (phrasing.ts): planned at its window's start, played a slice a phrase. */
  private arc: { sig: string; from: number; arc: Arc | null } | null = null;

  constructor(readonly seed: number, at: { x: number; y: number } = { x: 0.52, y: 0.7 }) {
    this.r = rng(seed);
    this.blend = blendAt(at);
    // B is the home key more often than not (B harmonic minor is the owner's top pick).
    this.tonic = this.chance(0.4) ? 11 : Math.floor(this.r() * 12);
    this.mode = this.pickMode();
    this.prog = this.pick(PROGRESSIONS);
    this.motif = this.newMotif();
    this.motifB = this.newMotif();
    this.tempo = Math.round(this.blend.tempo);
    this.sweepPhase = this.r() * Math.PI * 2;
    this.leadGenre = lead(this.blend).id;
  }

  private pick<T>(xs: readonly T[]): T { return xs[Math.floor(this.r() * xs.length)]!; }
  private chance(p: number): boolean { return this.r() < p; }

  /** Move to a new blend (the puck moved): heard from the next phrase written. */
  setBlend(b: Blend): void { this.blend = b; }
  get blendNow(): Blend { return this.blend; }
  /** The tempo of the phrase written last. */
  get tempoNow(): number { return this.tempo; }

  private pickMode(): ModeId {
    const b = this.blend;
    if (this.chance(0.35)) return this.pick(b.bright < 0.5 ? FAVOURITE_DARK : FAVOURITE_BRIGHT);
    const m = draw(b, 'modes', this.r());
    return (this.pick(m) as ModeId) in MODES ? (this.pick(m) as ModeId) : 'minor';
  }

  get keyName(): string { return `${NOTE[this.tonic]} ${MODE_NAME[this.mode]}`; }

  /** Pitch of scale degree `deg` (any integer) above MIDI `base` + the tonic. */
  private pitch(deg: number, base: number): number {
    const sc = MODES[this.mode];
    const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7;
    return base + this.tonic + o * 12 + sc[d]!;
  }

  private newMotif(): Motif {
    const grids = [[0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 6, 8, 10, 12, 14], [0, 2, 3, 6, 8, 11, 12, 14], [0, 4, 6, 8, 10, 11, 12], [0, 3, 6, 10, 12, 13, 14], [0, 6, 8, 12], [0, 4, 8, 10]];
    const rows = this.pick(grids);
    let deg = this.pick([0, 2, 4]);
    const hits = rows.map((row, i) => {
      const next = rows[i + 1] ?? 16;
      if (i > 0) deg += this.pick([-2, -1, -1, 1, 1, 2, -3, 0]);
      deg = Math.max(-3, Math.min(7, deg));
      return { row, deg, len: next - row };
    });
    return { hits };
  }

  private newAcid(): AcidStep[] {
    const degs = [0, 0, 0, 0, 7, 3, 5, 4, 1, -1, 6];
    return Array.from({ length: STEPS_PER_BAR }, (_, i) => {
      const rest = i % 4 !== 0 && this.chance(0.24);
      const deg = this.pick(degs) + (this.chance(0.2) ? 7 : 0) - (this.chance(0.08) ? 7 : 0);
      return { note: rest ? null : deg, accent: i % 4 === 2 ? this.chance(0.6) : this.chance(0.2), slide: this.chance(0.2), len: 1 };
    });
  }

  private sweepAt(n: number): Sweep {
    const a = Math.sin(this.sweepPhase + (n / 64) * Math.PI * 2), b = Math.sin(this.sweepPhase * 1.7 + (n / 23) * Math.PI * 2);
    return { cutoff: 0.45 + 0.3 * a + 0.15 * b, res: 0.55 + 0.3 * Math.sin(this.sweepPhase * 0.6 + (n / 41) * Math.PI * 2), env: 0.5 + 0.35 * b };
  }

  private fit(note: number, lo: number, hi: number): number {
    while (note < lo) note += 12;
    while (note > hi) note -= 12;
    return note;
  }

  next(): Phrase {
    const n = this.n++;
    const b = this.blend;
    const section = CYCLE[n % CYCLE.length]!;
    const top = lead(b);
    const cycleStart = n % CYCLE.length === 0 && n > 0;
    // A new leading genre or a new 32 bars: a new tune, maybe a new progression, key or mode.
    if (top.id !== this.leadGenre || cycleStart) {
      const changed = top.id !== this.leadGenre;
      this.leadGenre = top.id;
      this.motif = this.chance(0.5) ? this.motifB : this.newMotif();
      this.motifB = this.newMotif();
      if (changed || this.chance(0.6)) this.prog = this.pick(PROGRESSIONS);
      if (b.meld) {
        // A genre meld's hand-over: the planned key move into B's nearest mode, never a random jump.
        if (changed && b.meld.s >= 0.5) { const to = meldMode(this.mode, b.meld.modes); this.tonic = meldTonic(this.tonic, b.meld.key, this.mode, to); this.mode = to; }
      } else {
        if (this.chance(changed ? 0.5 : 0.3)) this.tonic = (this.tonic + this.pick([5, 7, 2, 10])) % 12;
        if (changed || this.chance(0.3)) this.mode = this.pickMode();
      }
      this.arpShape = Math.floor(this.r() * 3);
      this.register = this.pick([-12, -5, 0, 0]);
    }
    if (n % 2 === 0 && n > 0 && this.chance(0.35)) this.motif = this.bend(this.motif);
    if (!this.acidSeq.length || ++this.acidAge > 4 || (cycleStart && this.chance(0.5))) { this.acidSeq = this.newAcid(); this.acidAge = 0; }
    else if (this.chance(0.5)) { const i = Math.floor(this.r() * 16); this.acidSeq[i] = { ...this.acidSeq[i]!, accent: !this.acidSeq[i]!.accent, slide: this.chance(0.3) }; }
    // Tempo glides toward the blend, up to 6 BPM a phrase.
    const want = Math.round(b.tempo);
    // A genre meld plans its own glide (and the exact half or double time jump at its hand-over).
    if (b.meld) this.tempo = want;
    else this.tempo += Math.sign(want - this.tempo) * Math.min(6, Math.abs(want - this.tempo));

    // Choices drawn from the blend, so a blend alternates between its genres' feels.
    const drums = draw(b, 'drums', this.r()) as DrumKind, kit = draw(b, 'kit', this.r());
    const bass = draw(b, 'bass', this.r()), padEngine = draw(b, 'padEngine', this.r()), texture = draw(b, 'texture', this.r());
    const swing = b.swing, groove = swing >= 0.6 ? [8, 4] : swing >= 0.3 ? [7, 5] : null;
    const lvl = { intro: 0.4, groove: 0.7, full: 1, break: 0.5, build: 0.85, atmos: 0.5 }[section];
    const density = Math.max(0, Math.min(1, b.density * (0.6 + 0.5 * lvl) * this.densityBias));

    const bars = [0, 1].map((k) => this.prog[((n * 2) + k) % this.prog.length]!);
    const rows: string[][] = Array.from({ length: ROWS }, () => [EMPTY, EMPTY, EMPTY, EMPTY]);
    const chipDrums = drums === 'chip';

    // Channels 2 and 3 in chip genres: triangle bass and soft noise drums (hats pitched low, so they stay dark).
    if (chipDrums) {
      for (let r = 0; r < ROWS; r++) {
        const s = r % 16, root = bars[Math.floor(r / 16)]!;
        if (section === 'build' && r >= 16) { if (r % 2 === 0) rows[r]![3] = cell(43, I.snare, 20 + (r - 16) * 2); }
        else if ((s === 0 || s === 10) && section !== 'break') rows[r]![3] = cell(36, I.noiseKick, 56);
        else if ((s === 4 || s === 12) && section !== 'intro') rows[r]![3] = cell(43, I.snare, 40);
        else if (s % 2 === 0 || (lvl >= 1 && this.chance(0.3))) rows[r]![3] = cell(48, I.hat, s % 4 === 2 ? 30 : 18);
        if (section !== 'break' || s % 8 === 0) {
          const pat = [0, 0, 7, 0, 0, 7, 4, 7][Math.floor(s / 2)]!;
          if (s % 2 === 0) rows[r]![2] = cell(this.fit(this.pitch(root, 36) + (pat === 7 ? 7 : pat === 4 ? 4 : 0), 36, 55), I.bass, 64);
          else if (s === 15) rows[r]![2] = cell('off');
        }
      }
    }
    // Chip bass under tumut (gabber, amen, dembow): the triangle line, without taking the drum channel.
    // Thrash and blast already write that channel in metalRiff.
    if (bass === 'chip' && !chipDrums && drums !== 'thrash' && drums !== 'blast' && section !== 'break') {
      for (let r = 0; r < ROWS; r++) {
        const s = r % 16, root = bars[Math.floor(r / 16)]!;
        if (s % 2 === 0) rows[r]![2] = cell(this.fit(this.pitch(root, 36), 36, 48), I.bass, 58);
        else if (s === 15) rows[r]![2] = cell('off');
      }
    }
    rows[0]![3] = withFx(rows[0]![3]!, `F${hex2(this.tempo)}`);

    const leadNotes: LeadNote[] = [];
    // Channel 1: pipip's arps on the chord (0xy), C3 to C5.
    const plan = arpPlan(isChipGenre(top.id), b.chip, density, this.arpShape);
    const arpOn = section !== 'intro' && this.chance(plan.chance);
    for (let r = 0; r < ROWS && arpOn; r++) {
      const s = r % 16, root = bars[Math.floor(r / 16)]!;
      const step = plan.step;
      if (s % step !== 0) continue;
      const base = this.fit(this.pitch(root, 48), 48, 62);
      const third = this.fit(this.pitch(root + 2, 48), base, base + 11) - base, fifth = this.fit(this.pitch(root + 4, 48), base, base + 11) - base;
      const up = (s / step) % 4 === 3 && base + 12 + fifth <= CHIP_TOP ? 12 : 0;
      rows[r]![1] = cell(base + up, I.arp, section === 'break' ? 34 : 28, `0${third.toString(16).toUpperCase()}${fifth.toString(16).toUpperCase()}`);
      // The same arp as plain notes (for another engine): the chord's tones in turn, a sixteenth each, over `step` rows.
      const tones = [base + up, base + up + third, base + up + fifth, base + up + 12 <= CHIP_TOP ? base + up + 12 : base + up + third];
      for (let j = 0, k = 0; j < step && r + j < ROWS; j += plan.stride, k++) leadNotes.push({ row: r + j, note: tones[k % 4]!, len: plan.stride, vel: section === 'break' ? plan.velBreak : plan.vel, arp: true });
    }

    // Channel 0: pipip's lead tune, C4 to E5, fitted to each bar's chord.
    const leadOn = (section === 'full' || section === 'break' || (section === 'groove' && n % 2 === 1)) && this.chance(Math.min(1, 0.3 + b.chip));
    // Long-phrasing genres (phrasing.ts) play arcs over several phrases in place of the motif; the draw above still
    // happens, so every other part is written as before.
    const phrasing = phrasingOf(b);
    const harmRows = phrasing === 'short' ? null : this.writeArc(n, section, phrasing, twinOf(b), rows, leadNotes);
    if (leadOn && phrasing === 'short') {
      for (let k = 0; k < 2; k++) {
        const root = bars[k]!;
        const m = k === 1 && n % 4 === 3 ? this.motifB : this.motif;
        for (const h of m.hits) {
          const r = k * 16 + h.row;
          let deg = root + h.deg;
          if (h.row % 4 === 0) { const ct = [root, root + 2, root + 4, root + 7]; deg = ct.reduce((a, c) => (Math.abs(c - deg) < Math.abs(a - deg) ? c : a), ct[0]!); }
          const note = this.fit(this.pitch(deg, 60 + this.register), 60, CHIP_TOP);
          rows[r]![0] = cell(note, n % 8 < 4 ? I.lead : I.leadNarrow, section === 'break' ? 38 : 42, ...(h.len >= 4 ? ['442'] : []));
          leadNotes.push({ row: r, note, len: Math.min(h.len, ROWS - r), vel: section === 'break' ? 0.6 : 0.68, arp: false });
          if (h.len >= 3 && r + h.len - 1 < ROWS) rows[r + h.len - 1]![0] = cell('off');
        }
      }
    }

    // The chip metal (drums 'thrash' or 'blast'): pipip's triangle gallop and chugs, power-chord stabs and squeals.
    const metal = drums === 'thrash' || drums === 'blast';
    const chugs = metal ? this.chugRows(drums === 'blast') : new Set<number>();
    if (metal) this.metalRiff(rows, leadNotes, section, bars, drums === 'blast', n, chugs, harmRows);

    // wubuw: acid steps, a rolling line or long notes, on each bar's root.
    const acidness = Math.max(0.15, Math.min(1, b.acid * 1.2));
    const wubOn = bass !== 'chip' && !(section === 'intro' && n % 2 === 0 && bass === 'acid');
    const acid: AcidStep[] = !wubOn ? [] : Array.from({ length: ROWS }, (_, r) => {
      const root = acidness > 0.8 ? 0 : bars[Math.floor(r / 16)]!, s = r % 16;
      const rest = { note: null, accent: false, slide: false, len: 1 };
      if (section === 'build' && r >= 24 && r % 2 === 1) return rest;
      if (bass === 'acid') {
        const st = this.acidSeq[s]!;
        return st.note === null ? rest : { ...st, note: this.fit(this.pitch(root + st.note, 36), 40, 64) };
      }
      if (bass === 'long') return s === 0 ? { note: this.fit(this.pitch(root, 36), 40, 55), accent: false, slide: this.chance(0.3), len: 14 } : rest;
      // walk: quarter-note walking bass (swing / big band), scale steps up the bar with a chromatic approach into the next.
      if (bass === 'walk') {
        if (s % 4 !== 0) return rest;
        const step = s / 4; // 0..3
        const next = bars[(Math.floor(r / 16) + 1) % bars.length]!;
        const deg = step === 3 ? (next > root ? 7 : -1) : [0, 2, 4][step]!;
        return { note: this.fit(this.pitch(root + deg, 36), 36, 52), accent: s === 0, slide: step === 3, len: 3 };
      }
      // roll: offbeat eighths (house), or straight eighths with octave hops when busy (DnB, breaks)
      const hit = density > 0.75 ? s % 2 === 0 : s % 4 === 2 || (density > 0.6 && s === 0);
      if (!hit) return rest;
      const up = density > 0.75 && s % 8 === 6 ? 12 : 0;
      return { note: this.fit(this.pitch(root, 36), 40, 55) + up, accent: s % 8 === 0, slide: false, len: 2 };
    });

    // tumut: the drums, by the drawn feel.
    const dr: DrumHit[][] = Array.from({ length: ROWS }, () => []);
    if (!chipDrums && drums !== 'none') {
      for (let r = 0; r < ROWS; r++) {
        const s = r % 16, put = (v: DrumHit['v'], vel: number) => dr[r]!.push({ v, vel });
        const kick = section !== 'break' && !(section === 'build' && r >= 24), back = section !== 'intro';
        const hatP = density;
        switch (drums) {
          case 'four': if (kick && s % 4 === 0) put('kick', 0.95); if (back && (s === 4 || s === 12)) put('clap', 0.7); if (s % 4 === 2) put('ohh', 0.35); else if (s % 2 === 1 && this.chance(hatP)) put('chh', 0.22); break;
          case 'half': if (kick && (s === 0 || (s === 11 && this.chance(0.4)))) put('kick', 0.95); if (back && s === 8) put('snare', 0.8); if (s % 2 === 0 && this.chance(hatP + 0.2)) put('chh', s % 4 === 2 ? 0.3 : 0.2); break;
          case 'dnb': if (kick && (s === 0 || s === 10)) put('kick', 0.9); if (back && (s === 4 || s === 12)) put('snare', 0.8); if (back && s === 7 && this.chance(0.3)) put('snare', 0.25); if (s % 2 === 0) put('chh', 0.22); break;
          case 'break': if (kick && (s === 0 || s === 10 || (s === 6 && this.chance(0.4)))) put('kick', 0.85); if (back && (s === 4 || s === 12)) put('snare', 0.75); if (back && (s === 7 || s === 15) && this.chance(0.4)) put('snare', 0.25); if (s % 2 === 0 || this.chance(hatP * 0.4)) put('chh', 0.2); break;
          case 'twostep': if (kick && (s === 0 || s === 10)) put('kick', 0.9); if (back && (s === 4 || s === 12)) put('snare', 0.65); if (s % 2 === 1 && this.chance(0.4)) put('rim', 0.2); if (s % 2 === 0) put('chh', 0.22); break;
          case 'triplet': if (kick && [0, 3, 6, 10, 13].includes(s)) put('kick', 0.85); if (back && s === 8) put('clap', 0.7); if (s % 3 === 0) put('chh', 0.24); break;
          case 'boombap': if (kick && (s === 0 || s === 7 || s === 10)) put('kick', 0.85); if (back && (s === 4 || s === 12)) put('snare', 0.7); if (s % 2 === 0) put('chh', 0.18); break;
          case 'dembow': if (kick && s % 4 === 0) put('kick', 0.85); if (back && [3, 6, 11, 14].includes(s)) put('snare', 0.55); if (s % 2 === 0) put('chh', 0.16); break;
          case 'backbeat': if (kick && (s === 0 || s === 8 || (s === 6 && this.chance(0.4)))) put('kick', 0.9); if (back && (s === 4 || s === 12)) put('snare', 0.75); if (s % 2 === 0) put('chh', 0.2); break;
          // swing: soft kick on one, brush snare on two and four, light ride on swung eighths (timing from groove).
          case 'swing': if (kick && (s === 0 || (s === 9 && this.chance(0.35)))) put('kick', 0.62); if (back && (s === 4 || s === 12)) put('snare', 0.38); if (s % 2 === 0) put('ride', s % 4 === 0 ? 0.26 : 0.16); if ((s === 6 || s === 14) && this.chance(0.45)) put('rim', 0.14); break;
          case 'thrash': case 'blast': metalDrums(drums === 'blast', section, n, r, chugs, put); break;
        }
        if (section === 'build' && r >= 16 && r % 2 === 0 && !metal) put('snare', 0.2 + (r - 16) * 0.03);
      }
    }

    // Pads: a chord a bar, voiced C3 to G4, when the blend wants them.
    const padOn = section !== 'intro' && this.chance(Math.min(1, b.pad * 1.1));
    const pad = !padOn ? [] : bars.map((root) => [0, 2, 4, 6].slice(0, b.pad > 0.6 ? 4 : 3).map((d) => this.fit(this.pitch(root + d, 48), 48, 67)));

    // The lead voice for this blend: pipip (undefined) keeps the rows as written; another engine takes channels 0 and 1.
    const voice = pickLead(b, this.seed);
    if (voice) for (const row of rows) { row[0] = EMPTY; row[1] = EMPTY; }

    return {
      index: n, rows: rows.map((c) => c.join('|')),
      ...(voice ? { lead: { voice: voice.id, notes: leadNotes } } : {}), acid, acidness, drums: dr, kit, pad, padEngine, texture: section === 'build' ? null : texture,
      groove, tempo: this.tempo, key: this.keyName, section,
      sweepFrom: this.sweepAt(n), sweepTo: this.sweepAt(n + 1),
      chords: bars.map((d) => noteName(this.pitch(d, 48)).replace('-', '').replace(/\d$/, '')),
      genre: top.label, blend: b.weights.map((x) => ({ id: x.genre.id, label: x.genre.label, w: x.w })),
      ...(b.meld ? { meld: { from: b.meld.from, to: b.meld.to, s: b.meld.s } } : {}),
    };
  }

  /**
   * The long-phrasing lead (phrasing.ts): the arc for this phrase's window, planned when the window starts (or again
   * when the key, mode, progression or leading genre moves inside it), with its own seeded draws. Writes the phrase's
   * slice to channel 0 (the answers on the narrow pulse), key-offs where notes end, and the same notes for another
   * engine. Returns the twin harmony's rows (metal), or null when no arc plays.
   */
  private writeArc(n: number, section: Section, phrasing: 'long' | 'epic', twin: boolean, rows: string[][], leadNotes: LeadNote[]): Map<number, { note: number; len: number }> | null {
    const pos = n % CYCLE.length, win = windowAt(phrasing, pos);
    if (!win) { this.arc = null; return null; }
    const start = n - (pos - win[0]);
    const sig = `${phrasing}|${twin}|${start}|${this.tonic}|${this.mode}|${this.prog.join()}|${this.register}|${this.leadGenre}`;
    if (!this.arc || this.arc.sig !== sig) {
      const phrases = win[0] + win[1] - pos;
      const rnd = rng(arcSeed(this.seed, n, this.tonic, this.prog.length, phrases));
      // Most windows sing; now and then one rests whole, so the arcs breathe at the scale of the cycle too.
      const plays = twin || rnd() < 0.85;
      const arc = !plays ? null : planArc({
        bars: phrases * 2, kind: phrasing, twin, rnd,
        chords: Array.from({ length: phrases * 2 }, (_, j) => this.prog[(n * 2 + j) % this.prog.length]!),
        motif: this.motif.hits, pitch: (d) => this.pitch(d, 60), lo: 55, hi: CHIP_TOP, harmLo: 47, // register by octaves only (the range fit), so it stays in key
      });
      this.arc = { sig, from: n, arc };
    }
    const arc = this.arc.arc;
    if (!arc) return null;
    const at = (n - this.arc.from) * ROWS, soft = section === 'break' || section === 'build';
    const harm = new Map<number, { note: number; len: number }>();
    for (const x of sliceArc(arc, at)) {
      const inst = x.voice === 'answer' ? I.leadNarrow : I.lead;
      const vol = (x.voice === 'answer' ? 34 : x.voice === 'run' ? 36 : 42) - (soft ? 4 : 0);
      rows[x.row]![0] = cell(x.note, inst, vol, ...(x.len >= 6 ? ['442'] : []));
      const len = Math.min(x.len, ROWS);
      leadNotes.push({ row: x.row, note: x.note, len, vel: (x.voice === 'answer' ? 0.5 : x.voice === 'run' ? 0.55 : 0.68) - (soft ? 0.08 : 0), arp: false });
      if (x.harm !== undefined) { harm.set(x.row, { note: x.harm, len: x.len }); leadNotes.push({ row: x.row, note: x.harm, len, vel: 0.46, arp: false }); }
    }
    for (const r of offsIn(arc, at)) if (rows[r]![0] === EMPTY) rows[r]![0] = cell('off');
    return harm;
  }

  /** Where the metal's chugs land this phrase (rows 0..31): syncopated, the kick doubling them in breakdowns. */
  private chugRows(death: boolean): Set<number> {
    const bars: readonly (readonly number[])[] = death
      ? [[0, 3, 6, 8, 11, 14], [0, 2, 3, 6, 7, 10, 12], [0, 3, 4, 7, 10, 11, 14], [0, 1, 4, 6, 9, 12, 13]]
      : [[0, 3, 6, 8, 10, 11, 14], [0, 2, 3, 6, 8, 10, 11], [0, 3, 6, 10, 12, 14]];
    const a = this.pick(bars), b = this.chance(0.5) ? a : this.pick(bars);
    return new Set([...a, ...b.map((s) => s + 16)]);
  }

  /**
   * The chip metal's rhythm section on pipip (tumut plays its drums): channel 2 the triangle, as low as the chip goes,
   * in gallops (chip metal) or tremolo chugs (deathcore), syncopated chugs in breakdowns and sudden stops; channel 1
   * power-chord stabs (the 07C arpeggio: root, fifth, octave) on palm-muted gates, or the twin lead's harmony while an
   * arc plays (builds keep the arps: the shred climb into the drop); channel 3 the noise squeals in breakdowns.
   */
  private metalRiff(rows: string[][], leadNotes: LeadNote[], section: Section, bars: number[], death: boolean, n: number, chugs: Set<number>, harm: Map<number, { note: number; len: number }> | null): void {
    const stop = (section === 'break' && death) || section === 'build' ? 28 : ROWS; // the sudden stop before the drop
    const lo = death ? 28 : 33;
    const OFF = cell('off');
    for (let r = 0; r < ROWS; r++) {
      const s = r % 16, k = Math.floor(r / 16), root = bars[k]!;
      // A step up on the last half beat of the second bar (the minor second in Phrygian and Locrian), home on the downbeat.
      const walk = k === 1 && s >= 14 && section !== 'break' ? 1 : 0;
      const bass = this.fit(this.pitch(root + walk, 24), lo, lo + 12);
      let hit: boolean;
      if (r >= stop) hit = false;
      else if (section === 'intro') hit = s === 0 || (death && s === 8);
      else if (section === 'break' || (death && section === 'groove')) hit = chugs.has(r);
      else if (section === 'build' || (death && section === 'full')) hit = true; // tremolo sixteenths
      else hit = s % 4 !== 1; // the gallop: an eighth and two sixteenths a beat
      if (hit) rows[r]![2] = cell(bass, I.bass, 64);
      else if (r > 0 && rows[r - 1]![2] !== EMPTY && rows[r - 1]![2] !== OFF) rows[r]![2] = OFF;
    }
    if (section !== 'build') {
      for (let r = 0; r < ROWS; r++) rows[r]![1] = EMPTY;
      if (harm && harm.size) {
        for (const [r, h] of harm) {
          rows[r]![1] = cell(h.note, I.leadNarrow, 30, ...(h.len >= 6 ? ['442'] : []));
          const e = r + h.len;
          if (e < ROWS && !harm.has(e) && rows[e]![1] === EMPTY) rows[e]![1] = OFF;
        }
      } else if (section !== 'intro') {
        for (let r = 0; r < stop; r++) {
          const s = r % 16, root = bars[Math.floor(r / 16)]!;
          const on = section === 'break' || death ? chugs.has(r) : s % 8 === 0 || s % 8 === 2 || s % 8 === 3;
          if (!on) continue;
          const note = this.fit(this.pitch(root, 48), 45, 57);
          rows[r]![1] = cell(note, I.chug, 40, '07C');
          if (r + 1 < ROWS && rows[r + 1]![1] === EMPTY) rows[r + 1]![1] = OFF;
          for (const d of [0, 7, 12]) leadNotes.push({ row: r, note: note + d, len: 1, vel: 0.36, arp: false });
        }
      }
    }
    // Squeals: the noise channel bent upward, off the beat in breakdowns (and in the deathcore's full sections now and then).
    if (section === 'break' || (death && section === 'full' && n % 4 === 3)) {
      for (const r of [14, 22, 30]) if (r < stop) {
        rows[r]![3] = cell(40 + (r % 5), I.squeal, 36, '130');
        if (r + 2 < ROWS) rows[r + 2]![3] = OFF;
      }
    }
  }

  private bend(m: Motif): Motif {
    const hits = m.hits.map((h) => ({ ...h }));
    for (let k = 0; k < 2; k++) { const h = hits[Math.floor(this.r() * hits.length)]!; h.deg += this.pick([-2, -1, 1, 2]); }
    return { hits };
  }
}

/**
 * How the arps play (tamed 8 Dec 2026: a steady blip on nearly every station overpowered the music). `chance` that a
 * phrase has arps, `step` rows per chord cycle, and for another engine than pipip a note every `stride` rows at `vel`
 * (`velBreak` in breaks). A chip genre leading (chiptune, hyperpop: pipip's fast arps are their sound) keeps the old
 * numbers; the rest arp less often (base 0.1, was 0.25), in longer cycles, on eighths instead of sixteenths, about
 * 3 dB softer.
 */
export function arpPlan(chipGenre: boolean, chip: number, density: number, shape: number): { chance: number; step: number; stride: number; vel: number; velBreak: number } {
  if (chipGenre) return { chance: Math.min(1, 0.25 + chip * 1.1), step: density > 0.7 ? [2, 4, 1][shape] ?? 4 : 4, stride: 1, vel: 0.34, velBreak: 0.4 };
  return { chance: Math.min(1, 0.1 + chip * 1.1), step: density > 0.7 ? [4, 8, 4][shape] ?? 8 : 8, stride: 2, vel: 0.24, velBreak: 0.28 };
}

type Put = (v: DrumHit['v'], vel: number) => void;
/** tumut in the chip metal: 'thrash' (double kick, skank beats, breakdowns doubling the chugs) and 'blast' (blast and
 *  gravity blasts, half-time grooves, breakdowns, sudden stops). Row `r` of 32. */
function metalDrums(death: boolean, section: Section, n: number, r: number, chugs: Set<number>, put: Put): void {
  const s = r % 16;
  if (section === 'intro') {
    if (s === 0 || s === (death ? 6 : 8) || (death && s === 10)) put('kick', 0.9);
    if (death && s === 8) put('snare', 0.85);
    if (r === 0) put('crash', 0.6); else if (s % 4 === 0) put('ride', 0.28);
    return;
  }
  if (section === 'break') {
    if (death && r >= 28) return; // the stop
    if (chugs.has(r)) put('kick', 0.92);
    if (s === 8) put('snare', 0.9);
    if (s === 0 || s === 8) put('crash', 0.5);
    return;
  }
  if (section === 'build') {
    if (r >= 28) return; // the stop before the drop
    if (s % 4 === 0 || r >= 16) put('kick', 0.7);
    put('snare', Math.min(0.9, 0.25 + (r / 28) * 0.6)); // a roll that swells into the stop
    return;
  }
  if (section === 'groove') {
    if (death) { if (chugs.has(r)) put('kick', 0.9); if (s === 8) put('snare', 0.9); if (s % 4 === 0) put('ride', 0.3); return; } // half time
    if (s % 4 === 0) put('kick', 0.9); // the skank beat
    if (s % 4 === 2) put('snare', 0.7);
    if (s % 2 === 0) put('chh', 0.24);
    return;
  }
  // full (and atmos): a gravity blast now and then, the blast beat, or the double kick
  if (death && n % 4 === 3 && r >= 16) { if (s % 4 === 0) put('kick', 0.9); put('snare', s % 4 === 0 ? 0.8 : 0.5); return; }
  if (death) { put('kick', 0.75); if (s % 2 === 1) put('snare', 0.72); else put('ride', 0.3); if (r === 0) put('crash', 0.6); return; }
  put('kick', s % 2 === 0 ? 0.85 : 0.7);
  if (s === 4 || s === 12) put('snare', 0.85);
  if (r === 0) put('crash', 0.6); else if (s % 4 === 0) put('ride', 0.32);
}

/** A chip Song holding two phrase slots (A and B), so one can be rewritten while the other plays. */
export function songOf(a: Phrase, b: Phrase): Song {
  return { name: 'ozo fm', chip: 'nes', tempo: a.tempo, speed: 6, instruments: [...INSTRUMENTS], patterns: { A: a.rows, B: b.rows }, order: ['A', 'B'], loop: 0 };
}
