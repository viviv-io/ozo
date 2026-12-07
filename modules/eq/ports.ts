// beleb as a Playground node: the shared port interface (synths/wasm-dsp/ports.ts). Audio in, key in (the external
// sidechain), audio out. Mount it like any Patchable; it also sits on the bus as the insert type 'eq.beleb'.
import type { Patchable, PortSpec, PortTarget } from '../synths/wasm-dsp/ports';
import type { BelebNode } from './node';

export const BELEB_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  { id: 'key', label: 'Key', dir: 'in', signal: 'audio' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

export function belebPatchable(node: BelebNode): Patchable {
  return {
    ports: BELEB_PORTS,
    port(id): PortTarget | null {
      if (id === 'in') return { node: node.input, index: 0 };
      if (id === 'key') return { node: node.keyInput, index: 0 };
      if (id === 'out') return { node: node.output, index: 0 };
      return null;
    },
  };
}
