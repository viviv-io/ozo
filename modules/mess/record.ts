// punup's performance lane: punch-ins recorded on the 1/16 grid into a loop of bars, replayed every cycle (a fill that
// comes back every 8 bars), and exported as tikit lanes (modules/sequencer), one per move, note = NOTE_BASE + move
// index, so any step sequencer can play punup like a drum rack. Pure, no Web Audio.
import type { LaneInput } from '../sequencer/steps';
import { MOVES, NOTE_BASE } from './rack';

export interface Take { move: string; start: number; end: number }
export interface LaneEvent { move: string; on: boolean; beat: number }

const GRID = 0.25;
const q = (b: number) => Math.round(b / GRID) * GRID;

export class Recorder {
  readonly bars: number;
  private origin = 0;
  private armed = false;
  private open = new Map<string, number>();
  private list: Take[] = [];

  constructor(o: { bars?: number } = {}) { this.bars = Math.max(1, Math.round(o.bars ?? 8)); }
  get length(): number { return this.bars * 4; }
  get recording(): boolean { return this.armed; }

  /** Start recording with the loop's first beat at `beat` (a bar line). */
  arm(beat: number): void { this.armed = true; this.origin = beat; this.open.clear(); }
  stop(): void { this.armed = false; this.open.clear(); }
  clear(): void { this.list = []; this.open.clear(); }

  /** A press or release while armed, at an absolute beat. Takes are kept in loop time, quantised to 1/16. */
  event(move: string, on: boolean, beat: number): void {
    if (!this.armed) return;
    const rel = beat - this.origin;
    if (on) { this.open.set(move, rel); return; }
    const s = this.open.get(move);
    if (s === undefined) return;
    this.open.delete(move);
    const L = this.length;
    const start = ((q(s) % L) + L) % L;
    const len = Math.max(GRID, q(rel) - q(s));
    this.list.push({ move, start, end: Math.min(start + len, start + L - GRID) });
  }

  takes(): Take[] { return this.list.map((t) => ({ ...t })); }

  /** Replay events whose beats fall in [from, to), in absolute beats (cycles repeat every `length` from the origin). */
  schedule(from: number, to: number): LaneEvent[] {
    const L = this.length, out: LaneEvent[] = [];
    const c0 = Math.floor((from - this.origin) / L), c1 = Math.floor((to - this.origin) / L);
    for (let c = c0; c <= c1; c++) {
      const base = this.origin + c * L;
      for (const t of this.list) {
        for (const [on, b] of [[true, base + t.start], [false, base + t.end]] as const) if (b >= from && b < to) out.push({ move: t.move, on, beat: b });
      }
    }
    return out.sort((a, b) => a.beat - b.beat || Number(a.on) - Number(b.on));
  }

  toJSON(): { version: 1; bars: number; takes: Take[] } { return { version: 1, bars: this.bars, takes: this.takes() }; }
  load(j: { version: number; bars?: number; takes?: Take[] }): void {
    if (j?.version !== 1) return;
    this.list = (j.takes ?? []).filter((t) => MOVES.some((m) => m.id === t.move) && Number.isFinite(t.start) && Number.isFinite(t.end)).map((t) => ({ ...t }));
  }
}

/** tikit lanes from takes: one lane per move, 1/8 steps over `bars` (64 steps = 8 bars), gate = how long it was held. */
export function laneFromTakes(takes: readonly Take[], bars = 8): LaneInput[] {
  const stepBeats = 0.5;
  const length = Math.min(64, Math.round((bars * 4) / stepBeats));
  const moves = [...new Set(takes.map((t) => t.move))];
  return moves.map((id) => {
    const idx = MOVES.findIndex((m) => m.id === id);
    const steps: LaneInput['steps'] & object = Array.from({ length }, () => ({ on: false }));
    for (const t of takes.filter((x) => x.move === id)) {
      const i = Math.floor(t.start / stepBeats);
      if (i >= length) continue;
      (steps as { on: boolean; note?: number; gate?: number; velocity?: number }[])[i] = { on: true, note: NOTE_BASE + idx, velocity: 1, gate: Math.min(200, Math.max(1, Math.round(((t.end - t.start) / stepBeats) * 100))) };
    }
    return { name: MOVES[idx]!.label, target: 'punup', rate: '1/8', length, steps };
  });
}
