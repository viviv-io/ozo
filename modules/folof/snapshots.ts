// Snapshots of every param in a graph (saved per preset on this device), and the Randomise and Mutate moves.
import type { GraphNode } from './graph';
import type { NodeDef } from './nodes';

export interface Snapshot { name: string; values: Record<string, number> }

const key = (preset: string) => `ozo.folof.snaps.${preset}`;
export function loadSnaps(preset: string): Snapshot[] {
  try { const r = JSON.parse(localStorage.getItem(key(preset)) ?? '[]'); return Array.isArray(r) ? r.filter((s) => s && typeof s.name === 'string' && s.values) : []; } catch { return []; }
}
export function saveSnaps(preset: string, snaps: Snapshot[]): void { try { localStorage.setItem(key(preset), JSON.stringify(snaps)); } catch { /* full */ } }

/** Every param to a random place in its range (mode switches included). `rnd` for tests. */
export function randomParams(node: GraphNode, def: NodeDef, rnd = Math.random): void {
  for (const p of def.params) { const v = p.min + rnd() * (p.max - p.min); node.params[p.id] = p.int ? Math.round(v) : v; }
}

/** Nudge every continuous param by up to `amount` of its range (modes stay). */
export function mutateParams(node: GraphNode, def: NodeDef, amount: number, rnd = Math.random): void {
  for (const p of def.params) {
    if (p.int) continue;
    const v = (node.params[p.id] ?? p.value) + (rnd() * 2 - 1) * amount * (p.max - p.min);
    node.params[p.id] = Math.min(p.max, Math.max(p.min, v));
  }
}
