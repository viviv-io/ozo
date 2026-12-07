// One pop for every effect in kerek (modules/fx/effects), made from the effect's own descriptors: its ParamSpecs
// (modules/fx/core.ts EffectDef) give the controls, the effect's exported presets give the preset row. No hand-written
// UI per effect. Pure (no audio, no React), so the tests and the registry read it in Bun.
//
// Owner, 6 Dec 2026: "pop for every small filter or effect that we have". Public names come from NAMES.md where one
// effect has its own (kuruk, wobow, yoyoy, beleb; fuzuf for the distortion family); the rest keep their plain names.
// Stretch is left out here: dilid has its own pop (modules/dilid) with its pad and capture tools.
import type { EffectDef, ParamSpec } from '../fx/core';
import type { PortSpec } from '../synths/wasm-dsp/ports';
import { ANALOGFILTER_PRESETS } from '../fx/effects/analogfilter';
import { BBD_PRESETS } from '../fx/effects/bbd';
import { DISTORT_PRESETS } from '../fx/effects/distort';
import { DRIVEFILTER_PRESETS } from '../fx/effects/drivefilter';
import { EFFECTS, FAMILIES } from '../fx/effects/index';
import { LOOPER_PRESETS } from '../fx/effects/looper';
import { RETRO_PRESETS } from '../fx/effects/retro';

export interface FxPreset { name: string; why: string; values: Readonly<Record<string, number>> }

/** Effects with a pop of their own elsewhere, and why. */
export const SKIPPED: Readonly<Record<string, string>> = {
  stretch: 'dilid has its own pop (modules/dilid): the speed/pitch pad, Hold the last bars and the capture buffer.',
};

/** Effects whose pop another pop replaced in the pop list (owner, 6 Dec 2026: "one unified pop for analog filters").
 *  Their old pop ids still open the new pop (registry aliases), and their Playground nodes and stores stay. */
export const REPLACED: Readonly<Record<string, string>> = { drivefilter: 'analogfilter', filter: 'analogfilter' };

/** Public names from NAMES.md, by effect type. */
const PUBLIC: Readonly<Record<string, string>> = {
  analogfilter: 'rezer', crush: 'kuruk', bbd: 'wobow', looper: 'yoyoy', distort: 'fuzuf', drivefilter: 'fuzuf', retro: 'yesey',
};

const PRESETS: Readonly<Record<string, readonly FxPreset[]>> = {
  analogfilter: ANALOGFILTER_PRESETS, bbd: BBD_PRESETS, distort: DISTORT_PRESETS, drivefilter: DRIVEFILTER_PRESETS, looper: LOOPER_PRESETS, retro: RETRO_PRESETS,
};

export interface FxPopSpec {
  /** The pop's id (and its command `pop.fx-<type>`). Never change it once shipped. */
  id: string;
  type: string;
  title: string;
  line: string;
  family: string;
  def: EffectDef;
  presets: readonly FxPreset[];
  /** Controls by group, in the effect's own order. */
  groups: readonly { name: string; params: readonly ParamSpec[] }[];
}

export const fxPopId = (type: string): string => `fx-${type}`;

/** The pop's title: "kuruk · Crush", "Filter", "beleb dynamic EQ". */
export function fxTitle(def: EffectDef): string {
  const pub = PUBLIC[def.type];
  if (!pub || def.name.toLowerCase().startsWith(pub)) return def.name;
  return `${pub} · ${def.name}`;
}

export function groupParams(params: readonly ParamSpec[]): { name: string; params: ParamSpec[] }[] {
  const out: { name: string; params: ParamSpec[] }[] = [];
  for (const p of params) {
    let g = out.find((x) => x.name === (p.group || 'Main'));
    if (!g) out.push(g = { name: p.group || 'Main', params: [] });
    g.params.push(p);
  }
  return out;
}

/** Params a modulation source (an LFO, a CV cable) can move: every continuous one (choices and switches are left out).
 *  The hook for the shared LFO engine and CV port model: each becomes a `mod` port on the Playground node. */
export function modTargets(def: EffectDef): ParamSpec[] {
  return def.params.filter((p) => !p.options && p.step < (p.max - p.min));
}

export const FX_POPS: readonly FxPopSpec[] = EFFECTS.filter((d) => !SKIPPED[d.type]).map((def) => ({
  id: fxPopId(def.type),
  type: def.type,
  title: fxTitle(def),
  line: def.line,
  family: FAMILIES.find((f) => f.types.includes(def.type))?.label ?? 'Effects',
  def,
  presets: PRESETS[def.type] ?? [],
  groups: groupParams(def.params),
}));

export const fxPopSpec = (type: string): FxPopSpec | undefined => FX_POPS.find((s) => s.type === type);

/** A rack holding just this effect (what the pop puts on a mixer node, and the Playground node runs). */
export function soloRack(type: string, values: Record<string, number>, on = true, mix = 1) {
  return { version: 1 as const, slots: [{ id: 's1', type, on, mix, params: { ...values } }] };
}

/** The ports an effect's node has: in, out, then a mod input per continuous param (`mod:<param>`). */
export function fxPorts(type: string): PortSpec[] {
  const spec = fxPopSpec(type);
  if (!spec) return [];
  return [
    { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
    ...modTargets(spec.def).map((p): PortSpec => ({ id: `mod:${p.id}`, label: p.label, dir: 'in', signal: 'mod', param: p.id })),
    { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
  ];
}
