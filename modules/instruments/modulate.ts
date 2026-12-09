// LFOs and the mod wheel for the Instruments player. Pure: a slot's wave, a tempo division turned into hertz, and the
// value a parameter should hold (its knob, plus every LFO and the wheel, kept inside the knob's range). The panel
// runs it; nothing here touches audio.
import { fit, type ParamSpec } from '../synths/engine/types';

export const SHAPES = ['sine', 'triangle', 'square', 'saw', 'random'] as const;
export type Shape = (typeof SHAPES)[number];
export const SHAPE_LABEL: Record<Shape, string> = { sine: 'Sine', triangle: 'Triangle', square: 'Square', saw: 'Saw', random: 'Random' };

/** One cycle of a musical length, in beats (a bar is 4). */
export const DIVISIONS: readonly { id: string; label: string; beats: number }[] = [
  { id: '4', label: '4 bars', beats: 16 },
  { id: '2', label: '2 bars', beats: 8 },
  { id: '1', label: '1 bar', beats: 4 },
  { id: '1/2', label: '1/2', beats: 2 },
  { id: '1/4', label: '1/4', beats: 1 },
  { id: '1/8', label: '1/8', beats: 0.5 },
  { id: '1/16', label: '1/16', beats: 0.25 },
  { id: '1/4d', label: '1/4 dotted', beats: 1.5 },
  { id: '1/8t', label: '1/8 triplet', beats: 1 / 3 },
];

export interface LfoSlot {
  on: boolean;
  shape: Shape;
  /** Free-running rate, in hertz, used until Sync is on. */
  rate: number;
  sync: boolean;
  division: string;
  /** A parameter id, or null when the LFO moves nothing. */
  dest: string | null;
  /** 0..1, how far it swings around the knob (1 reaches the knob's whole range). */
  amount: number;
}

export interface WheelAssign {
  dest: string | null;
  /** 0..1 of the knob's range, added as the wheel rises. */
  amount: number;
}

export const lfoSlot = (n: number): LfoSlot => ({
  on: n === 0, shape: 'sine', rate: n === 0 ? 0.5 : 2, sync: false, division: '1/4', dest: null, amount: 0.25,
});

/** One sample of a wave, −1..1. `phase` is in cycles (the fraction is the place in the wave). `hold` is the random step. */
export function lfoSample(shape: Shape, phase: number, hold = 0): number {
  const p = ((phase % 1) + 1) % 1;
  if (shape === 'sine') return Math.sin(p * Math.PI * 2);
  if (shape === 'triangle') return p < 0.5 ? -1 + p * 4 : 3 - p * 4;
  if (shape === 'square') return p < 0.5 ? 1 : -1;
  if (shape === 'saw') return -1 + p * 2;
  return Math.max(-1, Math.min(1, hold));
}

/** How many cycles a second a division is, at `bpm`. */
export function divisionHz(bpm: number, division: string): number {
  const beats = DIVISIONS.find((d) => d.id === division)?.beats ?? 1;
  return Math.max(0.01, bpm / 60 / beats);
}

/** The knob plus a bipolar swing (−1..1, from the LFOs) and a wheel lift (0..1). Kept inside the parameter. */
export function modulated(spec: ParamSpec, base: number, swing: number, lift: number): number {
  const span = spec.max - spec.min;
  return fit(spec, base + swing * span * 0.5 + lift * span);
}

export interface ModState { lfos: LfoSlot[]; wheel: WheelAssign }

const KEY = 'ozo.instruments.mod.v1';

export function blankMod(): ModState {
  return { lfos: [lfoSlot(0), lfoSlot(1), lfoSlot(2)], wheel: { dest: null, amount: 0.5 } };
}

