// gigig as a Playground node: its ports, so the marketplace catalog and a modular host can list it. It takes what is
// played as poly pitch and gate cables and names it; the chord's root goes out as pitch, a change of chord as a short
// gate pulse. The patchable node behind these ports is not built yet: the pop listens to the global MIDI input for now.
import type { PortSpec } from '../synths/wasm-dsp/ports';

export const CLOUD_PORTS: readonly PortSpec[] = [
  { id: 'pitch', label: 'Pitch (what is played)', dir: 'in', signal: 'pitch', poly: true },
  { id: 'gate', label: 'Gate (keys held)', dir: 'in', signal: 'gate', poly: true },
  { id: 'root', label: 'Root (the chord named)', dir: 'out', signal: 'pitch' },
  { id: 'change', label: 'Chord change (a pulse)', dir: 'out', signal: 'gate' },
];
