// Ozomatic stack: layered looks, folof presets and stills with blend / cut, image effects and motion hosts.

import { effect, type EffectKind, type EffectSpec } from './effects';
import { composeTransform, DEFAULT_MOTORS, IDENTITY, motorAt, type LayerTransform, type Motor } from './motors';
import { creditLine, type PhotoCredit } from './unsplash';

export const LAYER_KINDS = ['look', 'folof', 'image'] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

export const BLENDS = ['stack', 'mix', 'add', 'screen', 'multiply', 'cut'] as const;
export type Blend = (typeof BLENDS)[number];

export interface Layer {
  id: string;
  kind: LayerKind;
  /** Holo look id, folof preset id, or Unsplash photo id / local label. */
  ref: string;
  label: string;
  opacity: number;
  blend: Blend;
  effect: EffectSpec;
  motorId: string | null;
  on: boolean;
  credit?: PhotoCredit;
  /** Image URL when kind is image (Unsplash regular URL or object URL). */
  url?: string;
}

export interface Stack {
  id: string;
  name: string;
  line: string;
  layers: Layer[];
  motors: Motor[];
  /** When any layer uses cut, this id is the solo layer (others hide). */
  cutId: string | null;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;

export function layer(partial: Partial<Layer> & Pick<Layer, 'kind' | 'ref' | 'label'>): Layer {
  const kind = LAYER_KINDS.includes(partial.kind as LayerKind) ? partial.kind : 'look';
  const blend = BLENDS.includes(partial.blend as Blend) ? partial.blend! : 'stack';
  const fx = partial.effect ?? effect('none');
  return {
    id: partial.id ?? nid('layer'),
    kind,
    ref: String(partial.ref).slice(0, 96),
    label: String(partial.label).slice(0, 96),
    opacity: clamp01(partial.opacity ?? 1),
    blend,
    effect: effect(fx.kind, fx.amount),
    motorId: partial.motorId ?? null,
    on: partial.on !== false,
    credit: partial.credit,
    url: partial.url,
  };
}

export function emptyStack(name = 'Ozomatic', line = 'Layer looks and stills with motors.'): Stack {
  return { id: nid('stack'), name, line, layers: [], motors: DEFAULT_MOTORS.map((m) => ({ ...m })), cutId: null };
}

/** Layers that draw this frame (cut solos one; off layers drop). */
export function activeLayers(stack: Stack): Layer[] {
  const on = stack.layers.filter((l) => l.on);
  if (stack.cutId) {
    const hit = on.find((l) => l.id === stack.cutId);
    if (hit) return [hit];
  }
  const solo = on.find((l) => l.blend === 'cut');
  if (solo) return [solo];
  return on;
}

export function motorFor(stack: Stack, layer: Layer): Motor | null {
  if (!layer.motorId) return null;
  return stack.motors.find((m) => m.id === layer.motorId) ?? null;
}

export function layerTransform(stack: Stack, layer: Layer, t: number): LayerTransform {
  const m = motorFor(stack, layer);
  return m ? motorAt(m, t) : IDENTITY;
}

export function layerOpacity(stack: Stack, layer: Layer, t: number): number {
  const xf = layerTransform(stack, layer, t);
  return clamp01(layer.opacity * xf.opacityMul);
}

/** Photographer / look credit lines for UI and overlays (Unsplash first, then labels). */
export function creditLines(stack: Stack): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const l of activeLayers(stack)) {
    if (l.credit) {
      const line = creditLine(l.credit);
      if (!seen.has(line)) { seen.add(line); lines.push(line); }
    } else if (l.kind !== 'image') {
      const line = `${l.label} (${l.kind})`;
      if (!seen.has(line)) { seen.add(line); lines.push(line); }
    }
  }
  return lines;
}

export function setLayerEffect(stack: Stack, id: string, kind: EffectKind, amount?: number): Stack {
  return {
    ...stack,
    layers: stack.layers.map((l) => (l.id === id ? { ...l, effect: effect(kind, amount ?? l.effect.amount) } : l)),
  };
}

export function setLayerMotor(stack: Stack, id: string, motorId: string | null): Stack {
  return { ...stack, layers: stack.layers.map((l) => (l.id === id ? { ...l, motorId } : l)) };
}

export function setCut(stack: Stack, id: string | null): Stack {
  return { ...stack, cutId: id };
}

export function addLayer(stack: Stack, l: Layer): Stack {
  return { ...stack, layers: [...stack.layers, l] };
}

export function removeLayer(stack: Stack, id: string): Stack {
  return {
    ...stack,
    layers: stack.layers.filter((l) => l.id !== id),
    cutId: stack.cutId === id ? null : stack.cutId,
  };
}

export function reorderLayer(stack: Stack, id: string, dir: -1 | 1): Stack {
  const i = stack.layers.findIndex((l) => l.id === id);
  if (i < 0) return stack;
  const j = i + dir;
  if (j < 0 || j >= stack.layers.length) return stack;
  const layers = stack.layers.slice();
  const [row] = layers.splice(i, 1);
  layers.splice(j, 0, row!);
  return { ...stack, layers };
}

/** Resolve a layer's draw transform for preview / tests. */
export function resolveLayer(stack: Stack, id: string, t: number): { layer: Layer; transform: LayerTransform; opacity: number } | null {
  const layer = activeLayers(stack).find((l) => l.id === id);
  if (!layer) return null;
  const transform = layerTransform(stack, layer, t);
  return { layer, transform: composeTransform(IDENTITY, transform), opacity: layerOpacity(stack, layer, t) };
}
