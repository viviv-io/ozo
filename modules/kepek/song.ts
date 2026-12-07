// Pattern chaining: a song is a list of sections, each a whole kepek state (a preset by name, or written inline) for a
// number of bars, played in order and round again. Each section starts a fresh well on its first beat, so a song is
// as deterministic as one well: the same chain always plays the same notes. A state without a chain is one endless
// section.
import { presetByName } from './presets';
import { BEATS_PER_BAR, type Coin, type KepekState, Well, type WellNote, type WellTrace, clamp, normalise } from './well';

export interface Section { index: number; start: number; end: number; state: KepekState }

/** The chain's sections with their own states, lengths in beats (4/4 bars). */
export function chainStates(state: KepekState): { bars: number; state: KepekState }[] {
  const base = normalise(state);
  if (!state.chain?.length) return [{ bars: Infinity, state: base }];
  return state.chain.map((c) => {
    const from = c.state ?? (c.preset ? presetByName(c.preset)?.state : undefined) ?? base;
    return { bars: clamp(Math.round(c.bars), 1, 512), state: normalise({ ...from, chain: undefined, bpm: base.bpm, seed: from.seed ?? base.seed } as KepekState) };
  });
}

/** Which section plays at beat b (after `at`, the song's start), looping round. */
export function sectionAt(states: readonly { bars: number }[], at: number, b: number): { index: number; start: number; end: number } {
  if (states.length === 1 && !Number.isFinite(states[0]!.bars)) return { index: 0, start: at, end: Infinity };
  const lens = states.map((s) => s.bars * BEATS_PER_BAR), total = lens.reduce((x, y) => x + y, 0);
  const rel = Math.max(0, b - at), lap = Math.floor(rel / total);
  let start = at + lap * total;
  for (let i = 0; i < lens.length; i++) {
    if (b < start + lens[i]! - 1e-9) return { index: i, start, end: start + lens[i]! };
    start += lens[i]!;
  }
  return { index: 0, start, end: start + lens[0]! };
}

/** A well, or a chain of them. The same interface the source and the page use. */
export class Song {
  readonly state: KepekState;
  private states: { bars: number; state: KepekState }[];
  private at: number;
  private sec: { index: number; start: number; end: number };
  private well: Well;
  private traces: WellTrace[] = [];

  constructor(state: KepekState, o: { at?: number } = {}) {
    this.state = normalise(state);
    this.state.chain = state.chain;
    this.states = chainStates(state);
    this.at = o.at ?? 0;
    this.sec = sectionAt(this.states, this.at, this.at);
    this.well = new Well(this.states[this.sec.index]!.state, { at: this.sec.start });
  }

  get made(): number { return this.well.made; }
  get section(): Section { return { ...this.sec, state: this.states[this.sec.index]!.state }; }
  get chained(): boolean { return this.states.length > 1 || Number.isFinite(this.states[0]!.bars); }
  /** The well that plays now. */
  get current(): Well { return this.well; }

  take(until: number): WellNote[] {
    const out: WellNote[] = [];
    while (until > this.sec.end) {
      // a note the grid pulled onto the next section's first beat belongs to the old section: dropped, never doubled
      out.push(...this.well.take(this.sec.end).filter((n) => n.beat < this.sec.end - 1e-9));
      this.traces.push(...this.well.takeTraces());
      this.sec = sectionAt(this.states, this.at, this.sec.end);
      this.well = new Well(this.states[this.sec.index]!.state, { at: this.sec.start });
    }
    out.push(...this.well.take(until).filter((n) => n.beat < this.sec.end - 1e-9));
    return out;
  }

  takeTraces(): WellTrace[] { const t = [...this.traces, ...this.well.takeTraces()]; this.traces = []; return t; }
  positions(b: number) { return this.well.positions(b); }
  coins(): string[] { return this.well.coins(); }
  drop(c: Coin, b: number): void { this.well.drop(c, b); }
  remove(id: string): void { this.well.remove(id); }
  /** Settings change: in a chain it applies to the section playing now. */
  update(state: KepekState, b: number): void {
    if (!this.chained) { this.states = chainStates(state); this.well.update(this.states[0]!.state, b); return; }
    this.well.update(normalise({ ...state, chain: undefined }), b);
  }
}

/** Every note in the first `beats` beats of a state or song (MIDI export, tests, Keep's rebuild). */
export function renderSong(state: KepekState, beats: number): WellNote[] { return new Song(state).take(beats); }
