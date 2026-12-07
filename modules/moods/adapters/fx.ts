// modom -> nobon (the FX one-knob macro tool, modules/fx/node.ts, its own owner). A MacroSink that schedules on
// nobon's beat clock. Anchor the clock first (node.clock(bpm, beat, atCtxTime)); nobon smooths every param itself.
// nobon maps brightness, space, grit and width; density and energy have no effect there yet (Generate uses them), so
// they are left out rather than sent to nothing. The transition knob becomes the plan's transition id (riser, ...).
import type { RackNode } from '../../fx/node';
import { drive, type MacroSink } from '../sink';
import type { CurveShape, KnobName, Plan } from '../model';

export type NobonLike = Pick<RackNode, 'macro' | 'ramp'>;

/** Knobs nobon has a macro for. */
export const NOBON_MACROS: ReadonlySet<KnobName> = new Set(['brightness', 'space', 'grit', 'width']);

export class NobonSink implements MacroSink {
  /** The transition the 'transition' knob stands for (set by driveNobon from the plan). */
  transitionId: string | null = null;
  constructor(private readonly node: NobonLike) {}

  private id(name: KnobName): string | null {
    if (name === 'transition') return this.transitionId;
    return NOBON_MACROS.has(name) ? name : null;
  }
  setMacro(name: KnobName, value: number, atBeat: number) {
    const id = this.id(name);
    if (id) this.node.ramp(id, value, value, atBeat, atBeat + 1e-3);
  }
  rampMacro(name: KnobName, from: number, to: number, startBeat: number, endBeat: number, shape: CurveShape) {
    const id = this.id(name);
    if (id) this.node.ramp(id, from, to, startBeat, endBeat, shape);
  }
}

/** Send a whole plan to nobon. */
export function driveNobon(p: Plan, node: NobonLike): NobonSink {
  const s = new NobonSink(node);
  s.transitionId = p.transition?.id ?? null;
  drive(p, s);
  return s;
}
