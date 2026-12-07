// What a capture's sidecar says about an engine: its params that differ from the preset it is on (or from the
// defaults with no preset). Works on any engine that meets the shared SynthEngine contract.
import type { SynthEngine } from '../synths/engine/types';

export function changedParams(engine: Pick<SynthEngine, 'params' | 'presets' | 'getParam'>, preset?: string): Record<string, number> {
  const base: Record<string, number> = Object.fromEntries(engine.params.map((p) => [p.id, p.default]));
  Object.assign(base, engine.presets.find((p) => p.name === preset)?.values ?? {});
  const out: Record<string, number> = {};
  for (const p of engine.params) {
    const v = engine.getParam(p.id);
    if (Math.abs(v - (base[p.id] ?? p.default)) > Math.max(1e-6, p.step / 2)) out[p.id] = Number(v.toFixed(6));
  }
  return out;
}
