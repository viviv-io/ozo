// The arpeggiator: a Source that plays the held notes in an order, on a step grid. Plain data in, NoteEvents out.

import { type Clock, RATES, type Rate } from './clock';
import { Grid } from './grid';
import { unit } from './rng';
import type { NoteEvent, PullWindow, Source } from './scheduler';

export const ARP_MODES = ['up', 'down', 'up-down', 'down-up', 'random', 'as-played', 'chord'] as const;
export type ArpMode = (typeof ARP_MODES)[number];

export interface ArpSettings {
  /** Play at all. */
  on: boolean;
  mode: ArpMode;
  /** Octave range 1..4. */
  octaves: number;
  rate: Rate;
  /** Note length in percent of the step (or of the ratchet hit), 1..200. */
  gate: number;
  /** Swing percent 50..75; null follows the clock's swing. */
  swing: number | null;
  /** Keep notes after keys go up; a new chord replaces them once every key was up. */
  latch: boolean;
  /** Repeats per step, 1..4. */
  ratchet: number;
  /** Per-step ratchet pattern (cycles); overrides `ratchet` when set. */
  ratchets: number[] | null;
  /** 'played': each note's own velocity; a number 0..1: fixed. */
  velocity: 'played' | number;
  /** Seed for random mode. */
  seed: number;
  /** Semitones added to every note. */
  transpose: number;
  /** Target name (an engine or channel); the default target when null. */
  target: string | null;
}

export const DEFAULT_ARP: Readonly<ArpSettings> = {
  on: true, mode: 'up', octaves: 1, rate: '1/16', gate: 80, swing: null, latch: false, ratchet: 1, ratchets: null,
  velocity: 'played', seed: 1, transpose: 0, target: null,
};

const clampInt = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(v)));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Clean up settings from JSON or a UI: unknown keys dropped, values clamped. */
export function normaliseArp(s: Partial<ArpSettings> = {}): ArpSettings {
  const d = DEFAULT_ARP;
  return {
    on: s.on ?? d.on,
    mode: ARP_MODES.includes(s.mode as ArpMode) ? (s.mode as ArpMode) : d.mode,
    octaves: clampInt(s.octaves ?? d.octaves, 1, 4),
    rate: RATES.includes(s.rate as Rate) ? (s.rate as Rate) : d.rate,
    gate: clamp(s.gate ?? d.gate, 1, 200),
    swing: s.swing == null ? null : clamp(s.swing, 50, 75),
    latch: s.latch ?? d.latch,
    ratchet: clampInt(s.ratchet ?? d.ratchet, 1, 4),
    ratchets: s.ratchets && s.ratchets.length ? s.ratchets.map((r) => clampInt(r, 1, 4)) : null,
    velocity: s.velocity === 'played' || s.velocity === undefined ? 'played' : clamp(s.velocity, 0, 1),
    seed: Math.floor(s.seed ?? d.seed),
    transpose: clampInt(s.transpose ?? d.transpose, -48, 48),
    target: s.target ?? null,
  };
}

/**
 * One cycle of the arp: the notes each step plays, from the held notes in the order they were pressed.
 * up/down/up-down/down-up use the notes sorted by pitch, repeated an octave higher for each extra octave; up-down and
 * down-up do not repeat the top or bottom note at the turn. as-played keeps the press order in each octave. random
 * returns its pool (the up order); the arp picks from it with a seeded value each step. chord plays every held note
 * together, one octave per step.
 */
export function arpOrder(pressed: readonly number[], mode: ArpMode, octaves = 1): number[][] {
  const unique = [...new Set(pressed)];
  if (!unique.length) return [];
  const oct = clampInt(octaves, 1, 4);
  const spread = (notes: number[]): number[] =>
    Array.from({ length: oct }, (_, o) => notes.map((n) => n + 12 * o)).flat();
  const up = spread([...unique].sort((a, b) => a - b));
  const down = [...up].reverse();
  const turn = (line: number[]): number[] => [...line, ...line.slice(1, -1).reverse()];
  switch (mode) {
    case 'up':
    case 'random':
      return up.map((n) => [n]);
    case 'down':
      return down.map((n) => [n]);
    case 'up-down':
      return turn(up).map((n) => [n]);
    case 'down-up':
      return turn(down).map((n) => [n]);
    case 'as-played':
      return spread(unique).map((n) => [n]);
    case 'chord': {
      const sorted = [...unique].sort((a, b) => a - b);
      return Array.from({ length: oct }, (_, o) => sorted.map((n) => n + 12 * o));
    }
  }
}

