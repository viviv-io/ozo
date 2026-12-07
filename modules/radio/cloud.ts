// The studio radio as a Playground node: ozo fm's music as an audio source, with volume as a mod input. The patchable
// node behind these ports is not built yet (the radio plays to the speakers).
import type { PortSpec } from '../synths/wasm-dsp/ports';

export const CLOUD_PORTS: readonly PortSpec[] = [
  { id: 'level', label: 'Radio volume', dir: 'in', signal: 'mod', param: 'volume' },
  { id: 'out', label: 'Out (ozo fm)', dir: 'out', signal: 'audio' },
];
