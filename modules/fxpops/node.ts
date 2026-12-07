// Every effect pop as a portable Playground node (Patchable, the shared ports in modules/synths/wasm-dsp/ports.ts):
// audio in and out, and one `mod` input per continuous param (catalog.ts modTargets), wired as kerek CV bindings, so
// a cable (or, once it lands, the shared LFO engine) adds to the knob in its 0..1 range.
import type { CvBinding } from '../fx/host';
import { createRackNode, type RackNode } from '../fx/node';
import type { Patchable, PortTarget } from '../synths/wasm-dsp/ports';
import { fxPopSpec, fxPorts, modTargets, soloRack } from './catalog';

export interface FxNode extends Patchable { readonly rack: RackNode; dispose(): void }

export function createFxNode(ctx: BaseAudioContext, type: string, values: Record<string, number> = {}): FxNode {
  const spec = fxPopSpec(type);
  if (!spec) throw new Error(`no effect pop for ${type}`);
  const targets = modTargets(spec.def);
  const cv: CvBinding[] = targets.map((p) => ({ id: `mod:${p.id}`, slot: 's1', param: p.id, kind: 'mod' }));
  const rack = createRackNode(ctx, { rack: soloRack(type, values), cv });
  const ports = fxPorts(type);
  return {
    ports, rack,
    port(id: string): PortTarget | null {
      if (id === 'in') return { node: rack.input, index: 0 };
      if (id === 'out') return { node: rack.output, index: 0 };
      const i = cv.findIndex((b) => b.id === id);
      return i >= 0 && rack.worklet ? { node: rack.worklet, index: i + 1 } : null;
    },
    dispose: () => rack.dispose(),
  };
}