interface Held { vel: number; order: number }

export class Arp implements Source {
  readonly id = 'arp';
  private s: ArpSettings;
  private grid: Grid;
  /** Keys physically down. */
  private keys = new Map<number, Held>();
  /** Notes the arp plays (the keys, or the latched chord). */
  private notes = new Map<number, Held>();
  private order = 0;
  /** Arp position (steps played since the note set was last empty). */
  private pos = 0;
  private cache: { key: string; steps: number[][] } | null = null;
  /** Set by the sequencer: switch off this source's sounding notes now. */
  flush: () => void = () => {};
  /** Set by the sequencer: the current clock, to realign the grid on a rate change. */
  clockRef: () => Clock | null = () => null;

  constructor(settings: Partial<ArpSettings> = {}) {
    this.s = normaliseArp(settings);
    this.grid = new Grid(this.s.rate, this.s.swing);
  }

  get settings(): Readonly<ArpSettings> { return this.s; }
  /** Notes the arp is playing now, in press order. */
  get held(): number[] { return this.pressOrder(); }

  set(patch: Partial<ArpSettings>): void {
    const old = this.s;
    this.s = normaliseArp({ ...old, ...patch });
    if (old.rate !== this.s.rate || old.swing !== this.s.swing) {
      const clock = this.clockRef();
      if (clock) this.grid.set(this.s.rate, this.s.swing, clock);
      else this.grid = new Grid(this.s.rate, this.s.swing);
    }
    if (old.transpose !== this.s.transpose || old.target !== this.s.target || (old.on && !this.s.on)) this.flush();
    if (old.latch && !this.s.latch) this.unlatch();
  }

  press(note: number, velocity = 0.8): void {
    if (this.s.latch && this.keys.size === 0 && this.notes.size > 0) this.notes.clear();
    if (this.notes.size === 0) this.pos = 0;
    const held = { vel: clamp(velocity, 0, 1), order: this.order++ };
    this.keys.set(note, held);
    this.notes.set(note, held);
  }

  release(note: number): void {
    this.keys.delete(note);
    if (!this.s.latch) this.notes.delete(note);
  }

  /** Drop every note (keys and latch). */
  clear(): void {
    this.keys.clear();
    this.notes.clear();
    this.flush();
  }

  private unlatch(): void {
    this.notes = new Map(this.keys);
    this.flush();
  }

  private pressOrder(): number[] {
    return [...this.notes.entries()].sort((a, b) => a[1].order - b[1].order).map(([n]) => n);
  }

  /** The velocity a step note was played with (the held note it was spread from, octaves down). */
  private playedVelocity(n: number): number {
    for (let o = 0; o < 4; o++) {
      const h = this.notes.get(n - 12 * o);
      if (h) return h.vel;
    }
    return 0.8;
  }

  reset(beat: number): void {
    const clock = this.clockRef();
    if (clock) this.grid.reset(beat, clock);
    this.pos = 0;
  }

  pull(w: PullWindow): NoteEvent[] {
    const out: NoteEvent[] = [];
    for (const step of this.grid.steps(w)) {
      if (!this.s.on || this.notes.size === 0) continue;
      const pressed = this.pressOrder();
      const key = `${pressed.join(',')}|${this.s.mode}|${this.s.octaves}`;
      if (this.cache?.key !== key) this.cache = { key, steps: arpOrder(pressed, this.s.mode, this.s.octaves) };
      const cycle = this.cache.steps;
      const pos = this.pos++;
      const pick = this.s.mode === 'random' ? Math.floor(unit(this.s.seed, pos) * cycle.length) : pos % cycle.length;
      const notes = cycle[pick] ?? [];
      const r = this.s.ratchets ? this.s.ratchets[pos % this.s.ratchets.length]! : this.s.ratchet;
      const sub = (step.nextAt - step.at) / r;
      for (let k = 0; k < r; k++) {
        const at = step.at + k * sub;
        const off = at + (sub * this.s.gate) / 100;
        for (const n of notes) {
          const note = n + this.s.transpose;
          if (note < 0 || note > 127) continue;
          const vel = this.s.velocity === 'played' ? this.playedVelocity(n) : this.s.velocity;
          out.push({ note, velocity: vel, at, off, ...(this.s.target ? { target: this.s.target } : {}) });
        }
      }
    }
    return out;
  }
}
