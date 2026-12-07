// The tape rack's shape and ports, pure (no Web Audio), so tests and hosts can read it. tape.ts builds the node.
// yoyoy (the tape looper) into dilid (the time stretcher); signal conventions as in synths/wasm-dsp/ports.ts:
// gate > 0.3 is high; mod is added to the knob in its 0..1 range.
import type { PortSpec } from '../synths/wasm-dsp/ports';
import type { CvBinding } from './host';
import type { RackState } from './rack';

export const TAPE_RACK: RackState = {
  version: 1,
  slots: [
    { id: 'loop', type: 'looper', on: true, mix: 1, params: {} },
    { id: 'str', type: 'stretch', on: true, mix: 1, params: {} },
  ],
};

/** CV inputs, in worklet input order (input 0 is audio). */
export const TAPE_CV: readonly (CvBinding & { label: string })[] = [
  { id: 'rec', label: 'Rec (overdub)', slot: 'loop', param: 'rec', kind: 'gate' },
  { id: 'catch', label: 'Catch', slot: 'loop', param: 'catch', kind: 'gate' },
  { id: 'play', label: 'Play', slot: 'loop', param: 'play', kind: 'gate' },
  { id: 'speed', label: 'Speed', slot: 'loop', param: 'speed', kind: 'mod' },
  { id: 'stretch', label: 'Stretch', slot: 'str', param: 'speed', kind: 'mod' },
  { id: 'pitch', label: 'Pitch', slot: 'str', param: 'pitch', kind: 'mod' },
  { id: 'freeze', label: 'Freeze', slot: 'str', param: 'freeze', kind: 'gate' },
  { id: 'scrub', label: 'Scrub', slot: 'loop', param: 'scrub', kind: 'mod' },
];

export const TAPE_PORTS: readonly PortSpec[] = [
  { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
  ...TAPE_CV.map((c): PortSpec => ({ id: c.id, label: c.label, dir: 'in', signal: c.kind === 'gate' ? 'gate' : 'mod', ...(c.kind === 'mod' ? { param: `${c.slot}.${c.param}` } : {}) })),
  { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
];

