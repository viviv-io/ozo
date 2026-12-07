// The tape rack as one patchable unit for the standalone page and the Playground: audio in and out plus the CV
// ports in tapespec.ts.
import type { PortTarget, Patchable } from '../synths/wasm-dsp/ports';
import { type RackNode, createRackNode } from './node';
import type { RackState } from './rack';
import { TAPE_CV, TAPE_PORTS, TAPE_RACK } from './tapespec';

export { TAPE_CV, TAPE_PORTS, TAPE_RACK };

export type TapeNode = RackNode & Patchable;

/** A tape rack with its ports. Before the worklet is ready, only `in` and `out` resolve (to the pass-through). */
export function createTapeNode(ctx: BaseAudioContext, rack: RackState = TAPE_RACK): TapeNode {
  const n = createRackNode(ctx, { rack, cv: TAPE_CV });
  return Object.assign(n, {
    ports: TAPE_PORTS,
    port(id: string): PortTarget | null {
      if (id === 'in') return { node: n.input, index: 0 };
      if (id === 'out') return { node: n.output, index: 0 };
      const i = TAPE_CV.findIndex((c) => c.id === id);
      return i >= 0 && n.worklet ? { node: n.worklet, index: i + 1 } : null;
    },
  });
}
