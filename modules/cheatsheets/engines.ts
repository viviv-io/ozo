// ozo's adapter for the cheat sheets: every playable engine's static param list, keyed by its Instruments registry id.
// The core (`sheet.ts`) knows nothing of ozo; this file is the only place that imports ozo's engines. Params load on
// demand, so a page only pays for an engine's list when its sheet opens.
import type { ParamSpec } from '../synths/engine/types';
import { INSTRUMENTS } from '../instruments/registry';

export const ENGINE_PARAMS: Readonly<Record<string, () => Promise<readonly ParamSpec[]>>> = {
  'three-osc': async () => (await import('../synths/three-osc/params')).PARAMS,
  wavetable: async () => (await import('../synths/wavetable/params')).PARAMS,
  vox: async () => (await import('../vox/params')).PARAMS,
  pipip: async () => (await import('../synths/chip-keys/params')).PARAMS,
  fm: async () => (await import('../synths/fm/params')).PARAMS,
  additive: async () => (await import('../synths/additive/params')).PARAMS,
  drums: async () => (await import('../synths/drums/params')).PARAMS,
  physical: async () => (await import('../synths/physical/params')).PARAMS,
  sampler: async () => (await import('../synths/sampler/params')).PARAMS,
  vocoder: async () => (await import('../synths/vocoder/params')).PARAMS,
  texture: async () => (await import('../synths/texture/params')).PARAMS,
  sub37: async () => (await import('../synths/sub37/params')).PARAMS,
  granular: async () => (await import('../synths/granular/params')).PARAMS,
  catcher: async () => (await import('../synths/catcher/params')).PARAMS,
  nature: async () => (await import('../synths/nature/params')).PARAMS,
};

/** Any registry engine's params: its static list when listed above, else the engine's own (constructing an engine
 *  makes no sound and no AudioContext; start() does). New engines in the registry are covered without an edit here. */
export async function paramsFor(id: string): Promise<readonly ParamSpec[]> {
  const f = ENGINE_PARAMS[id];
  if (f) return f();
  const def = INSTRUMENTS.find((d) => d.id === id);
  if (!def) throw new Error(`no engine ${id}`);
  return (await def.load()).params;
}
