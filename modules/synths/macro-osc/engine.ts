// polop, the macro oscillator (code name macro-osc): 24 synthesis models behind three knobs, with a low-pass gate,
// played from keys with up to 16 voices or patched in the Playground. The sound is the macro-oscillator DSP from
// Emilie Gillet's eurorack code (MIT), compiled to WebAssembly unchanged (see README.md and THIRD_PARTY.md).
import { WasmEngine } from '../wasm-dsp/engine-base';
import type { PortSpec } from '../wasm-dsp/ports';
import { PARAMS, PRESETS } from './params';

/** One voice peaks near 0.5 (the module's full scale); this keeps a chord of four near the limiter's knee. */
export const VOICE_PEAK = 0.5;

export const PORTS: readonly PortSpec[] = [
  { id: 'pitch', label: 'V/oct', dir: 'in', signal: 'pitch', poly: true },
  { id: 'trigger', label: 'Trigger', dir: 'in', signal: 'gate', poly: true },
  { id: 'level', label: 'Level', dir: 'in', signal: 'mod', poly: true },
  { id: 'harmonics', label: 'Harmonics', dir: 'in', signal: 'mod', poly: true, param: 'harmonics' },
  { id: 'timbre', label: 'Timbre', dir: 'in', signal: 'mod', poly: true, param: 'timbre' },
  { id: 'morph', label: 'Morph', dir: 'in', signal: 'mod', poly: true, param: 'morph' },
  { id: 'fm', label: 'FM', dir: 'in', signal: 'pitch', poly: true, param: 'fm.amount' },
  { id: 'model', label: 'Model', dir: 'in', signal: 'mod', poly: true, param: 'model' },
  { id: 'mix', label: 'Mix', dir: 'out', signal: 'audio' },
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
  { id: 'aux', label: 'Aux', dir: 'out', signal: 'audio' },
];

export class MacroOscSynth extends WasmEngine {
  constructor() {
    super({
      id: 'macro-osc', name: 'polop', processor: new URL('./processor.js', import.meta.url), processorName: 'macro-osc',
      wasm: new URL('./macro-osc.wasm', import.meta.url), params: PARAMS, presets: PRESETS, ports: PORTS,
      outputs: [1, 1, 1], peak: VOICE_PEAK,
    });
  }
}
