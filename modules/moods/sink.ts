// Where a plan goes: a MacroSink. The FX one-knob macro tool (modules/fx, its own owner) will be one; until its API
// exists, RecordingSink stands in and keeps every call, so Generate and the broadcast commands can be wired and
// tested now. An adapter to the real tool belongs in adapters/fx.ts once that tool says what it exposes.
import { BEATS_PER_BAR, MACROS, type CurveShape, type KnobName, type MacroState, type Plan, planEnd, sampleAt, shape } from './model';

export interface MacroSink {
  /** Set a knob (0..1) at a beat. */
  setMacro(name: KnobName, value: number, atBeat: number): void;
  /** Ramp a knob along a shape between two beats. A sink that can't follow a curve may sample it (see drive). */
  rampMacro(name: KnobName, from: number, to: number, startBeat: number, endBeat: number, shape: CurveShape): void;
}

export interface SinkCall { kind: 'set' | 'ramp'; name: KnobName; from?: number; value: number; atBeat: number; endBeat?: number; shape?: CurveShape }

/** The stub: records calls, does nothing else. */
export class RecordingSink implements MacroSink {
  calls: SinkCall[] = [];
  setMacro(name: KnobName, value: number, atBeat: number) { this.calls.push({ kind: 'set', name, value, atBeat }); }
  rampMacro(name: KnobName, from: number, to: number, startBeat: number, endBeat: number, s: CurveShape) {
    this.calls.push({ kind: 'ramp', name, from, value: to, atBeat: startBeat, endBeat, shape: s });
  }
}

/** Send a plan to a sink: one ramp for the transition knob, its release, and one ramp per macro that moves. */
export function drive(p: Plan, sink: MacroSink): void {
  if (p.transition) {
    sink.rampMacro('transition', 0, 1, p.startBeat, p.endBeat, p.transition.shape);
    if (p.transition.release === 'snap') sink.setMacro('transition', 0, p.endBeat);
    if (p.transition.release === 'return') sink.rampMacro('transition', 1, 0, p.endBeat, p.endBeat + BEATS_PER_BAR, 'scurve');
  }
  for (const m of MACROS) {
    if (Math.abs(p.to[m] - p.from[m]) > 1e-6) sink.rampMacro(m, p.from[m], p.to[m], p.startBeat, p.endBeat, 'scurve');
  }
}

/** Snaps are never instant at audio rate: a jump is spread over this long, so it can't click. */
export const DEZIP_MS = 10;

/**
 * The transition knob at audio rate, the way a host should play it: the curve is read once per block and drawn as a
 * straight line across the block, and any jump (a snap release) is slewed over DEZIP_MS. Returns one value per sample.
 * Used by the tests to prove there is no zipper noise; a real-time host does the same per block.
 */
export function renderKnob(p: Plan, opts: { sampleRate: number; bpm: number; block?: number; fromBeat?: number; toBeat?: number }): Float32Array {
  const block = opts.block ?? 128;
  const from = opts.fromBeat ?? p.startBeat - BEATS_PER_BAR;
  const to = opts.toBeat ?? planEnd(p) + BEATS_PER_BAR;
  const spb = (60 / opts.bpm) * opts.sampleRate;
  const n = Math.ceil((to - from) * spb);
  const out = new Float32Array(n);
  const maxStep = 1 / ((DEZIP_MS / 1000) * opts.sampleRate);
  let cur = sampleAt(p, from).transition;
  for (let b = 0; b < n; b += block) {
    const end = Math.min(n, b + block);
    const target = sampleAt(p, from + end / spb).transition;
    const per = (target - cur) / (end - b);
    for (let i = b; i < end; i++) {
      const step = Math.max(-maxStep, Math.min(maxStep, per));
      cur += step;
      out[i] = cur;
    }
    // if the slew limit held the line back, the next block catches up from where it actually is
  }
  return out;
}

/** The plan sampled on every beat: handy for logs, demos and the Live envelope writer. */
export function beats(p: Plan): { beat: number; transition: number; macros: MacroState }[] {
  const out = [];
  for (let b = p.startBeat; b <= planEnd(p) + 1e-9; b += 1) out.push({ beat: b, ...sampleAt(p, b) });
  return out;
}

export { shape };
