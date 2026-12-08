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

export const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  melodic: [0, 2, 3, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
} as const;
export type ModeId = keyof typeof MODES;
export const MODE_NAME: Record<ModeId, string> = { minor: 'minor', dorian: 'Dorian', phrygian: 'Phrygian', harmonic: 'harmonic minor', melodic: 'melodic minor', lydian: 'Lydian', mixolydian: 'Mixolydian', major: 'major' };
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
];
const I = { lead: 1, leadNarrow: 2, arp: 3, bass: 4, kick: 5, hat: 6, snare: 7, noiseKick: 8 } as const;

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
    if (leadOn) {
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
        }
        if (section === 'build' && r >= 16 && r % 2 === 0) put('snare', 0.2 + (r - 16) * 0.03);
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

/** A chip Song holding two phrase slots (A and B), so one can be rewritten while the other plays. */
export function songOf(a: Phrase, b: Phrase): Song {
  return { name: 'ozo fm', chip: 'nes', tempo: a.tempo, speed: 6, instruments: [...INSTRUMENTS], patterns: { A: a.rows, B: b.rows }, order: ['A', 'B'], loop: 0 };
}
