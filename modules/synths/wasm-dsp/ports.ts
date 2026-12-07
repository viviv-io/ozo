// What a modular host (the Playground) needs to patch an engine: its ports, and the node and index behind each.
// Written for polop and rinir; any engine can implement `Patchable` the same way.
//
// Signals on a cable are plain Web Audio samples:
//   pitch  V/oct as octaves: 1.0 = one octave up, 0 = the key (or the base note) as it is
//   gate   > 0.3 counts as high (a trigger is a short gate)
//   mod    added to the knob it names, in the knob's 0..1 range (so -1..1 covers it from either end)
//   audio  audio
// A cable may carry 1 to 16 channels (a poly cable). On a `poly` input, channel n drives voice n and a mono cable
// drives every voice; on any other input channel 0 is read (audio inputs sum their channels).
import type { AudioInsert } from '../engine/types';

export type PortSignal = 'pitch' | 'gate' | 'mod' | 'audio';

export interface PortSpec {
  id: string;
  label: string;
  dir: 'in' | 'out';
  signal: PortSignal;
  /** Reads (or writes) one voice per channel. */
  poly?: boolean;
  /** The param a mod input is added to. */
  param?: string;
}

export interface PortTarget {
  node: AudioNode;
  /** Input index (for `connect(node, 0, index)`) or output index (for `node.connect(dest, index)`). */
  index: number;
}

export interface Patchable {
  readonly ports: readonly PortSpec[];
  /** The node and index for a port, once the engine is ready (null before start() resolves). */
  port(id: string): PortTarget | null;
}

export type { AudioInsert };
