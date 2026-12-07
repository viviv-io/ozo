// What the vocoder can shape. The first four carriers are built into its worklet (dsp.ts); the rest are whole
// engines played inside the vocoder's AudioContext into its carrier input (PolyEngine.hostIn). When the instrument
// registry (modules/instruments/registry.ts) lands, its engines can be listed here the same way: anything with
// hostIn(ctx, dest) can carry.
import type { SynthEngine } from '../engine/types';
import { TextureEngine } from '../texture/engine';
import { ThreeOscSynth } from '../three-osc/engine';
import { WavetableSynth } from '../wavetable/engine';
import { BUILTIN_CARRIERS, CARRIER_LABELS } from './params';

export type HostableEngine = SynthEngine & { hostIn(ctx: AudioContext, dest: AudioNode): void; run?(on: boolean): void };

export interface CarrierEntry {
  index: number;
  label: string;
  /** Engine carriers only: a fresh engine to host. */
  make?: () => HostableEngine;
  /** Engine carriers only: the preset it loads first (a bright, sustained one shapes best). */
  preset?: string;
}

const ENGINES: Record<string, { make: () => HostableEngine; preset: string }> = {
  'wawaw (3-Osc)': { make: () => new ThreeOscSynth(), preset: 'Init' },
  'tabat (Wavetable)': { make: () => new WavetableSynth(), preset: 'Init' },
  'sasas (texture)': { make: () => new TextureEngine(), preset: 'Init' },
};

export const CARRIERS: readonly CarrierEntry[] = CARRIER_LABELS.map((label, index) => {
  if (index < BUILTIN_CARRIERS) return { index, label };
  const e = ENGINES[label];
  if (!e) throw new Error(`vocoder: no engine for carrier ${label}`);
  return { index, label, ...e };
});
