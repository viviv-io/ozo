// What Ozomatic can host: Holo looks (from holo-arsenal list()), folof presets, and image effects.
// New looks such as fold-churn / fold-nebula / fold-ribbon appear automatically once the linked arsenal ships them.

import { effect } from './effects';
import { DEFAULT_MOTORS } from './motors';
import { emptyStack, layer, type Stack } from './stack';

export interface LookPick { id: string; name: string; family?: string }
export interface FolofPick { id: string; name: string }

/** Look ids Ozomatic prefers when present (Shade fold field + classic Holo / iris / lab favourites). */
export const PREFERRED_LOOK_IDS = [
  'fold-churn', 'fold-nebula', 'fold-ribbon', 'fold-bulb',
  'foil-smear', 'rosette', 'prism-beam', 'iridescent-fluid',
  'dichroic-wall', 'interference', 'aberration-shards', 'gluon-strings',
] as const;

/** Folof presets Ozomatic floats first (Shade stream favourites + fold energy). */
export const PREFERRED_FOLOF_IDS = [
  'prism-breathe', 'prism-drift', 'foil-highs', 'iris-kicks',
  'mandala-nebula', 'curl-smoke', 'cell-foam', 'spectrum-glass',
  'vapor-onsets', 'star-drift', 'starfield-classic',
  'sacred-seed-mandala', 'voxel-chrome', 'voxel-shell', 'ridge-lightning',
] as const;

/** Sort available looks with preferred ids first; unknown preferred ids are simply absent until linked. */
export function pickLooks(available: readonly LookPick[]): LookPick[] {
  const byId = new Map(available.map((l) => [l.id, l]));
  const out: LookPick[] = [];
  const seen = new Set<string>();
  for (const id of PREFERRED_LOOK_IDS) {
    const hit = byId.get(id);
    if (hit && !seen.has(id)) { out.push(hit); seen.add(id); }
  }
  for (const l of available) {
    if (!seen.has(l.id)) { out.push(l); seen.add(l.id); }
  }
  return out;
}

export function pickFolof(available: readonly FolofPick[]): FolofPick[] {
  const byId = new Map(available.map((l) => [l.id, l]));
  const out: FolofPick[] = [];
  const seen = new Set<string>();
  for (const id of PREFERRED_FOLOF_IDS) {
    const hit = byId.get(id);
    if (hit && !seen.has(id)) { out.push(hit); seen.add(id); }
  }
  for (const l of available) {
    if (!seen.has(l.id)) { out.push(l); seen.add(l.id); }
  }
  return out;
}

/** Default fun stacks once inventory is known. Missing refs are skipped so fold-* can appear later. */
export function defaultStacks(looks: readonly LookPick[], folof: readonly FolofPick[]): Stack[] {
  const look = (id: string) => looks.find((l) => l.id === id);
  const fo = (id: string) => folof.find((l) => l.id === id);
  const stacks: Stack[] = [];

  const vj = emptyStack('VJ cut', 'Cut between a Holo look and a folof fold; spin the still when you drop one in.');
  vj.motors = DEFAULT_MOTORS.map((m) => ({ ...m }));
  const baseLook = look('fold-churn') ?? look('foil-smear') ?? looks[0];
  const baseFolof = fo('mandala-nebula') ?? fo('prism-breathe') ?? folof[0];
  if (baseLook) vj.layers.push(layer({ kind: 'look', ref: baseLook.id, label: baseLook.name, blend: 'stack', opacity: 1 }));
  if (baseFolof) vj.layers.push(layer({ kind: 'folof', ref: baseFolof.id, label: baseFolof.name, blend: 'mix', opacity: 0.65, motorId: 'orbit-host' }));
  if (vj.layers.length) stacks.push(vj);

  const mirrorStack = emptyStack('Mirror hall', 'Mirror and tile stills over a prism look — Photomatic energy.');
  mirrorStack.motors = DEFAULT_MOTORS.map((m) => ({ ...m }));
  const prism = look('fold-nebula') ?? look('prism-beam') ?? look('rosette') ?? looks[0];
  if (prism) mirrorStack.layers.push(layer({ kind: 'look', ref: prism.id, label: prism.name, blend: 'stack' }));
  mirrorStack.layers.push(layer({
    id: 'drop-still', kind: 'image', ref: 'unsplash', label: 'Unsplash still (search to fill)',
    blend: 'screen', opacity: 0.7, effect: effect('mirror', 2), motorId: 'scroll-host', on: false,
  }));
  stacks.push(mirrorStack);

  const kaleidoStack = emptyStack('Kaleido repeat', 'Kaleidoscope + endless tile on a ribbon or rosette.');
  kaleidoStack.motors = DEFAULT_MOTORS.map((m) => ({ ...m }));
  const ribbon = look('fold-ribbon') ?? look('rosette') ?? looks[0];
  if (ribbon) kaleidoStack.layers.push(layer({ kind: 'look', ref: ribbon.id, label: ribbon.name, blend: 'stack', motorId: 'spin-host' }));
  kaleidoStack.layers.push(layer({
    id: 'tile-still', kind: 'image', ref: 'unsplash', label: 'Tiled still (search to fill)',
    blend: 'add', opacity: 0.55, effect: effect('tile', 4), motorId: 'pulse-host', on: false,
  }));
  stacks.push(kaleidoStack);

  const bulb = look('fold-bulb') ?? look('fold-nebula') ?? looks[0];
  const smoke = fo('curl-smoke') ?? fo('cell-foam') ?? folof[0];
  if (bulb || smoke) {
    const foldStack = emptyStack('Fold field', 'Shade fold looks with a reactive folof veil — stream visual control.');
    foldStack.motors = DEFAULT_MOTORS.map((m) => ({ ...m }));
    if (bulb) foldStack.layers.push(layer({ kind: 'look', ref: bulb.id, label: bulb.name, blend: 'stack' }));
    if (smoke) foldStack.layers.push(layer({ kind: 'folof', ref: smoke.id, label: smoke.name, blend: 'mix', opacity: 0.7, motorId: 'orbit-host' }));
    stacks.push(foldStack);
  }

  return stacks;
}
