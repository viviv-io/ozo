// kekek as a Playground node: its ports, so the marketplace catalog and a modular host can list it. The keys send
// what you play as poly pitch and gate cables, and the jam sound as audio; volume is a mod input. The patchable node
// behind these ports (wiring held notes to cables) is not built yet: the pop plays its own sound for now.
import type { PortSpec } from '../synths/wasm-dsp/ports';

export const CLOUD_PORTS: readonly PortSpec[] = [
  { id: 'level', label: 'Jam volume', dir: 'in', signal: 'mod', param: 'volume' },
  { id: 'pitch', label: 'Pitch (what you play)', dir: 'out', signal: 'pitch', poly: true },
  { id: 'gate', label: 'Gate (keys held)', dir: 'out', signal: 'gate', poly: true },
  { id: 'out', label: 'Out (the jam sound)', dir: 'out', signal: 'audio' },
];
