// rinir, the resonator (code name resonator): modal bars, plucked strings, sympathetic strings and an FM voice, 1 to
// 4 voices struck round-robin from keys, a strum input, or any audio patched into it in the Playground. The sound is
// the resonator DSP from Emilie Gillet's eurorack code (MIT), compiled to WebAssembly unchanged (see README.md and
// THIRD_PARTY.md).
import { WasmEngine } from '../wasm-dsp/engine-base';
import type { PortSpec } from '../wasm-dsp/ports';
import { PARAMS, PRESETS } from './params';

/** Presets set their gain so one strum peaks near 0.2; four keys struck together on a long-ringing preset stack to
 *  about 2.6, and this keeps that under full scale before the Master's limiter. */
export const VOICE_PEAK = 0.35;

export const PORTS: readonly PortSpec[] = [
  { id: 'pitch', label: 'V/oct', dir: 'in', signal: 'pitch' },
  { id: 'strum', label: 'Strum', dir: 'in', signal: 'gate' },
  { id: 'fm', label: 'FM', dir: 'in', signal: 'pitch', param: 'fm.amount' },
  { id: 'structure', label: 'Structure', dir: 'in', signal: 'mod', param: 'structure' },
  { id: 'brightness', label: 'Brightness', dir: 'in', signal: 'mod', param: 'brightness' },
  { id: 'damping', label: 'Damping', dir: 'in', signal: 'mod', param: 'damping' },
  { id: 'position', label: 'Position', dir: 'in', signal: 'mod', param: 'position' },
  { id: 'audio', label: 'Exciter in', dir: 'in', signal: 'audio' },
  { id: 'mix', label: 'Mix (stereo)', dir: 'out', signal: 'audio' },
  { id: 'out', label: 'Odd', dir: 'out', signal: 'audio' },
  { id: 'aux', label: 'Even', dir: 'out', signal: 'audio' },
];

export class ResonatorSynth extends WasmEngine {
  constructor() {
    super({
      id: 'resonator', name: 'rinir', processor: new URL('./processor.js', import.meta.url), processorName: 'resonator',
      wasm: new URL('./resonator.wasm', import.meta.url), params: PARAMS, presets: PRESETS, ports: PORTS,
      outputs: [2, 1, 1], peak: VOICE_PEAK,
    });
  }
}