function slotOf(raw: unknown, n: number): LfoSlot {
  const d = lfoSlot(n);
  if (!raw || typeof raw !== 'object') return d;
  const o = raw as Partial<LfoSlot>;
  return {
    on: Boolean(o.on),
    shape: SHAPES.includes(o.shape as Shape) ? o.shape as Shape : d.shape,
    rate: typeof o.rate === 'number' && o.rate > 0 && o.rate <= 40 ? o.rate : d.rate,
    sync: Boolean(o.sync),
    division: DIVISIONS.some((x) => x.id === o.division) ? o.division! : d.division,
    dest: typeof o.dest === 'string' && o.dest ? o.dest : null,
    amount: typeof o.amount === 'number' ? Math.min(1, Math.max(0, o.amount)) : d.amount,
  };
}

export function readMod(raw: string | null): ModState {
  try {
    const o = JSON.parse(raw ?? '') as { lfos?: unknown[]; wheel?: Partial<WheelAssign> };
    const lfos = [0, 1, 2].map((i) => slotOf(o.lfos?.[i], i));
    const w = o.wheel ?? {};
    return { lfos, wheel: { dest: typeof w.dest === 'string' && w.dest ? w.dest : null, amount: typeof w.amount === 'number' ? Math.min(1, Math.max(0, w.amount)) : 0.5 } };
  } catch { return blankMod(); }
}

export function modKey(engineId: string): string { return `${KEY}:${engineId}`; }

/** Runs the slots against one engine. The knobs keep their own values in `bases`; each frame writes the moved ones. */
export class ModRunner {
  state: ModState;
  wheelValue = 0;
  private phase = [0, 0, 0];
  private hold = [0, 0, 0];
  private cycle = [0, 0, 0];
  private bases = new Map<string, number>();
  private sent = new Map<string, number>();

  constructor(state: ModState = blankMod()) { this.state = state; }

  /** Take the knobs as they are now (a preset just loaded, or the engine arrived). */
  capture(get: (id: string) => number, ids: readonly string[]): void {
    for (const id of ids) this.bases.set(id, get(id));
    this.sent.clear();
  }

  /** The person moved a knob: that value is the new centre. */
  rebase(id: string, value: number): void { this.bases.set(id, value); this.sent.delete(id); }

  setWheel(v: number): void { this.wheelValue = Math.min(1, Math.max(0, v)); }

  /** One moment. `bpm` is the music's tempo when Sync is meaningful, else null. Writes only parameters that moved. */
  step(dt: number, bpm: number | null, specs: readonly ParamSpec[], set: (id: string, v: number) => void, rand: () => number = Math.random): void {
    const byId = new Map(specs.map((s) => [s.id, s]));
    const swing = new Map<string, number>();
    const lift = new Map<string, number>();
    this.state.lfos.forEach((slot, i) => {
      if (!slot.on || !slot.dest || !byId.has(slot.dest)) return;
      const hz = slot.sync && bpm ? divisionHz(bpm, slot.division) : slot.rate;
      this.phase[i] = (this.phase[i] ?? 0) + hz * dt;
      const cyc = Math.floor(this.phase[i]!);
      if (slot.shape === 'random' && cyc !== this.cycle[i]) { this.cycle[i] = cyc; this.hold[i] = rand() * 2 - 1; }
      swing.set(slot.dest, (swing.get(slot.dest) ?? 0) + lfoSample(slot.shape, this.phase[i]!, this.hold[i] ?? 0) * slot.amount);
    });
    const w = this.state.wheel;
    if (w.dest && byId.has(w.dest) && w.amount > 0) lift.set(w.dest, (lift.get(w.dest) ?? 0) + this.wheelValue * w.amount);
    const ids = new Set([...swing.keys(), ...lift.keys()]);
    for (const id of ids) {
      const spec = byId.get(id)!;
      if (spec.options) continue;
      if (!this.bases.has(id)) this.bases.set(id, spec.default);
      const v = modulated(spec, this.bases.get(id)!, swing.get(id) ?? 0, lift.get(id) ?? 0);
      if (this.sent.get(id) === v) continue;
      this.sent.set(id, v);
      set(id, v);
    }
  }
}
