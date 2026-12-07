// Latency compensation: inserts that look ahead or buffer (a limiter, a linear-phase EQ, a worklet rack) report
// `latency` in seconds. Where paths of different latency meet at a bus, the faster ones are delayed to line up, so a
// parallel send never comb-filters against the dry signal. Pure: tested without Web Audio.
import type { RouteGraph } from './graph';

export interface Compensation {
  /** Latency at each node's output (its own inserts plus the latest path into it). */
  at: Map<string, number>;
  /** Extra delay on each edge, keyed `from>to`. */
  edge: Map<string, number>;
}

/** `own(id)`: the summed latency of the node's live inserts, in seconds. Key edges are not compensated (a sidechain
 *  arriving a little late only delays the duck). */
export function compensate(g: RouteGraph, own: (id: string) => number): Compensation {
  const order = g.order();
  const inLat = new Map<string, number>();
  const at = new Map<string, number>();
  for (const id of order) {
    const o = (inLat.get(id) ?? 0) + Math.max(0, own(id));
    at.set(id, o);
    for (const e of g.edges(id)) if (e.type !== 'key') inLat.set(e.to, Math.max(inLat.get(e.to) ?? 0, o));
  }
  const edge = new Map<string, number>();
  for (const id of order) for (const e of g.edges(id)) if (e.type !== 'key') {
    const d = (inLat.get(e.to) ?? 0) - (at.get(id) ?? 0);
    if (d > 1e-6) edge.set(`${id}>${e.to}`, d);
  }
  return { at, edge };
}
